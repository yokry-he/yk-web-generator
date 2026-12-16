package storage

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapi"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/personalsite"
)

type fixtureRegistryProvider struct{}

func (fixtureRegistryProvider) RegistryFor(packageID, packageVersion string) (*builder.Registry, error) {
	if packageID != "personal-site" || packageVersion != "1.0.0" {
		return nil, builderapp.ErrTemplatePackageUnsupported
	}
	return builder.FixtureRegistry(), nil
}

type personalSiteIntegrationRegistryProvider struct{}

func (personalSiteIntegrationRegistryProvider) RegistryFor(packageID, packageVersion string) (*builder.Registry, error) {
	if packageID != "personal-site" || packageVersion != "1.0.0" {
		return nil, builderapp.ErrTemplatePackageUnsupported
	}
	return builder.PersonalSiteRegistry(), nil
}

type rejectingRegistryProvider struct{}

func (rejectingRegistryProvider) RegistryFor(string, string) (*builder.Registry, error) {
	return nil, errors.New("registry access is forbidden while reading immutable raw snapshots")
}

type transactionEntryBarrier struct {
	inner   builderapp.Transactions
	ready   chan<- struct{}
	release <-chan struct{}
}

func (barrier transactionEntryBarrier) WithinTransaction(ctx context.Context, callback func(builderapp.Store) error) error {
	return barrier.inner.WithinTransaction(ctx, func(store builderapp.Store) error {
		select {
		case barrier.ready <- struct{}{}:
		case <-ctx.Done():
			return ctx.Err()
		}
		select {
		case <-barrier.release:
		case <-ctx.Done():
			return ctx.Err()
		}
		return callback(store)
	})
}

func (barrier transactionEntryBarrier) ReadStore() builderapp.ReadStore {
	return barrier.inner.ReadStore()
}

func createIntegrationDocument(t *testing.T, transactions *MySQLTransactions, suffix string) builderapp.StoredDocument {
	t.Helper()
	now := time.Date(2026, 7, 15, 2, 3, 4, 123456000, time.UTC)
	document := builder.FixtureDocument()
	document.ID = "doc_" + suffix
	document.ProjectID = "project_" + suffix
	for index := range document.Pages {
		document.Pages[index].ID += "_" + suffix
	}
	stored := builderapp.StoredDocument{Document: document, Revision: 0, Status: builderapp.DocumentDraft, PageRevisions: map[string]uint64{}, CreatedBy: "user_test", UpdatedBy: "user_test", CreatedAt: now, UpdatedAt: now}
	for _, page := range document.Pages {
		stored.PageRevisions[page.ID] = 0
	}
	project := builderapp.StoredProject{ID: document.ProjectID, Name: "fixture " + suffix, StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: "draft", CreatedBy: "user_test", CreatedAt: now, UpdatedAt: now}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		if err := store.CreateProject(t.Context(), project); err != nil {
			return err
		}
		return store.CreateDocument(t.Context(), stored)
	}); err != nil {
		t.Fatal(err)
	}
	return stored
}

func snapshotDigest(payload []byte) string {
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:])
}

func cloneIntegrationPage(t *testing.T, page builder.Page, suffix string) builder.Page {
	t.Helper()
	payload, err := json.Marshal(page)
	if err != nil {
		t.Fatal(err)
	}
	var cloned builder.Page
	decoder := json.NewDecoder(strings.NewReader(string(payload)))
	decoder.UseNumber()
	if err := decoder.Decode(&cloned); err != nil {
		t.Fatal(err)
	}
	cloned.ID += suffix
	cloned.Key += suffix
	cloned.RoutePath += suffix
	cloned.Title += " new"
	cloned.SortOrder++
	stack := []*builder.Node{cloned.Root}
	for len(stack) != 0 {
		node := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		node.ID += suffix
		for _, children := range node.Children {
			stack = append(stack, children...)
		}
	}
	return cloned
}

func cleanBuilderIntegrationRows(ctx context.Context, db *sql.DB) error {
	cleanupConn, err := db.Conn(ctx)
	if err != nil {
		return fmt.Errorf("acquire dedicated cleanup connection: %w", err)
	}
	defer cleanupConn.Close()
	for _, statement := range []string{
		`DELETE FROM yk_builder_creation_receipts`, `DELETE FROM yk_builder_asset_references`, `DELETE FROM yk_builder_command_receipts`,
		`DELETE FROM yk_builder_template_versions`, `DELETE FROM yk_builder_templates`,
		`DELETE FROM yk_builder_versions`, `DELETE FROM yk_builder_pages`,
		`DELETE FROM yk_builder_documents`, `DELETE FROM yk_media_assets`, `DELETE FROM yk_projects`,
	} {
		if _, err := cleanupConn.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("clean dedicated builder database: %w", err)
		}
	}
	return nil
}

type integrationClock struct{ value time.Time }

func (clock integrationClock) Now() time.Time { return clock.value }

type integrationIDGenerator struct{ values []string }

func (generator *integrationIDGenerator) NewID(prefix string) (string, error) {
	if len(generator.values) == 0 {
		return prefix + "integration", nil
	}
	value := generator.values[0]
	generator.values = generator.values[1:]
	return value, nil
}

type blockingIntegrationIDGenerator struct {
	value   string
	reached chan struct{}
	release <-chan struct{}
	once    sync.Once
}

func (generator *blockingIntegrationIDGenerator) NewID(string) (string, error) {
	generator.once.Do(func() { close(generator.reached) })
	<-generator.release
	return generator.value, nil
}

type integrationAuditSink struct{}

func (integrationAuditSink) Record(context.Context, builderapp.AuditEvent) error { return nil }

// postCommitBarrierTransactions pauses one service after transaction A has
// committed its processing receipt. A second service can then observe the
// active lease through an independent database pool before transaction B runs.
type postCommitBarrierTransactions struct {
	inner   *MySQLTransactions
	mu      sync.Mutex
	calls   int
	reached chan struct{}
	release <-chan struct{}
}

func (transactions *postCommitBarrierTransactions) WithinTransaction(ctx context.Context, callback func(builderapp.Store) error) error {
	transactions.mu.Lock()
	transactions.calls++
	first := transactions.calls == 1
	transactions.mu.Unlock()
	if err := transactions.inner.WithinTransaction(ctx, callback); err != nil {
		return err
	}
	if first {
		close(transactions.reached)
		select {
		case <-transactions.release:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

func (transactions *postCommitBarrierTransactions) ReadStore() builderapp.ReadStore {
	return transactions.inner.ReadStore()
}

func builderIntegrationDB(t *testing.T) *sql.DB {
	t.Helper()
	dsn := strings.TrimSpace(os.Getenv("BUILDER_MYSQL_TEST_DSN"))
	if dsn == "" {
		t.Skip("BUILDER_MYSQL_TEST_DSN is not configured")
	}
	if os.Getenv("BUILDER_MYSQL_TEST_ALLOW_DESTRUCTIVE") != "builder-repository" {
		t.Fatal("BUILDER_MYSQL_TEST_ALLOW_DESTRUCTIVE must equal builder-repository")
	}
	config, err := mysql.ParseDSN(dsn)
	if err != nil {
		t.Fatalf("parse integration DSN: %v", err)
	}
	if !strings.HasPrefix(config.DBName, "yk_test_builder_") || config.DBName == "mysql" || config.DBName == "information_schema" || config.DBName == "performance_schema" || config.DBName == "sys" {
		t.Fatalf("refusing destructive builder test database %q", config.DBName)
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.PingContext(t.Context()); err != nil {
		t.Fatal(err)
	}
	runner := MigrationRunner{DB: db, Migrations: DefaultMigrations(), Now: func() time.Time { return time.Now().UTC() }}
	if err := runner.Up(t.Context(), "004"); err != nil {
		t.Fatalf("apply builder migrations: %v", err)
	}
	if err := cleanBuilderIntegrationRows(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := cleanBuilderIntegrationRows(ctx, db); err != nil {
			t.Errorf("cleanup builder integration rows: %v", err)
		}
	})
	return db
}

func TestMySQLTransactionsImplementsBuilderPort(t *testing.T) {
	var db *sql.DB
	var transactions builderapp.Transactions = NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	if transactions == nil {
		t.Fatal("expected mysql transactions")
	}
}

func TestMySQLPackageAssetIsImmutableAndIdempotentlyReadable(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	record := packageAssetRecordFixture()
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreatePackageAsset(t.Context(), record) }); err != nil {
		t.Fatal(err)
	}
	var got builderapp.PackageAssetRecord
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		var err error
		got, err = store.GetPackageAsset(t.Context(), record.ID)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if got.ID != record.ID || got.OwnerID != builderapp.PackageAssetOwner || got.ObjectKey != record.ObjectKey || got.SHA256 != record.SHA256 {
		t.Fatalf("roundtrip=%#v", got)
	}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreatePackageAsset(t.Context(), record) }); !errors.Is(err, builderapp.ErrRepositoryConflict) {
		t.Fatalf("duplicate err=%v", err)
	}
	mutated := record.Clone()
	mutated.SHA256 = strings.Repeat("b", 64)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreatePackageAsset(t.Context(), mutated) }); !errors.Is(err, builderapp.ErrRepositoryConflict) {
		t.Fatalf("mutated err=%v", err)
	}
	var count int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_media_assets WHERE id=? AND owner_id=? AND object_key=? AND sha256=?`, record.ID, record.OwnerID, record.ObjectKey, record.SHA256).Scan(&count); err != nil || count != 1 {
		t.Fatalf("immutable count=%d err=%v", count, err)
	}
}

func TestMySQLOfficialTemplateSyncIsConcurrentAndIdempotent(t *testing.T) {
	db := builderIntegrationDB(t)
	catalog, err := personalsite.LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 7, 18, 5, 6, 7, 123456000, time.UTC)
	results := make([]builderapp.OfficialSyncResult, 2)
	errs := make([]error, 2)
	start := make(chan struct{})
	var wait sync.WaitGroup
	for index := range results {
		wait.Add(1)
		go func(index int) {
			defer wait.Done()
			<-start
			transactions := NewMySQLTransactions(db, personalSiteIntegrationRegistryProvider{}, builderapp.DefaultLimits())
			syncer, createErr := builderapp.NewOfficialTemplateSynchronizer(transactions, integrationClock{now}, nil)
			if createErr != nil {
				errs[index] = createErr
				return
			}
			results[index], errs[index] = syncer.Sync(t.Context(), catalog, builderapp.OfficialSyncOptions{})
		}(index)
	}
	close(start)
	wait.Wait()
	for index, runErr := range errs {
		if runErr != nil || len(results[index].Rejected) != 0 {
			t.Fatalf("run %d result=%#v err=%v", index, results[index], runErr)
		}
	}
	created, unchanged := 0, 0
	for _, result := range results {
		created += len(result.Created)
		unchanged += len(result.Unchanged)
	}
	if created != len(catalog.Templates) || unchanged != len(catalog.Templates) {
		t.Fatalf("created=%d unchanged=%d results=%#v", created, unchanged, results)
	}
	var assets, templates, versions int
	if err := db.QueryRowContext(t.Context(), `SELECT (SELECT COUNT(*) FROM yk_media_assets WHERE owner_id=?),(SELECT COUNT(*) FROM yk_builder_templates WHERE template_package_id='personal-site' AND kind='official' AND owner_id IS NULL),(SELECT COUNT(*) FROM yk_builder_template_versions)`, builderapp.PackageAssetOwner).Scan(&assets, &templates, &versions); err != nil {
		t.Fatal(err)
	}
	if assets != len(catalog.Assets) || templates != len(catalog.Templates) || versions != len(catalog.Templates) {
		t.Fatalf("assets=%d templates=%d versions=%d", assets, templates, versions)
	}
}

func TestMySQLOfficialTemplateSyncPackageVersionOnlyIsZeroWrite(t *testing.T) {
	db := builderIntegrationDB(t)
	catalog, err := personalsite.LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	transactions := NewMySQLTransactions(db, personalSiteIntegrationRegistryProvider{}, builderapp.DefaultLimits())
	syncer, _ := builderapp.NewOfficialTemplateSynchronizer(transactions, integrationClock{time.Date(2026, 7, 18, 6, 0, 0, 0, time.UTC)}, nil)
	if _, err := syncer.Sync(t.Context(), catalog, builderapp.OfficialSyncOptions{}); err != nil {
		t.Fatal(err)
	}
	before := officialTemplateRowSignature(t, db)
	next := catalog
	next.PackageVersion = "1.0.1"
	next.Templates = append([]personalsite.Template(nil), catalog.Templates...)
	for index := range next.Templates {
		next.Templates[index].PackageVersion = next.PackageVersion
	}
	result, err := syncer.Sync(t.Context(), next, builderapp.OfficialSyncOptions{})
	after := officialTemplateRowSignature(t, db)
	if err != nil || len(result.Unchanged) != 6 || len(result.Updated) != 0 || len(result.Rejected) != 0 || !reflect.DeepEqual(before, after) {
		t.Fatalf("result=%#v rowsChanged=%v err=%v", result, !reflect.DeepEqual(before, after), err)
	}
}

func TestMySQLOfficialTemplateSyncAdvancesRealContentToV2AndAPIReportsCurrent(t *testing.T) {
	db := builderIntegrationDB(t)
	catalog, err := personalsite.LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	transactions := NewMySQLTransactions(db, personalSiteIntegrationRegistryProvider{}, builderapp.DefaultLimits())
	firstSync, err := builderapp.NewOfficialTemplateSynchronizer(transactions, integrationClock{time.Date(2026, 7, 18, 6, 0, 0, 0, time.UTC)}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if result, syncErr := firstSync.Sync(t.Context(), catalog, builderapp.OfficialSyncOptions{}); syncErr != nil || len(result.Created) != len(catalog.Templates) || len(result.Rejected) != 0 {
		t.Fatalf("seed official v1 result=%#v err=%v", result, syncErr)
	}

	changed := catalog
	changed.Templates = append([]personalsite.Template(nil), catalog.Templates...)
	documentJSON, err := json.Marshal(changed.Templates[0].Document)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(documentJSON, &changed.Templates[0].Document); err != nil {
		t.Fatal(err)
	}
	changed.Templates[0].TemplateVersion = 2
	if !changeFirstOfficialHeroHeading(changed.Templates[0].Document.Pages[0].Root) {
		t.Fatal("official fixture has no editable hero heading")
	}
	secondSync, err := builderapp.NewOfficialTemplateSynchronizer(transactions, integrationClock{time.Date(2026, 7, 18, 6, 1, 0, 0, time.UTC)}, nil)
	if err != nil {
		t.Fatal(err)
	}
	result, err := secondSync.Sync(t.Context(), changed, builderapp.OfficialSyncOptions{})
	if err != nil || len(result.Updated) != 1 || result.Updated[0] != changed.Templates[0].ID || len(result.Unchanged) != len(changed.Templates)-1 || len(result.Rejected) != 0 {
		t.Fatalf("official real-content v2 result=%#v err=%v", result, err)
	}
	current, err := transactions.ReadStore().GetTemplateVersion(t.Context(), changed.Templates[0].ID, nil)
	if err != nil || current.VersionNumber != 2 || current.Template.CurrentVersionNumber == nil || *current.Template.CurrentVersionNumber != 2 || current.TemplatePackageVersion != "1.0.0" {
		t.Fatalf("stored current official version=%#v err=%v", current, err)
	}

	service, err := builderapp.NewService(transactions, integrationClock{time.Date(2026, 7, 18, 6, 2, 0, 0, time.UTC)}, &integrationIDGenerator{}, personalSiteIntegrationRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	handler, err := builderapi.NewHandler(builderapi.Config{
		Service: service,
		Authenticate: func(request *http.Request) (builderapp.Actor, bool) {
			return builderapp.NewActor("api_gate_actor", []string{"builder.read"}), request.Header.Get("Authorization") == "Bearer gate"
		},
		Limits:       builderapp.DefaultLimits(),
		NewRequestID: func() (string, error) { return "req_mysql84_gate", nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, "/api/builder/templates?kind=official&status=published&templatePackageId=personal-site&limit=20", nil)
	request.Header.Set("Authorization", "Bearer gate")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("list official templates API status=%d body=%s", response.Code, response.Body.String())
	}
	var payload struct {
		Templates []struct {
			ID                     string  `json:"id"`
			TemplatePackageVersion string  `json:"templatePackageVersion"`
			CurrentVersionNumber   *uint64 `json:"currentVersionNumber"`
		} `json:"templates"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode template API response: %v", err)
	}
	found := false
	for _, template := range payload.Templates {
		if template.ID == changed.Templates[0].ID {
			found = template.TemplatePackageVersion == "1.0.0" && template.CurrentVersionNumber != nil && *template.CurrentVersionNumber == 2
		}
	}
	if !found {
		t.Fatalf("API did not expose official current v2 with exact package version: %#v", payload.Templates)
	}
}

func changeFirstOfficialHeroHeading(node *builder.Node) bool {
	if node == nil {
		return false
	}
	if heading, ok := node.Props["heading"].(string); ok && heading != "" {
		node.Props["heading"] = heading + " — v2"
		return true
	}
	for _, slot := range node.Children {
		for _, child := range slot {
			if changeFirstOfficialHeroHeading(child) {
				return true
			}
		}
	}
	return false
}

func TestMySQLOfficialTemplateSyncRejectsMetadataDriftWithoutRepair(t *testing.T) {
	cases := map[string]struct {
		query string
		args  []any
	}{
		"name":               {`UPDATE yk_builder_templates SET name='Drifted' WHERE id=?`, nil},
		"description":        {`UPDATE yk_builder_templates SET description='drifted' WHERE id=?`, nil},
		"draft":              {`UPDATE yk_builder_templates SET status='draft' WHERE id=?`, nil},
		"archived":           {`UPDATE yk_builder_templates SET status='archived' WHERE id=?`, nil},
		"personal collision": {`UPDATE yk_builder_templates SET kind='personal',owner_id='personal_owner' WHERE id=?`, nil},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			db := builderIntegrationDB(t)
			catalog, _ := personalsite.LoadCatalog()
			transactions := NewMySQLTransactions(db, personalSiteIntegrationRegistryProvider{}, builderapp.DefaultLimits())
			syncer, _ := builderapp.NewOfficialTemplateSynchronizer(transactions, integrationClock{time.Date(2026, 7, 18, 6, 0, 0, 0, time.UTC)}, nil)
			if _, err := syncer.Sync(t.Context(), catalog, builderapp.OfficialSyncOptions{}); err != nil {
				t.Fatal(err)
			}
			id := catalog.Templates[0].ID
			if _, err := db.ExecContext(t.Context(), test.query, append(test.args, id)...); err != nil {
				t.Fatal(err)
			}
			drifted := officialTemplateRowSignature(t, db)
			result, err := syncer.Sync(t.Context(), catalog, builderapp.OfficialSyncOptions{})
			after := officialTemplateRowSignature(t, db)
			if err != nil || result.Rejected[id] != "template_immutable" || len(result.Unchanged) != 5 || !reflect.DeepEqual(drifted, after) {
				t.Fatalf("result=%#v repaired=%v err=%v", result, !reflect.DeepEqual(drifted, after), err)
			}
		})
	}
}

func officialTemplateRowSignature(t *testing.T, db *sql.DB) []string {
	t.Helper()
	rows, err := db.QueryContext(t.Context(), `SELECT t.id,t.template_package_id,COALESCE(t.owner_id,''),t.kind,t.name,t.slug,COALESCE(t.description,''),t.status,t.current_version_number,t.created_at,t.updated_at,v.id,v.version_number,v.content_sha256,COALESCE(v.release_notes,'') FROM yk_builder_templates t JOIN yk_builder_template_versions v ON v.template_id=t.id ORDER BY t.id,v.version_number`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	result := []string{}
	for rows.Next() {
		var id, packageID, owner, kind, name, slug, description, status, versionID, hash, release string
		var current, version uint64
		var created, updated time.Time
		if err := rows.Scan(&id, &packageID, &owner, &kind, &name, &slug, &description, &status, &current, &created, &updated, &versionID, &version, &hash, &release); err != nil {
			t.Fatal(err)
		}
		result = append(result, fmt.Sprintf("%s|%s|%s|%s|%s|%s|%s|%s|%d|%s|%s|%s|%d|%s|%s", id, packageID, owner, kind, name, slug, description, status, current, created.UTC().Format(time.RFC3339Nano), updated.UTC().Format(time.RFC3339Nano), versionID, version, hash, release))
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return result
}

func TestMySQLBuilderRepositoryRoundTripsCanonicalDocument(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	now := time.Date(2026, 7, 15, 2, 3, 4, 123456000, time.UTC)
	document := builder.FixtureDocument()
	document.DataSources["largeInteger"] = json.Number("9007199254740993")
	document.Pages[0].Root.Responsive["preciseDecimal"] = builder.ResponsiveValue{Base: json.Number("0.123456789012345678901")}
	stored := builderapp.StoredDocument{Document: document, Revision: 0, Status: builderapp.DocumentDraft, PageRevisions: map[string]uint64{}, CreatedBy: "user_test", UpdatedBy: "user_test", CreatedAt: now, UpdatedAt: now}
	for _, page := range document.Pages {
		stored.PageRevisions[page.ID] = 0
	}
	project := builderapp.StoredProject{ID: document.ProjectID, Name: "fixture", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: "draft", CreatedBy: "user_test", CreatedAt: now, UpdatedAt: now}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		if err := store.CreateProject(t.Context(), project); err != nil {
			return err
		}
		return store.CreateDocument(t.Context(), stored)
	}); err != nil {
		t.Fatal(err)
	}
	got, err := transactions.ReadStore().GetDocument(t.Context(), document.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Document.DataSources["largeInteger"] != document.DataSources["largeInteger"] || got.Document.Pages[0].Root.Responsive["preciseDecimal"].Base != document.Pages[0].Root.Responsive["preciseDecimal"].Base {
		t.Fatalf("dynamic number round trip mismatch: got data=%#v props=%#v want data=%#v props=%#v", got.Document.DataSources, got.Document.Pages[0].Root.Props, document.DataSources, document.Pages[0].Root.Props)
	}
	if !reflect.DeepEqual(got, stored) {
		t.Fatalf("canonical round trip mismatch\n got=%#v\nwant=%#v", got, stored)
	}
	got.PageRevisions[document.Pages[0].ID] = 99
	got.Document.Pages[0].Root.Props["mutated"] = true
	again, err := transactions.ReadStore().GetDocument(context.Background(), document.ID)
	if err != nil {
		t.Fatal(err)
	}
	if again.PageRevisions[document.Pages[0].ID] != 0 || again.Document.Pages[0].Root.Props["mutated"] != nil {
		t.Fatal("returned builder aggregate is not independently owned")
	}
}

func TestMySQLBuilderRepositoryClassifiesDocumentCreationConflicts(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "create_conflicts")

	projectDuplicate, err := stored.Clone()
	if err != nil {
		t.Fatal(err)
	}
	projectDuplicate.Document.ID = "doc_same_project"
	for index := range projectDuplicate.Document.Pages {
		oldID := projectDuplicate.Document.Pages[index].ID
		newID := oldID + "_project_duplicate"
		projectDuplicate.Document.Pages[index].ID = newID
		delete(projectDuplicate.PageRevisions, oldID)
		projectDuplicate.PageRevisions[newID] = 0
	}
	err = transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.CreateDocument(t.Context(), projectDuplicate)
	})
	if !errors.Is(err, builderapp.ErrProjectBuilderExists) || errors.Is(err, builderapp.ErrRepositoryConflict) {
		t.Fatalf("project unique conflict = %v", err)
	}

	primaryDuplicate, err := stored.Clone()
	if err != nil {
		t.Fatal(err)
	}
	primaryDuplicate.Document.ProjectID = "project_primary_conflict"
	project := builderapp.StoredProject{ID: primaryDuplicate.Document.ProjectID, Name: "primary conflict", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: "draft", CreatedBy: "user_test", CreatedAt: stored.CreatedAt, UpdatedAt: stored.UpdatedAt}
	err = transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		if err := store.CreateProject(t.Context(), project); err != nil {
			return err
		}
		return store.CreateDocument(t.Context(), primaryDuplicate)
	})
	if !errors.Is(err, builderapp.ErrRepositoryConflict) || errors.Is(err, builderapp.ErrProjectBuilderExists) {
		t.Fatalf("document primary conflict = %v", err)
	}
}

func TestMySQLBuilderServiceClonesTemplatePagesForTwoProjects(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	now := time.Date(2026, 7, 15, 5, 0, 0, 0, time.UTC)
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	current := uint64(1)
	template := builderapp.StoredTemplate{TemplateSummary: builderapp.TemplateSummary{ID: "template_clone_service", TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", Kind: builderapp.TemplateOfficial, Name: "Clone", Slug: "clone-service", Status: builderapp.TemplatePublished, CurrentVersionNumber: &current, CreatedAt: now, UpdatedAt: now}}
	version := builderapp.StoredTemplateVersion{Template: template.TemplateSummary, ID: "template_clone_service_v1", TemplateID: template.ID, TemplatePackageVersion: "1.0.0", VersionNumber: current, SchemaVersion: document.SchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotDigest(payload), CreatedBy: "admin", CreatedAt: now}
	projects := []builderapp.StoredProject{
		{ID: "project_template_clone_1", Name: "Clone one", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: "draft", CreatedBy: "actor-1", CreatedAt: now, UpdatedAt: now},
		{ID: "project_template_clone_2", Name: "Clone two", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: "draft", CreatedBy: "actor-1", CreatedAt: now, UpdatedAt: now},
	}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		for _, project := range projects {
			if err := store.CreateProject(t.Context(), project); err != nil {
				return err
			}
		}
		return store.CreateTemplateVersion(t.Context(), template, version)
	}); err != nil {
		t.Fatal(err)
	}
	service, err := builderapp.NewService(transactions, integrationClock{now}, &integrationIDGenerator{values: []string{"bdoc_template_clone_1", "bdoc_template_clone_2"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	first, err := service.CreateDocument(t.Context(), builderapp.NewActor("actor-1", nil), builderapp.CreateDocumentRequest{ProjectID: projects[0].ID, TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", TemplateID: template.ID, TemplateVersion: &current})
	if err != nil {
		t.Fatal(err)
	}
	second, err := service.CreateDocument(t.Context(), builderapp.NewActor("actor-1", nil), builderapp.CreateDocumentRequest{ProjectID: projects[1].ID, TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", TemplateID: template.ID, TemplateVersion: &current})
	if err != nil {
		t.Fatal(err)
	}
	if first.Document.Pages[0].ID == document.Pages[0].ID || second.Document.Pages[0].ID == document.Pages[0].ID || first.Document.Pages[0].ID == second.Document.Pages[0].ID {
		t.Fatalf("template page IDs not isolated: template=%q first=%q second=%q", document.Pages[0].ID, first.Document.Pages[0].ID, second.Document.Pages[0].ID)
	}
}

func TestMySQLBuilderServiceAuthorizesBeforeCorruptAggregateDecode(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "projection_nonleak")
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_pages SET page_json=JSON_OBJECT() WHERE document_id=?`, stored.Document.ID); err != nil {
		t.Fatal(err)
	}
	service, err := builderapp.NewService(transactions, integrationClock{stored.UpdatedAt}, &integrationIDGenerator{}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	_, unauthorizedErr := service.GetDocument(t.Context(), builderapp.NewActor("other-user", nil), stored.Document.ID)
	_, missingErr := service.GetDocument(t.Context(), builderapp.NewActor("other-user", nil), "bdoc_missing_projection")
	if !errors.Is(unauthorizedErr, builderapp.ErrNotFound) || unauthorizedErr.Error() != missingErr.Error() {
		t.Fatalf("corrupt private aggregate leaked: unauthorized=%v missing=%v", unauthorizedErr, missingErr)
	}
}

func TestMySQLBuilderTemplateAuthorizationLockOrdering(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	now := time.Date(2026, 7, 15, 6, 0, 0, 0, time.UTC)
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	current := uint64(1)
	template := builderapp.StoredTemplate{TemplateSummary: builderapp.TemplateSummary{ID: "template_auth_lock", TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", Kind: builderapp.TemplateOfficial, Name: "Lock", Slug: "auth-lock", Status: builderapp.TemplatePublished, CurrentVersionNumber: &current, CreatedAt: now, UpdatedAt: now}}
	version := builderapp.StoredTemplateVersion{Template: template.TemplateSummary, ID: "template_auth_lock_v1", TemplateID: template.ID, TemplatePackageVersion: "1.0.0", VersionNumber: current, SchemaVersion: document.SchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotDigest(payload), CreatedBy: "admin", CreatedAt: now}
	project := builderapp.StoredProject{ID: "project_template_auth_lock", Name: "Auth lock", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: "draft", CreatedBy: "actor-1", CreatedAt: now, UpdatedAt: now}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		if err := store.CreateProject(t.Context(), project); err != nil {
			return err
		}
		return store.CreateTemplateVersion(t.Context(), template, version)
	}); err != nil {
		t.Fatal(err)
	}

	// The non-transactional preflight sees published, then archive commits
	// before creation starts its locking read. Creation must fail closed.
	reached, release := make(chan struct{}), make(chan struct{})
	ids := &blockingIntegrationIDGenerator{value: "bdoc_template_auth_lock", reached: reached, release: release}
	service, err := builderapp.NewService(transactions, integrationClock{now}, ids, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	createDone := make(chan error, 1)
	go func() {
		_, err := service.CreateDocument(context.Background(), builderapp.NewActor("actor-1", nil), builderapp.CreateDocumentRequest{ProjectID: project.ID, TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", TemplateID: template.ID, TemplateVersion: &current})
		createDone <- err
	}()
	<-reached
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_templates SET status='archived' WHERE id=?`, template.ID); err != nil {
		t.Fatal(err)
	}
	close(release)
	if err := <-createDone; !errors.Is(err, builderapp.ErrNotFound) {
		t.Fatalf("archive-first create error = %v", err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_templates SET status='published' WHERE id=?`, template.ID); err != nil {
		t.Fatal(err)
	}

	// Once the transactional locking read has completed, an archive update must
	// wait until that transaction releases the template and version rows.
	locked, unlock := make(chan struct{}), make(chan struct{})
	lockDone := make(chan error, 1)
	go func() {
		lockDone <- transactions.WithinTransaction(context.Background(), func(store builderapp.Store) error {
			if _, err := store.GetTemplateVersionForUpdate(context.Background(), template.ID, &current); err != nil {
				return err
			}
			close(locked)
			<-unlock
			return nil
		})
	}()
	<-locked
	archiveDone := make(chan error, 1)
	go func() {
		_, err := db.ExecContext(context.Background(), `UPDATE yk_builder_templates SET status='archived' WHERE id=?`, template.ID)
		archiveDone <- err
	}()
	select {
	case err := <-archiveDone:
		t.Fatalf("archive did not wait for template lock: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	close(unlock)
	if err := <-lockDone; err != nil {
		t.Fatal(err)
	}
	if err := <-archiveDone; err != nil {
		t.Fatal(err)
	}
}

func TestMySQLBuilderCommandProjectDocumentLockOrderAvoidsDeadlock(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "command_lock_order")
	service, err := builderapp.NewService(transactions, integrationClock{stored.UpdatedAt.Add(time.Second)}, &integrationIDGenerator{}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	projectLocked, allowDocument := make(chan struct{}), make(chan struct{})
	var releaseOnce sync.Once
	releaseDocument := func() { releaseOnce.Do(func() { close(allowDocument) }) }
	defer releaseDocument()
	lockerDone := make(chan error, 1)
	go func() {
		lockerDone <- transactions.WithinTransaction(ctx, func(store builderapp.Store) error {
			if _, err := store.GetProject(ctx, stored.Document.ProjectID, builderapp.LockUpdate); err != nil {
				return err
			}
			close(projectLocked)
			select {
			case <-allowDocument:
			case <-ctx.Done():
				return ctx.Err()
			}
			_, err := store.GetDocument(ctx, stored.Document.ID, builderapp.LockUpdate)
			return err
		})
	}()
	select {
	case <-projectLocked:
	case err := <-lockerDone:
		t.Fatalf("locker failed before acquiring project: %v", err)
	case <-ctx.Done():
		releaseDocument()
		select {
		case <-lockerDone:
		case <-time.After(time.Second):
		}
		t.Fatalf("timed out waiting for project lock: %v", ctx.Err())
	}
	basePage := uint64(0)
	applyDone := make(chan error, 1)
	go func() {
		_, err := service.ApplyCommandBatch(ctx, builderapp.NewActor("user_test", nil), builderapp.CommandBatch{DocumentID: stored.Document.ID, BaseRevision: 0, PageID: stored.Document.Pages[0].ID, BasePageRevision: &basePage, IdempotencyKey: "lock-order-key", Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "lock ordered"}}}})
		applyDone <- err
	}()
	var earlyApply bool
	var applyErr error
	timer := time.NewTimer(150 * time.Millisecond)
	select {
	case applyErr = <-applyDone:
		earlyApply = true
	case <-timer.C:
	case <-ctx.Done():
		applyErr, earlyApply = ctx.Err(), true
	}
	if !timer.Stop() {
		select {
		case <-timer.C:
		default:
		}
	}
	releaseDocument()
	var lockerErr error
	select {
	case lockerErr = <-lockerDone:
	case <-ctx.Done():
		lockerErr = ctx.Err()
	}
	if !earlyApply {
		select {
		case applyErr = <-applyDone:
		case <-ctx.Done():
			applyErr = ctx.Err()
		}
	}
	if lockerErr != nil {
		t.Fatalf("project-document locker: %v", lockerErr)
	}
	if earlyApply {
		t.Fatalf("apply bypassed held project lock: %v", applyErr)
	}
	if applyErr != nil {
		t.Fatalf("ordered apply: %v", applyErr)
	}
}

func TestMySQLBuilderCommandIdempotencyConcurrentDuplicateIncrementsOnce(t *testing.T) {
	db := builderIntegrationDB(t)
	db.SetMaxOpenConns(1)
	firstInner := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, firstInner, "command_idempotency")

	secondDB, err := sql.Open("mysql", strings.TrimSpace(os.Getenv("BUILDER_MYSQL_TEST_DSN")))
	if err != nil {
		t.Fatal(err)
	}
	secondDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = secondDB.Close() })
	if err := secondDB.PingContext(t.Context()); err != nil {
		t.Fatal(err)
	}
	secondTransactions := NewMySQLTransactions(secondDB, fixtureRegistryProvider{}, builderapp.DefaultLimits())

	reached, release := make(chan struct{}), make(chan struct{})
	var releaseOnce sync.Once
	releaseFirst := func() { releaseOnce.Do(func() { close(release) }) }
	defer releaseFirst()
	firstTransactions := &postCommitBarrierTransactions{inner: firstInner, reached: reached, release: release}
	now := stored.UpdatedAt.Add(time.Second)
	firstService, err := builderapp.NewService(firstTransactions, integrationClock{now}, &integrationIDGenerator{values: []string{"brec_command_first", "brec_command_token_first"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	secondService, err := builderapp.NewService(secondTransactions, integrationClock{now}, &integrationIDGenerator{values: []string{"brec_command_second", "brec_command_token_second", "brec_command_replay", "brec_command_token_replay"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	basePage := uint64(0)
	batch := builderapp.CommandBatch{DocumentID: stored.Document.ID, BaseRevision: 0, PageID: stored.Document.Pages[0].ID, BasePageRevision: &basePage, ClientSessionID: "mysql-barrier", IdempotencyKey: "concurrent-command-key", Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "only once"}}}}
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	type applyOutcome struct {
		result builderapp.CommandBatchResult
		err    error
	}
	firstDone := make(chan applyOutcome, 1)
	go func() {
		result, err := firstService.ApplyCommandBatch(ctx, builderapp.NewActor("user_test", nil), batch)
		firstDone <- applyOutcome{result: result, err: err}
	}()
	select {
	case <-reached:
	case outcome := <-firstDone:
		t.Fatalf("first request ended before reservation barrier: result=%#v err=%v", outcome.result, outcome.err)
	case <-ctx.Done():
		t.Fatalf("first reservation barrier timeout: %v", ctx.Err())
	}

	secondDone := make(chan applyOutcome, 1)
	go func() {
		result, err := secondService.ApplyCommandBatch(ctx, builderapp.NewActor("user_test", nil), batch)
		secondDone <- applyOutcome{result: result, err: err}
	}()
	select {
	case outcome := <-secondDone:
		if !errors.Is(outcome.err, builderapp.ErrRequestInProgress) {
			t.Fatalf("concurrent duplicate result=%#v err=%v", outcome.result, outcome.err)
		}
	case <-ctx.Done():
		t.Fatalf("concurrent duplicate timeout: %v", ctx.Err())
	}
	releaseFirst()
	var first applyOutcome
	select {
	case first = <-firstDone:
		if first.err != nil || first.result.Revision != 1 {
			t.Fatalf("first command completion: result=%#v err=%v", first.result, first.err)
		}
	case <-ctx.Done():
		t.Fatalf("first command completion timeout: %v", ctx.Err())
	}

	replay, err := secondService.ApplyCommandBatch(ctx, builderapp.NewActor("user_test", nil), batch)
	if err != nil || !replay.Replay || replay.Revision != 1 || replay.Response.ETag != first.result.Response.ETag || !reflect.DeepEqual(replay.Response.JSON, first.result.Response.JSON) {
		t.Fatalf("completed duplicate replay: result=%#v err=%v", replay, err)
	}
	current, err := secondTransactions.ReadStore().GetDocument(ctx, stored.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	if current.Revision != 1 || current.Document.Revision != 1 || current.PageRevisions[stored.Document.Pages[0].ID] != 1 {
		t.Fatalf("duplicate incremented more than once: revision=%d builder=%d pages=%v", current.Revision, current.Document.Revision, current.PageRevisions)
	}
}

func TestMySQLBuilderCommandIdempotencyKeyGrammarAvoidsCollationAliases(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "command_key_grammar")
	now := stored.UpdatedAt.Add(time.Second)
	ids := &integrationIDGenerator{values: []string{
		"brec_key_grammar_first", "brec_key_grammar_first_token",
		"brec_key_grammar_second", "brec_key_grammar_second_token",
	}}
	service, err := builderapp.NewService(transactions, integrationClock{now}, ids, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	basePageRevision := uint64(0)
	batch := builderapp.CommandBatch{DocumentID: stored.Document.ID, BaseRevision: 0, PageID: stored.Document.Pages[0].ID, BasePageRevision: &basePageRevision, IdempotencyKey: "key.one", Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "first"}}}}
	uppercase := batch
	uppercase.IdempotencyKey = "Key.one"
	if _, err := service.ApplyCommandBatch(t.Context(), builderapp.NewActor("user_test", nil), uppercase); !errors.Is(err, builderapp.ErrInvalidArgument) {
		t.Fatalf("uppercase collation alias was accepted: %v", err)
	}
	if _, err := service.ApplyCommandBatch(t.Context(), builderapp.NewActor("user_test", nil), batch); err != nil {
		t.Fatalf("lowercase key was rejected: %v", err)
	}
	second := batch
	second.IdempotencyKey = "key-two"
	if _, err := service.ApplyCommandBatch(t.Context(), builderapp.NewActor("user_test", nil), second); !errors.Is(err, builderapp.ErrPageConflict) {
		t.Fatalf("distinct legal key did not get an independent terminal receipt: %v", err)
	}
	var count int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_command_receipts WHERE document_id=?`, stored.Document.ID).Scan(&count); err != nil || count != 2 {
		t.Fatalf("legal keys collided: count=%d err=%v", count, err)
	}
}

func TestMySQLBuilderRepositoryEnforcesLogicalPageJSONLimit(t *testing.T) {
	db := builderIntegrationDB(t)
	defaultTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, defaultTransactions, "page_limit")

	current, err := defaultTransactions.ReadStore().GetDocument(t.Context(), stored.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	current.Revision, current.Document.Revision = 1, 1
	current.PageRevisions[current.Document.Pages[0].ID] = 1
	current.Document.Pages[0].Root.Responsive["escapeHeavy"] = builder.ResponsiveValue{Base: strings.Repeat("<&\"", 256)}
	current.UpdatedAt = current.UpdatedAt.Add(time.Second)
	pagePayload, err := json.Marshal(current.Document.Pages[0])
	if err != nil {
		t.Fatal(err)
	}
	limits := builderapp.DefaultLimits()
	limits.MaxPageJSONBytes = len(pagePayload)
	limitedTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, limits)
	if err := limitedTransactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), current, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{current.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatalf("escape-heavy page at logical maximum was rejected on write: %v", err)
	}
	if _, err := limitedTransactions.ReadStore().GetDocument(t.Context(), stored.Document.ID); err != nil {
		t.Fatalf("escape-heavy page at logical maximum was rejected on read: %v", err)
	}

	tooSmall := limits
	tooSmall.MaxPageJSONBytes--
	tooSmallTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, tooSmall)
	oversizedWrite, err := current.Clone()
	if err != nil {
		t.Fatal(err)
	}
	oversizedWrite.Revision, oversizedWrite.Document.Revision = 2, 2
	oversizedWrite.PageRevisions[oversizedWrite.Document.Pages[0].ID] = 2
	oversizedWrite.UpdatedAt = oversizedWrite.UpdatedAt.Add(time.Second)
	if err := tooSmallTransactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), oversizedWrite, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{oversizedWrite.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	}); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("oversized logical page write error = %v", err)
	}
	if _, err := tooSmallTransactions.ReadStore().GetDocument(t.Context(), stored.Document.ID); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("oversized logical page read error = %v", err)
	}
	afterRejectedWrite, err := limitedTransactions.ReadStore().GetDocument(t.Context(), stored.Document.ID)
	if err != nil || afterRejectedWrite.Revision != 1 {
		t.Fatalf("oversized page write reached SQL: revision=%d err=%v", afterRejectedWrite.Revision, err)
	}

	var envelope []byte
	if err := db.QueryRowContext(t.Context(), `SELECT page_json FROM yk_builder_pages WHERE id=?`, current.Document.Pages[0].ID).Scan(&envelope); err != nil {
		t.Fatal(err)
	}
	if len(envelope) <= len(pagePayload) {
		t.Fatalf("escape-heavy page did not exercise envelope expansion: inner=%d outer=%d", len(pagePayload), len(envelope))
	}
	logicalPayload, err := decodeLosslessJSON(envelope)
	if err != nil {
		t.Fatal(err)
	}
	maliciousOuter, err := json.Marshal(strings.Repeat(" ", len(pagePayload)*7) + string(logicalPayload))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_pages SET page_json=? WHERE id=?`, maliciousOuter, current.Document.Pages[0].ID); err != nil {
		t.Fatal(err)
	}
	if _, err := limitedTransactions.ReadStore().GetDocument(t.Context(), stored.Document.ID); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("malicious oversized page envelope error = %v", err)
	}
}

func TestMySQLBuilderRepositoryEnforcesLogicalSnapshotJSONLimit(t *testing.T) {
	db := builderIntegrationDB(t)
	defaultTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, defaultTransactions, "snapshot_limit")
	document := stored.Document
	document.DataSources["escapeHeavy"] = strings.Repeat("<&\"", 256)
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	limits := builderapp.DefaultLimits()
	limits.MaxSnapshotJSONBytes = len(payload)
	limitedTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, limits)
	version := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: "snapshot_limit_v1", DocumentID: document.ID, VersionNumber: 1, SourceRevision: uint64(document.Revision), SchemaVersion: document.SchemaVersion, ContentSHA256: snapshotDigest(payload), CreatedAt: stored.CreatedAt.Add(time.Second)}, DocumentJSON: payload}
	if err := limitedTransactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.CreateVersion(t.Context(), version)
	}); err != nil {
		t.Fatalf("escape-heavy snapshot at logical maximum was rejected on write: %v", err)
	}
	if _, err := limitedTransactions.ReadStore().GetVersion(t.Context(), document.ID, version.ID); err != nil {
		t.Fatalf("escape-heavy snapshot at logical maximum was rejected on read: %v", err)
	}

	tooSmall := limits
	tooSmall.MaxSnapshotJSONBytes--
	tooSmallTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, tooSmall)
	version2 := version.Clone()
	version2.ID, version2.VersionNumber = "snapshot_limit_v2", 2
	if err := tooSmallTransactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.CreateVersion(t.Context(), version2)
	}); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("oversized logical snapshot write error = %v", err)
	}
	if _, err := tooSmallTransactions.ReadStore().GetVersion(t.Context(), document.ID, version.ID); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("oversized logical snapshot read error = %v", err)
	}
	var count int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_versions WHERE document_id=?`, document.ID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("oversized snapshot write reached SQL: count=%d err=%v", count, err)
	}

	maliciousOuter, err := json.Marshal(strings.Repeat(" ", len(payload)*7) + string(payload))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_versions SET document_json=? WHERE id=?`, maliciousOuter, version.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := limitedTransactions.ReadStore().GetVersion(t.Context(), document.ID, version.ID); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("malicious oversized snapshot envelope error = %v", err)
	}
}

func TestMySQLBuilderRepositoryLocksOneDocumentRow(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	first := createIntegrationDocument(t, transactions, "lock_a")
	second := createIntegrationDocument(t, transactions, "lock_b")
	locked, release := make(chan struct{}), make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_ = transactions.WithinTransaction(context.Background(), func(store builderapp.Store) error {
			if _, err := store.GetDocument(context.Background(), first.Document.ID, builderapp.LockUpdate); err != nil {
				return err
			}
			close(locked)
			<-release
			return nil
		})
	}()
	<-locked
	released := false
	defer func() {
		if !released {
			close(release)
			wg.Wait()
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
	defer cancel()
	err := transactions.WithinTransaction(ctx, func(store builderapp.Store) error {
		_, err := store.GetDocument(ctx, first.Document.ID, builderapp.LockUpdate)
		return err
	})
	sameDocumentTimedOut := errors.Is(err, context.DeadlineExceeded)
	otherCtx, otherCancel := context.WithTimeout(context.Background(), time.Second)
	defer otherCancel()
	otherErr := transactions.WithinTransaction(otherCtx, func(store builderapp.Store) error {
		_, err := store.GetDocument(otherCtx, second.Document.ID, builderapp.LockUpdate)
		return err
	})
	close(release)
	released = true
	wg.Wait()
	if !sameDocumentTimedOut {
		t.Fatalf("same document did not respect context timeout: %v", err)
	}
	if otherErr != nil {
		t.Fatalf("unrelated document was blocked: %v", otherErr)
	}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		_, err := store.GetDocument(t.Context(), first.Document.ID, builderapp.LockUpdate)
		return err
	}); err != nil {
		t.Fatalf("same document did not become lockable after commit: %v", err)
	}
}

func TestMySQLBuilderRepositoryRollsBackPartialPageSave(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	original := createIntegrationDocument(t, transactions, "rollback")
	err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		current, err := store.GetDocument(t.Context(), original.Document.ID, builderapp.LockUpdate)
		if err != nil {
			return err
		}
		current.Revision++
		current.Document.Revision++
		current.UpdatedAt = current.UpdatedAt.Add(time.Second)
		return store.SaveDocument(t.Context(), current, builderapp.SaveSet{Global: true, Pages: builderapp.PageWriteNone, AssetReferences: []builderapp.AssetReference{{AssetID: "missing_asset"}}})
	})
	if err == nil {
		t.Fatal("expected injected asset foreign-key failure")
	}
	again, err := transactions.ReadStore().GetDocument(t.Context(), original.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	if again.Revision != 0 || !reflect.DeepEqual(again.PageRevisions, original.PageRevisions) {
		t.Fatalf("partial save was not rolled back: revision=%d pages=%v", again.Revision, again.PageRevisions)
	}
}

func TestMySQLBuilderRepositoryValidatesReceiptPageOwnership(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	first := createIntegrationDocument(t, transactions, "receipt_a")
	second := createIntegrationDocument(t, transactions, "receipt_b")
	now := time.Date(2026, 7, 15, 3, 0, 0, 0, time.UTC)
	reservation := builderapp.ReceiptReservation{ID: "receipt_cross", DocumentID: first.Document.ID, IdempotencyKey: "cross", RequestFingerprint: strings.Repeat("a", 64), PageID: second.Document.Pages[0].ID, ProcessingToken: strings.Repeat("b", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
	err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		_, err := store.ReserveReceipt(t.Context(), reservation)
		return err
	})
	if !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("expected cross-document validation error, got %v", err)
	}
	var count int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_command_receipts`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("cross-document receipt was written: count=%d err=%v", count, err)
	}
	for index, pageID := range []string{"", first.Document.Pages[0].ID} {
		request := reservation
		request.ID = fmt.Sprintf("receipt_ok_%d", index)
		request.IdempotencyKey = fmt.Sprintf("ok_%d", index)
		request.PageID = pageID
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
			result, err := store.ReserveReceipt(t.Context(), request)
			if err != nil {
				return err
			}
			if result.Disposition != builderapp.ReceiptReserved {
				return fmt.Errorf("unexpected disposition %s", result.Disposition)
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestMySQLBuilderReceiptReservationDoesNotReverseDocumentPageLocks(t *testing.T) {
	db := builderIntegrationDB(t)
	db.SetMaxOpenConns(6)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "receipt_lock_order")
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()

	blocker, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	blockerOpen := true
	defer func() {
		if blockerOpen {
			_ = blocker.Rollback()
		}
	}()
	var lockedDocument string
	if err := blocker.QueryRowContext(ctx, `SELECT id FROM yk_builder_documents WHERE id=? FOR UPDATE`, stored.Document.ID).Scan(&lockedDocument); err != nil {
		t.Fatal(err)
	}

	secondDB, err := sql.Open("mysql", strings.TrimSpace(os.Getenv("BUILDER_MYSQL_TEST_DSN")))
	if err != nil {
		t.Fatal(err)
	}
	secondDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = secondDB.Close() })
	secondTransactions := NewMySQLTransactions(secondDB, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	now := stored.UpdatedAt.Add(time.Second)
	request := builderapp.ReceiptReservation{ID: "receipt_lock_order", DocumentID: stored.Document.ID, IdempotencyKey: "lock-order-new-key", RequestFingerprint: strings.Repeat("d", 64), PageID: stored.Document.Pages[0].ID, ProcessingToken: strings.Repeat("e", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
	reserveDone := make(chan error, 1)
	go func() {
		reserveDone <- secondTransactions.WithinTransaction(ctx, func(store builderapp.Store) error {
			_, err := store.ReserveReceipt(ctx, request)
			return err
		})
	}()

	insertObserved := false
	poll := time.NewTicker(20 * time.Millisecond)
	defer poll.Stop()
	for !insertObserved {
		select {
		case err := <-reserveDone:
			_ = blocker.Rollback()
			blockerOpen = false
			t.Fatalf("reservation ended before document lock released: %v", err)
		case <-poll.C:
			var count int
			if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE DB=DATABASE() AND INFO LIKE 'INSERT INTO yk_builder_command_receipts%'`).Scan(&count); err != nil {
				_ = blocker.Rollback()
				blockerOpen = false
				t.Fatalf("inspect reservation wait: %v", err)
			}
			insertObserved = count > 0
		case <-ctx.Done():
			_ = blocker.Rollback()
			blockerOpen = false
			t.Fatalf("reservation insert was not observed: %v", ctx.Err())
		}
	}

	probe, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	var lockedPage string
	probeErr := probe.QueryRowContext(ctx, `SELECT id FROM yk_builder_pages WHERE document_id=? AND id=? FOR UPDATE NOWAIT`, stored.Document.ID, stored.Document.Pages[0].ID).Scan(&lockedPage)
	_ = probe.Rollback()
	if err := blocker.Rollback(); err != nil {
		t.Fatal(err)
	}
	blockerOpen = false
	var reserveErr error
	select {
	case reserveErr = <-reserveDone:
	case <-ctx.Done():
		reserveErr = ctx.Err()
	}
	if probeErr != nil {
		t.Fatalf("transaction A held page write lock while waiting for document: %v", probeErr)
	}
	if reserveErr != nil {
		t.Fatalf("reservation after document release: %v", reserveErr)
	}
}

func TestMySQLBuilderRepositoryConcurrentFirstReceiptReservationHasBusinessOutcome(t *testing.T) {
	db := builderIntegrationDB(t)
	db.SetMaxOpenConns(8)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "receipt_concurrent")
	now := time.Date(2026, 7, 15, 3, 30, 0, 0, time.UTC)
	base := builderapp.ReceiptReservation{DocumentID: stored.Document.ID, IdempotencyKey: "first-key", RequestFingerprint: strings.Repeat("c", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now}

	type reservationOutcome struct {
		result builderapp.ReceiptReservationResult
		err    error
	}
	start := make(chan struct{})
	outcomes := make(chan reservationOutcome, 2)
	var ready sync.WaitGroup
	ready.Add(2)
	for index := 0; index < 2; index++ {
		index := index
		go func() {
			request := base
			request.ID = fmt.Sprintf("receipt_concurrent_%d", index)
			request.ProcessingToken = strings.Repeat(fmt.Sprintf("%d", index+1), 64)
			ready.Done()
			<-start
			var result builderapp.ReceiptReservationResult
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			err := transactions.WithinTransaction(ctx, func(store builderapp.Store) error {
				var err error
				result, err = store.ReserveReceipt(ctx, request)
				return err
			})
			outcomes <- reservationOutcome{result: result, err: err}
		}()
	}
	ready.Wait()
	close(start)

	dispositions := map[builderapp.ReceiptReservationDisposition]int{}
	for index := 0; index < 2; index++ {
		outcome := <-outcomes
		if outcome.err != nil {
			t.Fatalf("concurrent first reservation escaped business semantics: %v", outcome.err)
		}
		dispositions[outcome.result.Disposition]++
	}
	if dispositions[builderapp.ReceiptReserved] != 1 || dispositions[builderapp.ReceiptBusy]+dispositions[builderapp.ReceiptReplay] != 1 {
		t.Fatalf("unexpected concurrent dispositions: %v", dispositions)
	}
}

func TestMySQLBuilderRepositoryRejectsCrossDocumentPageReference(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	first := createIntegrationDocument(t, transactions, "asset_a")
	second := createIntegrationDocument(t, transactions, "asset_b")
	now := time.Date(2026, 7, 15, 4, 0, 0, 0, time.UTC)
	if _, err := db.ExecContext(t.Context(), `INSERT INTO yk_media_assets (id,owner_id,kind,mime_type,byte_size,storage_provider,object_key,sha256,status,created_at,updated_at) VALUES ('asset_test','user_test','image','image/png',1,'test','asset_test',?,'ready',?,?)`, strings.Repeat("c", 64), now, now); err != nil {
		t.Fatal(err)
	}
	cross := builderapp.AssetReference{DocumentID: second.Document.ID, AssetID: "asset_test", PageID: first.Document.Pages[0].ID, CreatedAt: now}
	err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		current, err := store.GetDocument(t.Context(), second.Document.ID, builderapp.LockUpdate)
		if err != nil {
			return err
		}
		current.Revision, current.Document.Revision = 1, 1
		current.UpdatedAt = now
		return store.SaveDocument(t.Context(), current, builderapp.SaveSet{Pages: builderapp.PageWriteNone, AssetReferences: []builderapp.AssetReference{cross}})
	})
	if !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("expected composite FK validation error, got %v", err)
	}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		current, err := store.GetDocument(t.Context(), second.Document.ID, builderapp.LockUpdate)
		if err != nil {
			return err
		}
		current.Revision, current.Document.Revision = 1, 1
		current.UpdatedAt = now
		return store.SaveDocument(t.Context(), current, builderapp.SaveSet{Pages: builderapp.PageWriteNone, AssetReferences: []builderapp.AssetReference{{DocumentID: second.Document.ID, AssetID: "asset_test", CreatedAt: now}}})
	}); err != nil {
		t.Fatalf("document-level asset reference failed: %v", err)
	}
}

func TestMySQLBuilderRepositoryMapsRouteAndTemplateVersionDuplicates(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "unique")
	now := stored.UpdatedAt.Add(time.Second)
	originalPage := stored.Document.Pages[0]
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_pages SET route_path='/db-home' WHERE id=?`, originalPage.ID); err != nil {
		t.Fatal(err)
	}
	rogue := originalPage
	rogue.ID, rogue.Key, rogue.RoutePath, rogue.SortOrder = "page_rogue", "rogue", "/", 999
	payload, err := json.Marshal(rogue)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), `INSERT INTO yk_builder_pages (id,document_id,page_key,route_path,title,sort_order,page_revision,page_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`, rogue.ID, stored.Document.ID, rogue.Key, rogue.RoutePath, rogue.Title, rogue.SortOrder, 0, payload, now, now); err != nil {
		t.Fatal(err)
	}
	stored.Revision, stored.Document.Revision = 1, 1
	stored.UpdatedAt = now
	stored.PageRevisions[stored.Document.Pages[0].ID] = 1
	err = transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), stored, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{stored.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	})
	if !errors.Is(err, builderapp.ErrRepositoryConflict) {
		t.Fatalf("expected duplicate route repository conflict, got %v", err)
	}
	var routeCount int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_pages WHERE document_id=? AND route_path='/'`, stored.Document.ID).Scan(&routeCount); err != nil || routeCount != 1 {
		t.Fatalf("duplicate route left unexpected rows: count=%d err=%v", routeCount, err)
	}

	snapshot, _ := json.Marshal(builder.FixtureDocument())
	current := uint64(1)
	template := builderapp.StoredTemplate{TemplateSummary: builderapp.TemplateSummary{ID: "tpl_unique", TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", OwnerID: "user_test", Kind: builderapp.TemplatePersonal, Name: "Unique", Slug: "unique", Status: builderapp.TemplateDraft, CurrentVersionNumber: &current, CreatedAt: now, UpdatedAt: now}}
	version := builderapp.StoredTemplateVersion{Template: template.TemplateSummary, ID: "tplver_unique", TemplateID: template.ID, TemplatePackageVersion: "1.0.0", VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: snapshot, ContentSHA256: snapshotDigest(snapshot), CreatedAt: now}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreateTemplateVersion(t.Context(), template, version) }); err != nil {
		t.Fatal(err)
	}
	err = transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreateTemplateVersion(t.Context(), template, version) })
	if !errors.Is(err, builderapp.ErrRepositoryConflict) {
		t.Fatalf("expected duplicate template version conflict, got %v", err)
	}
	var versionCount int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_template_versions WHERE template_id=?`, template.ID).Scan(&versionCount); err != nil || versionCount != 1 {
		t.Fatalf("duplicate template version left unexpected rows: count=%d err=%v", versionCount, err)
	}
}

func TestMySQLBuilderRepositoryRejectsMalformedPersistedPageJSON(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "malformed")
	pageID := stored.Document.Pages[0].ID
	pagePayload, err := json.Marshal(stored.Document.Pages[0])
	if err != nil {
		t.Fatal(err)
	}
	var malformed map[string]any
	decoder := json.NewDecoder(strings.NewReader(string(pagePayload)))
	decoder.UseNumber()
	if err := decoder.Decode(&malformed); err != nil {
		t.Fatal(err)
	}
	malformed["unknownField"] = true
	pagePayload, err = json.Marshal(malformed)
	if err != nil {
		t.Fatal(err)
	}
	pagePayload, err = encodeLosslessJSON(pagePayload)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_pages SET page_json=? WHERE id=?`, pagePayload, pageID); err != nil {
		t.Fatal(err)
	}
	_, err = transactions.ReadStore().GetDocument(t.Context(), stored.Document.ID)
	if !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("expected strict JSON validation error, got %v", err)
	}
}

func TestMySQLBuilderRepositoryKeepsCompletedReceiptAfterPageDeletion(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "receipt_history")
	now := time.Date(2026, 7, 15, 5, 0, 0, 0, time.UTC)
	basePageRevision := uint64(0)
	request := builderapp.ReceiptReservation{ID: "receipt_history", DocumentID: stored.Document.ID, IdempotencyKey: "history", RequestFingerprint: strings.Repeat("e", 64), PageID: stored.Document.Pages[0].ID, BasePageRevision: &basePageRevision, ProcessingToken: strings.Repeat("f", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		_, err := store.ReserveReceipt(t.Context(), request)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	completedAt := now.Add(time.Second)
	resultRevision := uint64(1)
	resultPageRevision := uint64(1)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		receipt, err := store.LockReceipt(t.Context(), request.DocumentID, request.IdempotencyKey)
		if err != nil {
			return err
		}
		current, err := store.GetDocument(t.Context(), stored.Document.ID, builderapp.LockUpdate)
		if err != nil {
			return err
		}
		current.Document.Pages[0].ID += "_replacement"
		current.PageRevisions = map[string]uint64{current.Document.Pages[0].ID: 0}
		current.Revision, current.Document.Revision = 1, 1
		current.UpdatedAt = completedAt
		if err := store.SaveDocument(t.Context(), current, builderapp.SaveSet{Pages: builderapp.PageWriteReplaceAll, AssetReferences: []builderapp.AssetReference{}}); err != nil {
			return err
		}
		receipt.Status = builderapp.ReceiptCompleted
		receipt.ResponseOutcome = builderapp.ResponseSucceeded
		receipt.ResponseETag = "builder-history-r1"
		receipt.ResponseJSON = json.RawMessage(`{"ok":true}`)
		receipt.CompletedAt = &completedAt
		receipt.ResultRevision = &resultRevision
		receipt.ResultPageRevision = &resultPageRevision
		return store.CompleteReceipt(t.Context(), receipt)
	}); err != nil {
		t.Fatal(err)
	}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		result, err := store.ReserveReceipt(t.Context(), request)
		if err != nil {
			return err
		}
		if result.Disposition != builderapp.ReceiptReplay || result.Receipt.PageID != request.PageID || !reflect.DeepEqual(result.Receipt.ResponseJSON, json.RawMessage(`{"ok":true}`)) {
			return fmt.Errorf("completed receipt did not replay after page deletion: %#v", result)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func TestMySQLBuilderRepositoryAppliesReceiptIdempotencySemantics(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "receipt_idempotency")
	now := time.Date(2026, 7, 15, 6, 0, 0, 0, time.UTC)
	request := builderapp.ReceiptReservation{ID: "receipt_idempotency", DocumentID: stored.Document.ID, IdempotencyKey: "same-key", RequestFingerprint: strings.Repeat("1", 64), ProcessingToken: strings.Repeat("2", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
	reserve := func(request builderapp.ReceiptReservation) (builderapp.ReceiptReservationResult, error) {
		var result builderapp.ReceiptReservationResult
		err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
			var err error
			result, err = store.ReserveReceipt(t.Context(), request)
			return err
		})
		return result, err
	}
	first, err := reserve(request)
	if err != nil || first.Disposition != builderapp.ReceiptReserved {
		t.Fatalf("first reservation failed: result=%#v err=%v", first, err)
	}
	busy, err := reserve(request)
	if err != nil || busy.Disposition != builderapp.ReceiptBusy {
		t.Fatalf("active duplicate was not busy: result=%#v err=%v", busy, err)
	}
	different := request
	different.RequestFingerprint = strings.Repeat("3", 64)
	if _, err := reserve(different); !errors.Is(err, builderapp.ErrIdempotencyReuse) {
		t.Fatalf("different fingerprint did not return idempotency reuse: %v", err)
	}
	var count int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_command_receipts WHERE document_id=? AND idempotency_key=?`, request.DocumentID, request.IdempotencyKey).Scan(&count); err != nil || count != 1 {
		t.Fatalf("idempotency key left unexpected rows: count=%d err=%v", count, err)
	}
	primary := request
	primary.IdempotencyKey = "different-key"
	if _, err := reserve(primary); !errors.Is(err, builderapp.ErrRepositoryConflict) {
		t.Fatalf("primary receipt ID duplicate was not repository conflict: %v", err)
	}
}

func TestMySQLBuilderRepositoryRejectsMalformedTerminalReceipt(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "receipt_malformed")
	now := time.Date(2026, 7, 15, 7, 0, 0, 0, time.UTC)
	successEnvelope, err := marshalReceiptResponseEnvelope(builderapp.CommandReceipt{ResponseOutcome: builderapp.ResponseSucceeded, ResponseETag: "builder-receipt-r1", ResponseJSON: json.RawMessage(`{"ok":true}`)}, builderapp.DefaultLimits().MaxSnapshotJSONBytes)
	if err != nil {
		t.Fatal(err)
	}
	failedEnvelope, err := marshalReceiptResponseEnvelope(builderapp.CommandReceipt{ResponseOutcome: builderapp.ResponseRejected, ResponseErrorCode: "validation_failed", ResponseJSON: json.RawMessage(`{"error":true}`)}, builderapp.DefaultLimits().MaxSnapshotJSONBytes)
	if err != nil {
		t.Fatal(err)
	}
	failedETagEnvelope, err := marshalReceiptResponseEnvelope(builderapp.CommandReceipt{ResponseOutcome: builderapp.ResponseRejected, ResponseErrorCode: "validation_failed", ResponseETag: "unexpected", ResponseJSON: json.RawMessage(`{"error":true}`)}, builderapp.DefaultLimits().MaxSnapshotJSONBytes)
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name       string
		pageScoped bool
		update     string
		envelope   []byte
	}{
		{name: "completed page missing result page revision", pageScoped: true, update: "status='completed',result_revision=1,result_page_revision=NULL", envelope: successEnvelope},
		{name: "completed global has result page revision", update: "status='completed',result_revision=1,result_page_revision=1", envelope: successEnvelope},
		{name: "completed page missing base page revision", pageScoped: true, update: "status='completed',base_page_revision=NULL,result_revision=1,result_page_revision=1", envelope: successEnvelope},
		{name: "completed global has base page revision", update: "status='completed',base_page_revision=0,result_revision=1,result_page_revision=NULL", envelope: successEnvelope},
		{name: "failed has result revision", update: "status='failed',result_revision=1,result_page_revision=NULL", envelope: failedEnvelope},
		{name: "failed has result page revision", update: "status='failed',result_revision=NULL,result_page_revision=1", envelope: failedEnvelope},
		{name: "failed has etag", update: "status='failed',result_revision=NULL,result_page_revision=NULL", envelope: failedETagEnvelope},
	}
	for index, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			request := builderapp.ReceiptReservation{ID: fmt.Sprintf("receipt_malformed_%d", index), DocumentID: stored.Document.ID, IdempotencyKey: fmt.Sprintf("malformed-%d", index), RequestFingerprint: strings.Repeat("4", 64), ProcessingToken: strings.Repeat("5", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
			if test.pageScoped {
				request.PageID = stored.Document.Pages[0].ID
				basePageRevision := uint64(0)
				request.BasePageRevision = &basePageRevision
			}
			if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { _, err := store.ReserveReceipt(t.Context(), request); return err }); err != nil {
				t.Fatal(err)
			}
			query := `UPDATE yk_builder_command_receipts SET ` + test.update + `,processing_token=NULL,processing_expires_at=NULL,completed_at=?,response_json=? WHERE id=?`
			if _, err := db.ExecContext(t.Context(), query, now.Add(time.Second), test.envelope, request.ID); err != nil {
				t.Fatal(err)
			}
			if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
				_, err := store.LockReceipt(t.Context(), request.DocumentID, request.IdempotencyKey)
				return err
			}); !errors.Is(err, builderapp.ErrValidation) {
				t.Fatalf("malformed terminal receipt was replayable: %v", err)
			}
		})
	}
}

func TestMySQLBuilderRepositoryVersionsRoundTripAndPage(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "versions")
	now := stored.CreatedAt.Add(time.Minute)
	makeVersion := func(id string, number uint64, document builder.Document) builderapp.StoredVersion {
		payload, err := json.Marshal(document)
		if err != nil {
			t.Fatal(err)
		}
		return builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: id, DocumentID: document.ID, VersionNumber: number, SourceRevision: uint64(document.Revision), SchemaVersion: document.SchemaVersion, ContentSHA256: snapshotDigest(payload), CreatedAt: now.Add(time.Duration(number) * time.Second)}, DocumentJSON: payload}
	}
	version1 := makeVersion("version_1", 1, stored.Document)
	document2 := stored.Document
	document2.GlobalSettings.SEODefaults.Description = "second snapshot"
	document2.DataSources["largeInteger"] = json.Number("9007199254740993")
	document2.Pages[0].Root.Responsive["preciseDecimal"] = builder.ResponsiveValue{Base: json.Number("0.123456789012345678901")}
	version2 := makeVersion("version_2", 2, document2)
	for _, version := range []builderapp.StoredVersion{version1, version2} {
		version := version
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreateVersion(t.Context(), version) }); err != nil {
			t.Fatal(err)
		}
	}
	firstPage, err := transactions.ReadStore().ListVersions(t.Context(), stored.Document.ID, builderapp.PageRequest{Limit: 1})
	if err != nil || len(firstPage) != 1 || firstPage[0].ID != version2.ID {
		t.Fatalf("unexpected first version page: %#v err=%v", firstPage, err)
	}
	cursor := base64.RawURLEncoding.EncodeToString([]byte("2:version_2"))
	secondPage, err := transactions.ReadStore().ListVersions(t.Context(), stored.Document.ID, builderapp.PageRequest{Limit: 1, Cursor: cursor})
	if err != nil || len(secondPage) != 1 || secondPage[0].ID != version1.ID {
		t.Fatalf("unexpected second version page: %#v err=%v", secondPage, err)
	}
	got, err := transactions.ReadStore().GetVersion(t.Context(), stored.Document.ID, version1.ID)
	if err != nil || !reflect.DeepEqual(got, version1) {
		t.Fatalf("version round trip mismatch: %#v err=%v", got, err)
	}
	withoutMigration := NewMySQLTransactions(db, rejectingRegistryProvider{}, builderapp.DefaultLimits())
	raw, err := withoutMigration.ReadStore().GetVersion(t.Context(), stored.Document.ID, version1.ID)
	if err != nil || !bytes.Equal(raw.DocumentJSON, version1.DocumentJSON) || raw.ContentSHA256 != version1.ContentSHA256 {
		t.Fatalf("raw version read invoked migration or changed bytes: version=%#v err=%v", raw, err)
	}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		latest, err := store.GetLatestVersionSummary(t.Context(), stored.Document.ID)
		if err != nil || latest.ID != version2.ID {
			return fmt.Errorf("latest indexed lookup=%#v: %w", latest, err)
		}
		duplicate, err := store.GetVersionByChecksum(t.Context(), stored.Document.ID, version1.ContentSHA256)
		if err != nil || duplicate.ID != version1.ID || !bytes.Equal(duplicate.DocumentJSON, version1.DocumentJSON) {
			return fmt.Errorf("checksum indexed lookup=%#v: %w", duplicate, err)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	got.DocumentJSON[0] = 'x'
	again, err := transactions.ReadStore().GetVersion(t.Context(), stored.Document.ID, version1.ID)
	if err != nil || reflect.DeepEqual(got.DocumentJSON, again.DocumentJSON) {
		t.Fatalf("version bytes are not independently owned: err=%v", err)
	}
	preciseVersion, err := transactions.ReadStore().GetVersion(t.Context(), stored.Document.ID, version2.ID)
	if err != nil {
		t.Fatal(err)
	}
	var preciseDocument builder.Document
	if err := json.Unmarshal(preciseVersion.DocumentJSON, &preciseDocument); err != nil {
		t.Fatal(err)
	}
	if preciseDocument.DataSources["largeInteger"] != json.Number("9007199254740993") || preciseDocument.Pages[0].Root.Responsive["preciseDecimal"].Base != json.Number("0.123456789012345678901") {
		t.Fatalf("version snapshot numbers lost precision: data=%#v props=%#v", preciseDocument.DataSources, preciseDocument.Pages[0].Root.Props)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_versions SET content_sha256=? WHERE id=?`, strings.Repeat("0", 64), version1.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := transactions.ReadStore().GetVersion(t.Context(), stored.Document.ID, version1.ID); !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("corrupted version hash was accepted: %v", err)
	}
	nonCanonical := append(append([]byte(nil), version1.DocumentJSON...), '\n')
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_versions SET document_json=?,content_sha256=? WHERE id=?`, nonCanonical, snapshotDigest(nonCanonical), version1.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := transactions.ReadStore().GetVersion(t.Context(), stored.Document.ID, version1.ID); !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("non-canonical raw version was accepted: %v", err)
	}
}

func TestMySQLBuilderRepositoryReadsLegacyRawBeforeServiceMigration(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "version_legacy_raw")
	payload, err := json.Marshal(stored.Document)
	if err != nil {
		t.Fatal(err)
	}
	version := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: "bver_legacy_raw", DocumentID: stored.Document.ID, VersionNumber: 1, SourceRevision: 0, SchemaVersion: stored.Document.SchemaVersion, ContentSHA256: snapshotDigest(payload), CreatedBy: "user_test", CreatedAt: stored.CreatedAt.Add(time.Second)}, DocumentJSON: payload}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreateVersion(t.Context(), version) }); err != nil {
		t.Fatal(err)
	}
	var raw map[string]any
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.UseNumber()
	if err := decoder.Decode(&raw); err != nil {
		t.Fatal(err)
	}
	raw["legacyUnknown"] = map[string]any{"heading": "kept raw"}
	legacy, err := json.Marshal(raw)
	if err != nil {
		t.Fatal(err)
	}
	legacyHash := snapshotDigest(legacy)
	legacyEnvelope, err := encodeLosslessJSONWithinLimit(legacy, builderapp.DefaultLimits().MaxSnapshotJSONBytes)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_versions SET document_json=?,content_sha256=? WHERE id=?`, legacyEnvelope, legacyHash, version.ID); err != nil {
		t.Fatal(err)
	}
	rawTransactions := NewMySQLTransactions(db, rejectingRegistryProvider{}, builderapp.DefaultLimits())
	read, err := rawTransactions.ReadStore().GetVersion(t.Context(), stored.Document.ID, version.ID)
	if err != nil || !bytes.Equal(read.DocumentJSON, legacy) || read.ContentSHA256 != legacyHash {
		t.Fatalf("legacy raw storage read=%#v err=%v", read, err)
	}
	service, err := builderapp.NewService(transactions, integrationClock{stored.UpdatedAt.Add(time.Minute)}, &integrationIDGenerator{values: []string{"bver_unused_protection"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.RestoreVersion(t.Context(), builderapp.NewActor("user_test", nil), stored.Document.ID, version.ID, builderapp.RestoreVersionRequest{BaseRevision: 0})
	if !errors.Is(err, builderapp.ErrValidation) || !strings.Contains(err.Error(), "migrate builder version from raw JSON") {
		t.Fatalf("legacy raw did not reach service migration boundary: %v", err)
	}
	var afterJSON []byte
	var afterHash string
	var versionCount int
	if err := db.QueryRowContext(t.Context(), `SELECT document_json,content_sha256 FROM yk_builder_versions WHERE id=?`, version.ID).Scan(&afterJSON, &afterHash); err != nil || !bytes.Equal(afterJSON, legacyEnvelope) || afterHash != legacyHash {
		t.Fatalf("rejected migration mutated raw history: bytesEqual=%v hash=%s err=%v", bytes.Equal(afterJSON, legacyEnvelope), afterHash, err)
	}
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_versions WHERE document_id=?`, stored.Document.ID).Scan(&versionCount); err != nil || versionCount != 1 {
		t.Fatalf("rejected migration persisted protection version: count=%d err=%v", versionCount, err)
	}
}

func TestMySQLBuilderServiceConcurrentVersionCreationAllocatesOncePerSnapshot(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	db := builderIntegrationDB(t)
	db.SetMaxOpenConns(2)
	firstTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, firstTransactions, "service_version_concurrent")
	secondDB, err := sql.Open("mysql", strings.TrimSpace(os.Getenv("BUILDER_MYSQL_TEST_DSN")))
	if err != nil {
		t.Fatal(err)
	}
	secondDB.SetMaxOpenConns(2)
	t.Cleanup(func() { _ = secondDB.Close() })
	if err := secondDB.PingContext(t.Context()); err != nil {
		t.Fatal(err)
	}
	secondTransactions := NewMySQLTransactions(secondDB, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	ready := make(chan struct{}, 4)
	release := make(chan struct{})
	firstBarrier := transactionEntryBarrier{inner: firstTransactions, ready: ready, release: release}
	secondBarrier := transactionEntryBarrier{inner: secondTransactions, ready: ready, release: release}
	now := stored.UpdatedAt.Add(time.Second)
	firstService, err := builderapp.NewService(firstBarrier, integrationClock{now}, &integrationIDGenerator{values: []string{"bver_concurrent_a1", "bver_concurrent_a2"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	secondService, err := builderapp.NewService(secondBarrier, integrationClock{now}, &integrationIDGenerator{values: []string{"bver_concurrent_b1", "bver_concurrent_b2"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	actor := builderapp.NewActor("user_test", nil)
	type outcome struct {
		version builderapp.StoredVersion
		err     error
	}
	createPair := func(base uint64, synchronize bool) (outcome, outcome) {
		results := make(chan outcome, 2)
		for _, service := range []*builderapp.Service{firstService, secondService} {
			service := service
			go func() {
				version, err := service.CreateVersion(ctx, actor, stored.Document.ID, builderapp.CreateVersionRequest{BaseRevision: base})
				results <- outcome{version: version, err: err}
			}()
		}
		if synchronize {
			for reached := 0; reached < 2; reached++ {
				select {
				case <-ready:
				case <-ctx.Done():
					t.Fatalf("concurrent creators did not reach transaction boundary: %v", ctx.Err())
				}
			}
			close(release)
		}
		var pair [2]outcome
		for index := range pair {
			select {
			case pair[index] = <-results:
			case <-ctx.Done():
				t.Fatalf("concurrent creator did not finish: %v", ctx.Err())
			}
		}
		return pair[0], pair[1]
	}
	first, duplicate := createPair(0, true)
	if first.err != nil || duplicate.err != nil || first.version.ID != duplicate.version.ID || first.version.VersionNumber != 1 || duplicate.version.VersionNumber != 1 {
		t.Fatalf("concurrent first snapshot: first=%#v duplicate=%#v", first, duplicate)
	}
	current, err := firstTransactions.ReadStore().GetDocument(t.Context(), stored.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	current.Revision, current.Document.Revision = 1, 1
	current.PageRevisions[current.Document.Pages[0].ID] = 1
	current.Document.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0].Props["heading"] = "second"
	current.UpdatedAt = now.Add(time.Second)
	if err := firstTransactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), current, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{current.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatal(err)
	}
	second, secondDuplicate := createPair(1, false)
	if second.err != nil || secondDuplicate.err != nil || second.version.ID != secondDuplicate.version.ID || second.version.VersionNumber != 2 || secondDuplicate.version.VersionNumber != 2 {
		t.Fatalf("concurrent second snapshot: first=%#v duplicate=%#v", second, secondDuplicate)
	}
	var count int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_versions WHERE document_id=?`, stored.Document.ID).Scan(&count); err != nil || count != 2 {
		t.Fatalf("concurrent snapshots left rows=%d err=%v", count, err)
	}
}

func TestMySQLBuilderServiceFindsDuplicateChecksumBeyondFirstHundredVersions(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "service_version_old_duplicate")
	now := stored.CreatedAt.Add(time.Second)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		for number := uint64(1); number <= 121; number++ {
			document := stored.Document
			if number != 1 {
				document.DataSources = map[string]any{"marker": number}
			}
			payload, err := json.Marshal(document)
			if err != nil {
				return err
			}
			version := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: fmt.Sprintf("bver_old_%03d", number), DocumentID: stored.Document.ID, VersionNumber: number, SourceRevision: 0, SchemaVersion: document.SchemaVersion, ContentSHA256: snapshotDigest(payload), CreatedBy: "user_test", CreatedAt: now.Add(time.Duration(number) * time.Second)}, DocumentJSON: payload}
			if err := store.CreateVersion(t.Context(), version); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	service, err := builderapp.NewService(transactions, integrationClock{now.Add(time.Hour)}, &integrationIDGenerator{}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	result, err := service.CreateVersion(t.Context(), builderapp.NewActor("user_test", nil), stored.Document.ID, builderapp.CreateVersionRequest{BaseRevision: 0})
	if err != nil || result.ID != "bver_old_001" || result.VersionNumber != 1 {
		t.Fatalf("old duplicate result=%#v err=%v", result, err)
	}
	var count int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_versions WHERE document_id=?`, stored.Document.ID).Scan(&count); err != nil || count != 121 {
		t.Fatalf("old duplicate inserted another row: count=%d err=%v", count, err)
	}
}

func TestMySQLBuilderServiceRestoreRollsBackProtectionAndKeepsHistoryImmutable(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "service_restore_rollback")
	targetDocument := stored.Document
	targetDocument.AssetIDs = []string{"missing_restore_asset"}
	targetPayload, err := json.Marshal(targetDocument)
	if err != nil {
		t.Fatal(err)
	}
	target := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: "bver_restore_target", DocumentID: stored.Document.ID, VersionNumber: 1, SourceRevision: 0, SchemaVersion: targetDocument.SchemaVersion, ContentSHA256: snapshotDigest(targetPayload), CreatedBy: "user_test", CreatedAt: stored.CreatedAt.Add(time.Second)}, DocumentJSON: targetPayload}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreateVersion(t.Context(), target) }); err != nil {
		t.Fatal(err)
	}
	current, err := transactions.ReadStore().GetDocument(t.Context(), stored.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	current.Revision, current.Document.Revision = 1, 1
	current.PageRevisions[current.Document.Pages[0].ID] = 1
	current.Document.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0].Props["heading"] = "protect this current draft"
	current.UpdatedAt = stored.UpdatedAt.Add(2 * time.Second)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), current, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{current.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatal(err)
	}
	var beforeJSON []byte
	var beforeHash string
	if err := db.QueryRowContext(t.Context(), `SELECT document_json,content_sha256 FROM yk_builder_versions WHERE id=?`, target.ID).Scan(&beforeJSON, &beforeHash); err != nil {
		t.Fatal(err)
	}
	service, err := builderapp.NewService(transactions, integrationClock{current.UpdatedAt.Add(time.Second)}, &integrationIDGenerator{values: []string{"bver_restore_protection"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	_, restoreErr := service.RestoreVersion(t.Context(), builderapp.NewActor("user_test", nil), stored.Document.ID, target.ID, builderapp.RestoreVersionRequest{BaseRevision: 1})
	if !errors.Is(restoreErr, builderapp.ErrValidation) {
		t.Fatalf("restore missing asset error = %v", restoreErr)
	}
	after, err := transactions.ReadStore().GetDocument(t.Context(), stored.Document.ID)
	if err != nil || after.Revision != 1 || after.Document.Revision != 1 {
		t.Fatalf("failed restore changed draft: revision=%d builder=%d err=%v", after.Revision, after.Document.Revision, err)
	}
	var afterJSON []byte
	var afterHash string
	var count int
	if err := db.QueryRowContext(t.Context(), `SELECT document_json,content_sha256 FROM yk_builder_versions WHERE id=?`, target.ID).Scan(&afterJSON, &afterHash); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_versions WHERE document_id=?`, stored.Document.ID).Scan(&count); err != nil || count != 1 || !bytes.Equal(beforeJSON, afterJSON) || beforeHash != afterHash {
		t.Fatalf("failed restore changed history: count=%d bytesEqual=%v hash=%s/%s err=%v", count, bytes.Equal(beforeJSON, afterJSON), beforeHash, afterHash, err)
	}
}

func TestMySQLBuilderServiceRestoreKeepsRawHistoricalRowImmutable(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "service_restore_raw")
	targetDocument := stored.Document
	targetDocument.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0].Props["heading"] = "historical raw snapshot"
	targetPayload, err := json.Marshal(targetDocument)
	if err != nil {
		t.Fatal(err)
	}
	target := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: "bver_restore_raw_target", DocumentID: stored.Document.ID, VersionNumber: 1, SourceRevision: 0, SchemaVersion: targetDocument.SchemaVersion, ContentSHA256: snapshotDigest(targetPayload), CreatedBy: "user_test", CreatedAt: stored.CreatedAt.Add(time.Second)}, DocumentJSON: targetPayload}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CreateVersion(t.Context(), target) }); err != nil {
		t.Fatal(err)
	}
	current, err := transactions.ReadStore().GetDocument(t.Context(), stored.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	current.Revision, current.Document.Revision = 1, 1
	current.PageRevisions[current.Document.Pages[0].ID] = 1
	current.Document.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0].Props["heading"] = "current draft"
	current.UpdatedAt = stored.UpdatedAt.Add(2 * time.Second)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), current, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{current.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatal(err)
	}
	var beforeJSON []byte
	var beforeHash string
	if err := db.QueryRowContext(t.Context(), `SELECT document_json,content_sha256 FROM yk_builder_versions WHERE id=?`, target.ID).Scan(&beforeJSON, &beforeHash); err != nil {
		t.Fatal(err)
	}
	service, err := builderapp.NewService(transactions, integrationClock{current.UpdatedAt.Add(time.Second)}, &integrationIDGenerator{values: []string{"bver_restore_raw_protection"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	restored, err := service.RestoreVersion(t.Context(), builderapp.NewActor("user_test", nil), stored.Document.ID, target.ID, builderapp.RestoreVersionRequest{BaseRevision: 1})
	if err != nil || restored.Revision != 2 || restored.Document.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0].Props["heading"] != "historical raw snapshot" {
		t.Fatalf("raw restore result=%#v err=%v", restored, err)
	}
	var afterJSON []byte
	var afterHash string
	if err := db.QueryRowContext(t.Context(), `SELECT document_json,content_sha256 FROM yk_builder_versions WHERE id=?`, target.ID).Scan(&afterJSON, &afterHash); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(beforeJSON, afterJSON) || beforeHash != afterHash {
		t.Fatalf("successful restore mutated immutable history: bytesEqual=%v hash=%s/%s", bytes.Equal(beforeJSON, afterJSON), beforeHash, afterHash)
	}
	rawTransactions := NewMySQLTransactions(db, rejectingRegistryProvider{}, builderapp.DefaultLimits())
	raw, err := rawTransactions.ReadStore().GetVersion(t.Context(), stored.Document.ID, target.ID)
	if err != nil || !bytes.Equal(raw.DocumentJSON, targetPayload) || raw.ContentSHA256 != target.ContentSHA256 {
		t.Fatalf("historical raw read changed bytes or invoked migration: version=%#v err=%v", raw, err)
	}
}

func TestMySQLBuilderRepositoryTemplatesAppendAndProtectIdentity(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	now := time.Date(2026, 7, 15, 8, 0, 0, 123456000, time.UTC)
	makeSnapshot := func(revision int) []byte {
		document := builder.FixtureDocument()
		document.Revision = revision
		document.DataSources["largeInteger"] = json.Number("9007199254740993")
		document.Pages[0].Root.Responsive["preciseDecimal"] = builder.ResponsiveValue{Base: json.Number("0.123456789012345678901")}
		payload, err := json.Marshal(document)
		if err != nil {
			t.Fatal(err)
		}
		return payload
	}
	current1 := uint64(1)
	summary1 := builderapp.TemplateSummary{ID: "template_append", TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", Kind: builderapp.TemplateOfficial, Name: "Template", Slug: "stable", Status: builderapp.TemplateDraft, CurrentVersionNumber: &current1, CreatedAt: now, UpdatedAt: now}
	snapshot1 := makeSnapshot(0)
	version1 := builderapp.StoredTemplateVersion{Template: summary1, ID: "template_version_1", TemplateID: summary1.ID, TemplatePackageVersion: "1.0.0", VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: snapshot1, ContentSHA256: snapshotDigest(snapshot1), CreatedAt: now}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.CreateTemplateVersion(t.Context(), builderapp.StoredTemplate{TemplateSummary: summary1}, version1)
	}); err != nil {
		t.Fatal(err)
	}
	current2 := uint64(2)
	summary2 := summary1
	summary2.Name, summary2.Status, summary2.CurrentVersionNumber, summary2.UpdatedAt = "Template v2", builderapp.TemplatePublished, &current2, now.Add(time.Second)
	snapshot2 := makeSnapshot(1)
	version2 := builderapp.StoredTemplateVersion{Template: summary2, ID: "template_version_2", TemplateID: summary2.ID, TemplatePackageVersion: "1.0.0", VersionNumber: 2, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: snapshot2, ContentSHA256: snapshotDigest(snapshot2), CreatedAt: now.Add(time.Second)}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.CreateTemplateVersion(t.Context(), builderapp.StoredTemplate{TemplateSummary: summary2}, version2)
	}); err != nil {
		t.Fatal(err)
	}
	otherCurrent := uint64(1)
	otherSummary := summary1
	otherSummary.ID, otherSummary.Name, otherSummary.Slug, otherSummary.Status, otherSummary.CurrentVersionNumber = "template_other", "Other", "other", builderapp.TemplatePublished, &otherCurrent
	otherVersion := builderapp.StoredTemplateVersion{Template: otherSummary, ID: "template_other_version_1", TemplateID: otherSummary.ID, TemplatePackageVersion: "1.0.0", VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: snapshot1, ContentSHA256: snapshotDigest(snapshot1), CreatedAt: now}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.CreateTemplateVersion(t.Context(), builderapp.StoredTemplate{TemplateSummary: otherSummary}, otherVersion)
	}); err != nil {
		t.Fatal(err)
	}
	listed, err := transactions.ReadStore().ListTemplates(t.Context(), builderapp.TemplateFilter{Kind: builderapp.TemplateOfficial, Status: builderapp.TemplatePublished, TemplatePackageID: "personal-site", Page: builderapp.PageRequest{Limit: 1}})
	if err != nil || len(listed) != 1 || !reflect.DeepEqual(listed[0], summary2) {
		t.Fatalf("template list mismatch: %#v err=%v", listed, err)
	}
	templateCursor := base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf("%d:%s", summary2.UpdatedAt.UnixMicro(), summary2.ID)))
	nextTemplates, err := transactions.ReadStore().ListTemplates(t.Context(), builderapp.TemplateFilter{Kind: builderapp.TemplateOfficial, Status: builderapp.TemplatePublished, TemplatePackageID: "personal-site", Page: builderapp.PageRequest{Limit: 1, Cursor: templateCursor}})
	if err != nil || len(nextTemplates) != 1 || !reflect.DeepEqual(nextTemplates[0], otherSummary) {
		t.Fatalf("template cursor page mismatch: %#v err=%v", nextTemplates, err)
	}
	current, err := transactions.ReadStore().GetTemplateVersion(t.Context(), summary1.ID, nil)
	if err != nil || current.VersionNumber != 2 || !reflect.DeepEqual(current.Template, summary2) {
		t.Fatalf("current template mismatch: %#v err=%v", current, err)
	}
	explicit, err := transactions.ReadStore().GetTemplateVersion(t.Context(), summary1.ID, &current1)
	if err != nil || explicit.VersionNumber != 1 || !reflect.DeepEqual(explicit.Template, summary2) {
		t.Fatalf("explicit template mismatch: %#v err=%v", explicit, err)
	}
	rawTemplates := NewMySQLTransactions(db, rejectingRegistryProvider{}, builderapp.DefaultLimits())
	rawTemplate, err := rawTemplates.ReadStore().GetTemplateVersion(t.Context(), summary1.ID, &current1)
	if err != nil || !bytes.Equal(rawTemplate.DocumentJSON, snapshot1) || rawTemplate.ContentSHA256 != version1.ContentSHA256 {
		t.Fatalf("raw template read invoked migration or changed bytes: version=%#v err=%v", rawTemplate, err)
	}
	var preciseTemplateDocument builder.Document
	if err := json.Unmarshal(explicit.DocumentJSON, &preciseTemplateDocument); err != nil {
		t.Fatal(err)
	}
	if preciseTemplateDocument.DataSources["largeInteger"] != json.Number("9007199254740993") || preciseTemplateDocument.Pages[0].Root.Responsive["preciseDecimal"].Base != json.Number("0.123456789012345678901") {
		t.Fatalf("template snapshot numbers lost precision: data=%#v props=%#v", preciseTemplateDocument.DataSources, preciseTemplateDocument.Pages[0].Root.Props)
	}
	explicit.DocumentJSON[0] = 'x'
	again, err := transactions.ReadStore().GetTemplateVersion(t.Context(), summary1.ID, &current1)
	if err != nil || reflect.DeepEqual(explicit.DocumentJSON, again.DocumentJSON) {
		t.Fatalf("template bytes are not independently owned: %v", err)
	}
	current3 := uint64(3)
	mutated := summary2
	mutated.Kind, mutated.OwnerID, mutated.TemplatePackageID, mutated.Slug, mutated.CurrentVersionNumber = builderapp.TemplatePersonal, "user_test", "other-package", "changed", &current3
	snapshot3 := makeSnapshot(2)
	// Snapshot package mirrors the requested package so the immutable identity check,
	// not an earlier mirror check, is responsible for rejecting this mutation.
	var document3 builder.Document
	if err := json.Unmarshal(snapshot3, &document3); err != nil {
		t.Fatal(err)
	}
	document3.TemplatePackageID = mutated.TemplatePackageID
	snapshot3, _ = json.Marshal(document3)
	version3 := builderapp.StoredTemplateVersion{Template: mutated, ID: "template_version_3", TemplateID: mutated.ID, TemplatePackageVersion: mutated.TemplatePackageVersion, VersionNumber: 3, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: snapshot3, ContentSHA256: snapshotDigest(snapshot3), CreatedAt: now.Add(2 * time.Second)}
	err = transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.CreateTemplateVersion(t.Context(), builderapp.StoredTemplate{TemplateSummary: mutated}, version3)
	})
	if !errors.Is(err, builderapp.ErrTemplateImmutable) {
		t.Fatalf("immutable template identity mutation accepted: %v", err)
	}
	after, err := transactions.ReadStore().GetTemplateVersion(t.Context(), summary1.ID, nil)
	if err != nil || !reflect.DeepEqual(after.Template, summary2) {
		t.Fatalf("template master changed after rejected mutation: %#v err=%v", after.Template, err)
	}
}

func TestMySQLBuilderServiceSavesAndClonesPersonalTemplateAtomically(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "task10_personal")
	now := time.Now().UTC().Truncate(time.Microsecond)
	saveService, err := builderapp.NewService(transactions, integrationClock{now}, &integrationIDGenerator{values: []string{"btpl_task10_personal", "btplv_task10_v1"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	saveRequest := builderapp.SavePersonalTemplateRequest{DocumentID: stored.Document.ID, BaseRevision: 0, Name: "Personal", Slug: "task10-personal", Description: "saved", ReleaseNotes: "v1"}
	first, err := saveService.SavePersonalTemplate(t.Context(), builderapp.NewActor("user_test", nil), saveRequest)
	if err != nil {
		t.Fatal(err)
	}
	saveRequest.TemplateID = first.TemplateID
	duplicate, err := saveService.SavePersonalTemplate(t.Context(), builderapp.NewActor("user_test", nil), saveRequest)
	if err != nil || duplicate.ID != first.ID {
		t.Fatalf("template checksum reuse=%#v err=%v", duplicate, err)
	}
	var versionCount int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_builder_template_versions WHERE template_id=?`, first.TemplateID).Scan(&versionCount); err != nil || versionCount != 1 {
		t.Fatalf("template versions=%d err=%v", versionCount, err)
	}

	cloneIDs := []string{"bcrec_task10_clone", "bcrec_task10_token", "project_task10_clone", "bdoc_task10_clone", "bpage_task10_clone", "bnode_task10_root", "bnode_task10_section", "bnode_task10_container", "bnode_task10_hero"}
	cloneService, err := builderapp.NewService(transactions, integrationClock{now.Add(time.Minute)}, &integrationIDGenerator{values: cloneIDs}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	version := uint64(1)
	cloneRequest := builderapp.CloneTemplateRequest{TemplateID: first.TemplateID, TemplateVersion: &version, ProjectName: "Clone", ProjectDescription: "exact", StackJSON: json.RawMessage(`{"runtime":"vue"}`), FeaturesJSON: json.RawMessage(`{"cms":true}`), VariablesJSON: json.RawMessage(`{"brand":"blue"}`), ProjectStatus: "draft"}
	cloneRequest.IdempotencyKey = "task10-clone"
	cloneRequest.RequestFingerprint, _ = builderapp.CloneTemplateRequestFingerprint(cloneRequest)
	clone, err := cloneService.CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), cloneRequest)
	if err != nil {
		t.Fatal(err)
	}
	persisted, err := transactions.ReadStore().GetDocument(t.Context(), clone.Document.Document.ID)
	if err != nil || persisted.SourceTemplateID != first.TemplateID || persisted.SourceTemplateVersionNumber == nil || *persisted.SourceTemplateVersionNumber != 1 || persisted.Revision != 0 || persisted.Document.Pages[0].ID == stored.Document.Pages[0].ID || persisted.Document.Pages[0].Root.ID == stored.Document.Pages[0].Root.ID {
		t.Fatalf("persisted clone=%#v err=%v", persisted, err)
	}

	page, err := cloneService.ListSiteProjects(t.Context(), builderapp.NewActor("user_test", nil), builderapp.PageRequest{Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	listed := false
	for _, site := range page.Projects {
		if site.DocumentID == clone.Document.Document.ID {
			listed = site.Name == cloneRequest.ProjectName && site.ProjectID == clone.Document.Document.ProjectID && site.PageCount == len(persisted.Document.Pages) && site.LatestVersion == 0
		}
	}
	if !listed {
		t.Fatalf("created project missing or incorrect: %#v", page)
	}
	other, err := cloneService.ListSiteProjects(t.Context(), builderapp.NewActor("other_owner", nil), builderapp.PageRequest{Limit: 1})
	if err != nil || len(other.Projects) != 0 {
		t.Fatalf("unexpected projects for another user: %#v, %v", other, err)
	}

	rollbackIDs := []string{"bcrec_task10_rollback", "bcrec_task10_rollback_token", "project_task10_rollback", clone.Document.Document.ID, "bpage_task10_rollback", "bnode_task10_rollback_root", "bnode_task10_rollback_section", "bnode_task10_rollback_container", "bnode_task10_rollback_hero"}
	rollbackService, err := builderapp.NewService(transactions, integrationClock{now.Add(2 * time.Minute)}, &integrationIDGenerator{values: rollbackIDs}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	cloneRequest.IdempotencyKey = "task10-rollback"
	cloneRequest.RequestFingerprint, _ = builderapp.CloneTemplateRequestFingerprint(cloneRequest)
	if _, err := rollbackService.CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), cloneRequest); err == nil {
		t.Fatal("clone collision unexpectedly succeeded")
	}
	var rollbackProjects int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_projects WHERE id='project_task10_rollback'`).Scan(&rollbackProjects); err != nil || rollbackProjects != 0 {
		t.Fatalf("failed clone left project=%d err=%v", rollbackProjects, err)
	}
}

func TestMySQLBuilderCloneRejectsLegacyRawWithoutMutatingTemplateSnapshot(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "task10_legacy_template")
	now := stored.UpdatedAt.Add(time.Minute)
	service, err := builderapp.NewService(transactions, integrationClock{now}, &integrationIDGenerator{values: []string{"btpl_task10_legacy", "btplv_task10_legacy_v1"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	version, err := service.SavePersonalTemplate(t.Context(), builderapp.NewActor("user_test", nil), builderapp.SavePersonalTemplateRequest{DocumentID: stored.Document.ID, BaseRevision: 0, Name: "Legacy", Slug: "task10-legacy"})
	if err != nil {
		t.Fatal(err)
	}
	var raw map[string]any
	decoder := json.NewDecoder(bytes.NewReader(version.DocumentJSON))
	decoder.UseNumber()
	if err := decoder.Decode(&raw); err != nil {
		t.Fatal(err)
	}
	raw["legacyUnknown"] = map[string]any{"kept": true}
	legacy, err := json.Marshal(raw)
	if err != nil {
		t.Fatal(err)
	}
	legacyHash := snapshotDigest(legacy)
	legacyEnvelope, err := encodeLosslessJSONWithinLimit(legacy, builderapp.DefaultLimits().MaxSnapshotJSONBytes)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_template_versions SET document_json=?,content_sha256=? WHERE id=?`, legacyEnvelope, legacyHash, version.ID); err != nil {
		t.Fatal(err)
	}

	requested := uint64(1)
	cloneRequest := builderapp.CloneTemplateRequest{TemplateID: version.TemplateID, TemplateVersion: &requested, ProjectName: "Rejected", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft", IdempotencyKey: "task10-legacy-rejected"}
	cloneRequest.RequestFingerprint, _ = builderapp.CloneTemplateRequestFingerprint(cloneRequest)
	_, err = service.CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), cloneRequest)
	if !errors.Is(err, builderapp.ErrValidation) || !strings.Contains(err.Error(), "migrate raw template version") {
		t.Fatalf("legacy template did not reach raw migration boundary: %v", err)
	}
	var afterEnvelope []byte
	var afterHash string
	if err := db.QueryRowContext(t.Context(), `SELECT document_json,content_sha256 FROM yk_builder_template_versions WHERE id=?`, version.ID).Scan(&afterEnvelope, &afterHash); err != nil || !bytes.Equal(afterEnvelope, legacyEnvelope) || afterHash != legacyHash {
		t.Fatalf("rejected clone mutated template snapshot: bytesEqual=%v hash=%s err=%v", bytes.Equal(afterEnvelope, legacyEnvelope), afterHash, err)
	}
	var projectCount int
	if err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_projects WHERE name='Rejected'`).Scan(&projectCount); err != nil || projectCount != 0 {
		t.Fatalf("rejected clone persisted project=%d err=%v", projectCount, err)
	}
}

func TestMySQLBuilderTemplateCloneConcurrentExactReplayCreatesOnce(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "task10_clone_concurrent")
	now := time.Now().UTC().Truncate(time.Microsecond)
	seed, err := builderapp.NewService(transactions, integrationClock{now}, &integrationIDGenerator{values: []string{"btpl_task10_clone_concurrent", "btplv_task10_clone_concurrent"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	version, err := seed.SavePersonalTemplate(t.Context(), builderapp.NewActor("user_test", nil), builderapp.SavePersonalTemplateRequest{DocumentID: stored.Document.ID, BaseRevision: 0, Name: "Concurrent Clone", Slug: "task10-clone-concurrent"})
	if err != nil {
		t.Fatal(err)
	}
	number := uint64(1)
	request := builderapp.CloneTemplateRequest{TemplateID: version.TemplateID, TemplateVersion: &number, ProjectName: "Concurrent Clone Result", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft", IdempotencyKey: "task10-concurrent-clone"}
	request.RequestFingerprint, _ = builderapp.CloneTemplateRequestFingerprint(request)
	makeService := func(suffix string) *builderapp.Service {
		ids := []string{"bcrec_" + suffix, "bcrec_token_" + suffix, "project_" + suffix, "bdoc_" + suffix, "bpage_" + suffix, "bnode_root_" + suffix, "bnode_section_" + suffix, "bnode_container_" + suffix, "bnode_hero_" + suffix}
		service, serviceErr := builderapp.NewService(transactions, integrationClock{now.Add(time.Minute)}, &integrationIDGenerator{values: ids}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
		if serviceErr != nil {
			t.Fatal(serviceErr)
		}
		return service
	}
	type outcome struct {
		result builderapp.CloneTemplateResult
		err    error
	}
	start := make(chan struct{})
	outcomes := make(chan outcome, 2)
	for _, service := range []*builderapp.Service{makeService("clone_owner_a"), makeService("clone_owner_b")} {
		go func(service *builderapp.Service) {
			<-start
			result, cloneErr := service.CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), request)
			outcomes <- outcome{result, cloneErr}
		}(service)
	}
	close(start)
	var winner builderapp.CloneTemplateResult
	for range 2 {
		current := <-outcomes
		if current.err == nil {
			winner = current.result
		} else if !errors.Is(current.err, builderapp.ErrRequestInProgress) {
			t.Fatalf("concurrent clone error=%v", current.err)
		}
	}
	if winner.Project.ID == "" {
		t.Fatal("concurrent clone produced no owner result")
	}
	replay, err := makeService("clone_replay").CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), request)
	if err != nil || replay.Project.ID != winner.Project.ID || replay.Document.Document.ID != winner.Document.Document.ID || !bytes.Equal(replay.Response.JSON, winner.Response.JSON) {
		t.Fatalf("replay=%#v winner=%#v err=%v", replay, winner, err)
	}
	changed := request
	changed.ProjectName = "Changed"
	changed.RequestFingerprint, _ = builderapp.CloneTemplateRequestFingerprint(changed)
	if _, err := makeService("clone_changed").CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), changed); !errors.Is(err, builderapp.ErrIdempotencyKeyReused) {
		t.Fatalf("changed payload error=%v", err)
	}
	var projects, documents, receipts int
	if err := db.QueryRowContext(t.Context(), `SELECT (SELECT COUNT(*) FROM yk_projects WHERE name='Concurrent Clone Result'),(SELECT COUNT(*) FROM yk_builder_documents WHERE source_template_id=?),(SELECT COUNT(*) FROM yk_builder_creation_receipts WHERE actor_id='user_test' AND operation_scope='template_clone' AND idempotency_key='task10-concurrent-clone' AND status='completed')`, version.TemplateID).Scan(&projects, &documents, &receipts); err != nil || projects != 1 || documents != 1 || receipts != 1 {
		t.Fatalf("counts projects=%d documents=%d receipts=%d err=%v", projects, documents, receipts, err)
	}
}

func TestMySQLCreationReceiptLeaseAndCompletionUseDatabaseClock(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	lease, retention := 2*time.Minute, 24*time.Hour
	base := builderapp.CreationReceiptReservation{
		ID: "bcrec_db_clock_a", ActorID: "user_test", OperationScope: "template_clone",
		IdempotencyKey: "task10-db-clock", RequestFingerprint: strings.Repeat("a", 64),
		ProcessingToken: strings.Repeat("b", 64), ProcessingLease: lease, Retention: retention,
		ProcessingExpiresAt: time.Now().UTC().Add(48 * time.Hour), ExpiresAt: time.Now().UTC().Add(72 * time.Hour),
	}
	var first builderapp.CreationReceiptReservationResult
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		var err error
		first, err = store.ReserveCreationReceipt(t.Context(), base)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	var dbNow time.Time
	if err := db.QueryRowContext(t.Context(), `SELECT UTC_TIMESTAMP(6)`).Scan(&dbNow); err != nil {
		t.Fatal(err)
	}
	dbNow = dbNow.UTC()
	if first.Disposition != builderapp.ReceiptReserved || first.Receipt.ProcessingExpiresAt.Before(dbNow.Add(lease-time.Second)) || first.Receipt.ProcessingExpiresAt.After(dbNow.Add(lease+time.Second)) || first.Receipt.ExpiresAt.Before(dbNow.Add(retention-time.Second)) || first.Receipt.ExpiresAt.After(dbNow.Add(retention+time.Second)) {
		t.Fatalf("initial DB-clock reservation=%#v dbNow=%s", first, dbNow)
	}

	ahead := base
	ahead.ID, ahead.ProcessingToken = "bcrec_db_clock_b", strings.Repeat("c", 64)
	ahead.ProcessingExpiresAt, ahead.ExpiresAt = dbNow.Add(7*24*time.Hour), dbNow.Add(8*24*time.Hour)
	var busy builderapp.CreationReceiptReservationResult
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		var err error
		busy, err = store.ReserveCreationReceipt(t.Context(), ahead)
		return err
	}); err != nil || busy.Disposition != builderapp.ReceiptBusy {
		t.Fatalf("ahead clock must not take active DB lease: disposition=%s err=%v", busy.Disposition, err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_creation_receipts SET processing_expires_at=TIMESTAMPADD(MICROSECOND,-1,UTC_TIMESTAMP(6)) WHERE id=?`, first.Receipt.ID); err != nil {
		t.Fatal(err)
	}

	behind := ahead
	behind.ID, behind.ProcessingToken = "bcrec_db_clock_c", strings.Repeat("d", 64)
	behind.ProcessingExpiresAt, behind.ExpiresAt = dbNow.Add(-7*24*time.Hour), dbNow.Add(-6*24*time.Hour)
	var taken builderapp.CreationReceiptReservationResult
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		var err error
		taken, err = store.ReserveCreationReceipt(t.Context(), behind)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(t.Context(), `SELECT UTC_TIMESTAMP(6)`).Scan(&dbNow); err != nil {
		t.Fatal(err)
	}
	dbNow = dbNow.UTC()
	if taken.Disposition != builderapp.ReceiptReserved || taken.Receipt.ProcessingToken != behind.ProcessingToken || taken.Receipt.ProcessingExpiresAt.Before(dbNow.Add(lease-time.Second)) || taken.Receipt.ProcessingExpiresAt.After(dbNow.Add(lease+time.Second)) {
		t.Fatalf("behind clock takeover=%#v dbNow=%s", taken, dbNow)
	}

	completed := taken.Receipt
	appCompleted := dbNow.Add(-7 * 24 * time.Hour)
	completed.Status, completed.ProjectID, completed.DocumentID = builderapp.ReceiptCompleted, "project_db_clock", "bdoc_db_clock"
	completed.ResponseJSON, completed.CompletedAt = json.RawMessage(`{"project":{},"document":{}}`), &appCompleted
	completed.ExpiresAt = appCompleted.Add(retention)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.CompleteCreationReceipt(t.Context(), completed)
	}); err != nil {
		t.Fatal(err)
	}
	var completedAt, expiresAt time.Time
	if err := db.QueryRowContext(t.Context(), `SELECT completed_at,expires_at,UTC_TIMESTAMP(6) FROM yk_builder_creation_receipts WHERE id=?`, first.Receipt.ID).Scan(&completedAt, &expiresAt, &dbNow); err != nil {
		t.Fatal(err)
	}
	completedAt, expiresAt, dbNow = completedAt.UTC(), expiresAt.UTC(), dbNow.UTC()
	if completedAt.Before(dbNow.Add(-time.Second)) || completedAt.After(dbNow.Add(time.Second)) || expiresAt.Before(completedAt.Add(retention-time.Microsecond)) || expiresAt.After(completedAt.Add(retention+time.Microsecond)) {
		t.Fatalf("completion did not use DB clock: completed=%s expires=%s dbNow=%s", completedAt, expiresAt, dbNow)
	}
	limited := builderapp.DefaultLimits()
	limited.MaxCreationResponseJSONBytes = 1
	limitedTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, limited)
	if err := limitedTransactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		_, err := store.LockCreationReceipt(t.Context(), base.ActorID, base.OperationScope, base.IdempotencyKey)
		return err
	}); !errors.Is(err, builderapp.ErrPersistenceUnavailable) {
		t.Fatalf("oversized stored creation replay did not fail closed: %v", err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_creation_receipts SET response_json=JSON_OBJECT('oversized',REPEAT('x',3000)) WHERE id=?`, first.Receipt.ID); err != nil {
		t.Fatal(err)
	}
	if err := limitedTransactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		_, err := store.LockCreationReceipt(t.Context(), base.ActorID, base.OperationScope, base.IdempotencyKey)
		return err
	}); !errors.Is(err, builderapp.ErrPersistenceUnavailable) {
		t.Fatalf("wire-cap oversized creation replay did not fail before body scan: %v", err)
	}
}

func TestMySQLCreationReceiptStableFailureReplayAndBudgetBoundaries(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	now := time.Now().UTC().Truncate(time.Microsecond)
	service, err := builderapp.NewService(transactions, integrationClock{now.Add(7 * 24 * time.Hour)}, &integrationIDGenerator{values: []string{"bcrec_failed_first", "bcrec_failed_token_first", "bcrec_failed_replay", "bcrec_failed_token_replay"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	number := uint64(1)
	request := builderapp.CloneTemplateRequest{TemplateID: "btpl_missing", TemplateVersion: &number, ProjectName: "Must Not Exist", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft", IdempotencyKey: "task10-stable-failure", RequestID: "req-mysql-original"}
	request.RequestFingerprint, _ = builderapp.CloneTemplateRequestFingerprint(request)
	first, firstErr := service.CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), request)
	if !errors.Is(firstErr, builderapp.ErrNotFound) || first.Response.Outcome != builderapp.ResponseRejected || first.Response.ErrorCode != "not_found" || first.Response.ETag != "" {
		t.Fatalf("first stable failure=%#v err=%v", first, firstErr)
	}
	request.RequestID = "req-mysql-retry"
	replay, replayErr := service.CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), request)
	if !errors.Is(replayErr, builderapp.ErrNotFound) || !replay.Replay || !bytes.Equal(replay.Response.JSON, first.Response.JSON) || replay.Response.ETag != "" || !bytes.Contains(replay.Response.JSON, []byte(`"requestId":"req-mysql-original"`)) {
		t.Fatalf("stable replay=%#v err=%v first=%s", replay, replayErr, first.Response.JSON)
	}
	var status, errorCode string
	var storedResponse []byte
	var projectCount, documentCount int
	var compactStored bytes.Buffer
	queryErr := db.QueryRowContext(t.Context(), `SELECT status,error_code,response_json,(SELECT COUNT(*) FROM yk_projects WHERE name='Must Not Exist'),(SELECT COUNT(*) FROM yk_builder_documents WHERE source_template_id='btpl_missing') FROM yk_builder_creation_receipts WHERE actor_id='user_test' AND operation_scope='template_clone' AND idempotency_key='task10-stable-failure'`).Scan(&status, &errorCode, &storedResponse, &projectCount, &documentCount)
	compactErr := json.Compact(&compactStored, storedResponse)
	if queryErr != nil || compactErr != nil || status != "failed" || errorCode != "not_found" || projectCount != 0 || documentCount != 0 || !bytes.Equal(compactStored.Bytes(), first.Response.JSON) {
		t.Fatalf("stored stable failure status=%s code=%s projects=%d documents=%d response=%s queryErr=%v compactErr=%v", status, errorCode, projectCount, documentCount, storedResponse, queryErr, compactErr)
	}
	minimum, err := builderapp.MinimumCreationResponseJSONBytes()
	if err != nil {
		t.Fatal(err)
	}
	minimumLimits := builderapp.DefaultLimits()
	minimumLimits.MaxCreationResponseJSONBytes = minimum
	minimumTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, minimumLimits)
	minimumService, err := builderapp.NewService(minimumTransactions, integrationClock{now.Add(-7 * 24 * time.Hour)}, &integrationIDGenerator{values: []string{"bcrec_failed_minimum_first", "bcrec_failed_minimum_token_first", "bcrec_failed_minimum_replay", "bcrec_failed_minimum_token_replay"}}, fixtureRegistryProvider{}, integrationAuditSink{}, minimumLimits)
	if err != nil {
		t.Fatal(err)
	}
	minimumRequest := request
	minimumRequest.IdempotencyKey = "task10-stable-failure-minimum"
	minimumRequest.RequestID = strings.Repeat("r", builderapp.MaxCloneRequestIDBytes)
	minimumRequest.RequestFingerprint, _ = builderapp.CloneTemplateRequestFingerprint(minimumRequest)
	minimumFirst, minimumFirstErr := minimumService.CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), minimumRequest)
	minimumReplay, minimumReplayErr := minimumService.CloneTemplate(t.Context(), builderapp.NewActor("user_test", nil), minimumRequest)
	if !errors.Is(minimumFirstErr, builderapp.ErrNotFound) || !errors.Is(minimumReplayErr, builderapp.ErrNotFound) || len(minimumFirst.Response.JSON) > minimum || !minimumReplay.Replay || !bytes.Equal(minimumReplay.Response.JSON, minimumFirst.Response.JSON) {
		t.Fatalf("minimum MySQL replay first=%#v firstErr=%v replay=%#v replayErr=%v", minimumFirst, minimumFirstErr, minimumReplay, minimumReplayErr)
	}
	reserveAndComplete := func(id, key, token string, payload json.RawMessage, limit int) error {
		t.Helper()
		limits := builderapp.DefaultLimits()
		limits.MaxCreationResponseJSONBytes = limit
		bounded := NewMySQLTransactions(db, fixtureRegistryProvider{}, limits)
		request := builderapp.CreationReceiptReservation{ID: id, ActorID: "user_test", OperationScope: "template_clone", IdempotencyKey: key, RequestFingerprint: strings.Repeat("e", 64), ProcessingToken: token, ProcessingLease: time.Minute, Retention: time.Hour}
		var receipt builderapp.CreationReceipt
		if err := bounded.WithinTransaction(t.Context(), func(store builderapp.Store) error {
			result, err := store.ReserveCreationReceipt(t.Context(), request)
			receipt = result.Receipt
			return err
		}); err != nil {
			return err
		}
		completedAt := now
		receipt.Status, receipt.ErrorCode, receipt.ResponseJSON, receipt.CompletedAt = builderapp.ReceiptFailed, "not_found", payload, &completedAt
		return bounded.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CompleteCreationReceipt(t.Context(), receipt) })
	}
	escapeHeavy := json.RawMessage(`{"x":"\\\"\\\\\\n","a":[1,2,3],"nested":{"k":true}}`)
	if err := reserveAndComplete("bcrec_budget_equal", "budget-equal", strings.Repeat("f", 64), escapeHeavy, len(escapeHeavy)); err != nil {
		t.Fatalf("equal response budget rejected: %v", err)
	}
	equalLimits := builderapp.DefaultLimits()
	equalLimits.MaxCreationResponseJSONBytes = len(escapeHeavy)
	if err := NewMySQLTransactions(db, fixtureRegistryProvider{}, equalLimits).WithinTransaction(t.Context(), func(store builderapp.Store) error {
		_, err := store.LockCreationReceipt(t.Context(), "user_test", "template_clone", "budget-equal")
		return err
	}); err != nil {
		t.Fatalf("escape-heavy equal-budget replay rejected: %v", err)
	}
	if err := reserveAndComplete("bcrec_budget_above", "budget-above", strings.Repeat("1", 64), json.RawMessage(`{}`), len(`{}`)-1); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("above response budget error=%v", err)
	}
	var aboveStatus string
	if err := db.QueryRowContext(t.Context(), `SELECT status FROM yk_builder_creation_receipts WHERE id='bcrec_budget_above'`).Scan(&aboveStatus); err != nil || aboveStatus != "processing" {
		t.Fatalf("above-budget completion mutated receipt status=%s err=%v", aboveStatus, err)
	}
}

func TestMySQLReceiptCleanupEligibilityOrderAndRollback(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "task10_cleanup")
	now := time.Now().UTC().Truncate(time.Microsecond)

	reserveCreation := func(id, key, token string) builderapp.CreationReceipt {
		t.Helper()
		request := builderapp.CreationReceiptReservation{ID: id, ActorID: "user_test", OperationScope: "template_clone", IdempotencyKey: key, RequestFingerprint: strings.Repeat("a", 64), ProcessingToken: token, ProcessingLease: 2 * time.Minute, Retention: 24 * time.Hour, ProcessingExpiresAt: now.Add(2 * time.Minute), ExpiresAt: now.Add(24 * time.Hour)}
		var receipt builderapp.CreationReceipt
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
			result, err := store.ReserveCreationReceipt(t.Context(), request)
			receipt = result.Receipt
			return err
		}); err != nil {
			t.Fatal(err)
		}
		return receipt
	}
	completeCreation := func(receipt builderapp.CreationReceipt) {
		t.Helper()
		completedAt := now
		receipt.Status, receipt.ProjectID, receipt.DocumentID = builderapp.ReceiptCompleted, "project_cleanup", "bdoc_cleanup"
		receipt.ResponseJSON, receipt.CompletedAt = json.RawMessage(`{"project":{},"document":{}}`), &completedAt
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CompleteCreationReceipt(t.Context(), receipt) }); err != nil {
			t.Fatal(err)
		}
	}
	reserveCommand := func(id, key, token string) builderapp.CommandReceipt {
		t.Helper()
		request := builderapp.ReceiptReservation{ID: id, DocumentID: stored.Document.ID, IdempotencyKey: key, RequestFingerprint: strings.Repeat("b", 64), ProcessingToken: token, ProcessingExpiresAt: now.Add(2 * time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(24 * time.Hour), CreatedAt: now}
		var receipt builderapp.CommandReceipt
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
			result, err := store.ReserveReceipt(t.Context(), request)
			receipt = result.Receipt
			return err
		}); err != nil {
			t.Fatal(err)
		}
		return receipt
	}
	completeCommand := func(receipt builderapp.CommandReceipt) {
		t.Helper()
		completedAt, revision := now, uint64(0)
		receipt.Status, receipt.ResponseOutcome, receipt.ResponseJSON = builderapp.ReceiptCompleted, builderapp.ResponseSucceeded, json.RawMessage(`{"ok":true}`)
		receipt.CompletedAt, receipt.ResultRevision = &completedAt, &revision
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CompleteReceipt(t.Context(), receipt) }); err != nil {
			t.Fatal(err)
		}
	}

	creationTerminal := reserveCreation("bcrec_cleanup_terminal", "cleanup-creation-terminal", strings.Repeat("c", 64))
	completeCreation(creationTerminal)
	reserveCreation("bcrec_cleanup_both", "cleanup-creation-both", strings.Repeat("d", 64))
	reserveCreation("bcrec_cleanup_active", "cleanup-creation-active", strings.Repeat("e", 64))
	commandTerminal := reserveCommand("brec_cleanup_terminal", "cleanup-command-terminal", strings.Repeat("f", 64))
	completeCommand(commandTerminal)
	reserveCommand("brec_cleanup_both", "cleanup-command-both", strings.Repeat("1", 64))
	reserveCommand("brec_cleanup_active", "cleanup-command-active", strings.Repeat("2", 64))
	for _, statement := range []string{
		`UPDATE yk_builder_creation_receipts SET expires_at=TIMESTAMPADD(SECOND,-2,UTC_TIMESTAMP(6)) WHERE id='bcrec_cleanup_terminal'`,
		`UPDATE yk_builder_creation_receipts SET expires_at=TIMESTAMPADD(SECOND,-2,UTC_TIMESTAMP(6)),processing_expires_at=TIMESTAMPADD(SECOND,-1,UTC_TIMESTAMP(6)) WHERE id='bcrec_cleanup_both'`,
		`UPDATE yk_builder_creation_receipts SET expires_at=TIMESTAMPADD(SECOND,-2,UTC_TIMESTAMP(6)),processing_expires_at=TIMESTAMPADD(MINUTE,2,UTC_TIMESTAMP(6)) WHERE id='bcrec_cleanup_active'`,
		`UPDATE yk_builder_command_receipts SET expires_at=TIMESTAMPADD(SECOND,-2,UTC_TIMESTAMP(6)) WHERE id='brec_cleanup_terminal'`,
		`UPDATE yk_builder_command_receipts SET expires_at=TIMESTAMPADD(SECOND,-2,UTC_TIMESTAMP(6)),processing_expires_at=TIMESTAMPADD(SECOND,-1,UTC_TIMESTAMP(6)) WHERE id='brec_cleanup_both'`,
		`UPDATE yk_builder_command_receipts SET expires_at=TIMESTAMPADD(SECOND,-2,UTC_TIMESTAMP(6)),processing_expires_at=TIMESTAMPADD(MINUTE,2,UTC_TIMESTAMP(6)) WHERE id='brec_cleanup_active'`,
	} {
		if _, err := db.ExecContext(t.Context(), statement); err != nil {
			t.Fatal(err)
		}
	}
	var deleted int
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		var err error
		deleted, err = store.DeleteExpiredReceipts(t.Context(), 10)
		return err
	}); err != nil || deleted != 4 {
		t.Fatalf("cleanup deleted=%d err=%v", deleted, err)
	}
	var activeCreation, activeCommand int
	if err := db.QueryRowContext(t.Context(), `SELECT (SELECT COUNT(*) FROM yk_builder_creation_receipts WHERE id='bcrec_cleanup_active'),(SELECT COUNT(*) FROM yk_builder_command_receipts WHERE id='brec_cleanup_active')`).Scan(&activeCreation, &activeCommand); err != nil || activeCreation != 1 || activeCommand != 1 {
		t.Fatalf("active receipts creation=%d command=%d err=%v", activeCreation, activeCommand, err)
	}

	rollbackCreation := reserveCreation("bcrec_cleanup_rollback", "cleanup-creation-rollback", strings.Repeat("3", 64))
	completeCreation(rollbackCreation)
	rollbackCommand := reserveCommand("brec_cleanup_rollback", "cleanup-command-rollback", strings.Repeat("4", 64))
	completeCommand(rollbackCommand)
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_creation_receipts SET expires_at=TIMESTAMPADD(SECOND,-1,UTC_TIMESTAMP(6)) WHERE id='bcrec_cleanup_rollback'`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_command_receipts SET expires_at=TIMESTAMPADD(SECOND,-1,UTC_TIMESTAMP(6)) WHERE id='brec_cleanup_rollback'`); err != nil {
		t.Fatal(err)
	}
	const trigger = "task10_cleanup_command_delete_failure"
	if _, err := db.ExecContext(t.Context(), `CREATE TRIGGER `+trigger+` BEFORE DELETE ON yk_builder_command_receipts FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='task10 forced cleanup failure'`); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = db.ExecContext(context.Background(), `DROP TRIGGER IF EXISTS `+trigger) }()
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		_, err := store.DeleteExpiredReceipts(t.Context(), 10)
		return err
	}); !errors.Is(err, builderapp.ErrPersistenceUnavailable) {
		t.Fatalf("forced cleanup failure=%v", err)
	}
	var rollbackCreations, rollbackCommands int
	if err := db.QueryRowContext(t.Context(), `SELECT (SELECT COUNT(*) FROM yk_builder_creation_receipts WHERE id='bcrec_cleanup_rollback'),(SELECT COUNT(*) FROM yk_builder_command_receipts WHERE id='brec_cleanup_rollback')`).Scan(&rollbackCreations, &rollbackCommands); err != nil || rollbackCreations != 1 || rollbackCommands != 1 {
		t.Fatalf("cleanup failure did not rollback creation delete: creation=%d command=%d err=%v", rollbackCreations, rollbackCommands, err)
	}
}

func TestMySQLBuilderServiceConcurrentPersonalTemplateSaveAllocatesOnce(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	db := builderIntegrationDB(t)
	db.SetMaxOpenConns(2)
	firstTransactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, firstTransactions, "task10_concurrent")
	now := stored.UpdatedAt.Add(time.Minute)
	seedService, err := builderapp.NewService(firstTransactions, integrationClock{now}, &integrationIDGenerator{values: []string{"btpl_task10_concurrent", "btplv_task10_concurrent_v1"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	seed, err := seedService.SavePersonalTemplate(ctx, builderapp.NewActor("user_test", nil), builderapp.SavePersonalTemplateRequest{DocumentID: stored.Document.ID, BaseRevision: 0, Name: "Concurrent", Slug: "task10-concurrent"})
	if err != nil {
		t.Fatal(err)
	}
	current, err := firstTransactions.ReadStore().GetDocument(ctx, stored.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	current.Revision, current.Document.Revision = 1, 1
	current.PageRevisions[current.Document.Pages[0].ID] = 1
	current.Document.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0].Props["heading"] = "concurrent"
	current.UpdatedAt = now.Add(time.Second)
	if err := firstTransactions.WithinTransaction(ctx, func(store builderapp.Store) error {
		return store.SaveDocument(ctx, current, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{current.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatal(err)
	}
	secondDB, err := sql.Open("mysql", strings.TrimSpace(os.Getenv("BUILDER_MYSQL_TEST_DSN")))
	if err != nil {
		t.Fatal(err)
	}
	secondDB.SetMaxOpenConns(2)
	t.Cleanup(func() { _ = secondDB.Close() })
	if err := secondDB.PingContext(ctx); err != nil {
		t.Fatal(err)
	}
	secondTransactions := NewMySQLTransactions(secondDB, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	ready, release := make(chan struct{}, 2), make(chan struct{})
	firstBarrier := transactionEntryBarrier{inner: firstTransactions, ready: ready, release: release}
	secondBarrier := transactionEntryBarrier{inner: secondTransactions, ready: ready, release: release}
	firstService, _ := builderapp.NewService(firstBarrier, integrationClock{now.Add(2 * time.Second)}, &integrationIDGenerator{values: []string{"btplv_task10_concurrent_a"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	secondService, _ := builderapp.NewService(secondBarrier, integrationClock{now.Add(2 * time.Second)}, &integrationIDGenerator{values: []string{"btplv_task10_concurrent_b"}}, fixtureRegistryProvider{}, integrationAuditSink{}, builderapp.DefaultLimits())
	type outcome struct {
		version builderapp.StoredTemplateVersion
		err     error
	}
	results := make(chan outcome, 2)
	request := builderapp.SavePersonalTemplateRequest{DocumentID: stored.Document.ID, TemplateID: seed.TemplateID, BaseRevision: 1, Name: "Concurrent", Slug: "task10-concurrent"}
	for _, service := range []*builderapp.Service{firstService, secondService} {
		service := service
		go func() {
			version, err := service.SavePersonalTemplate(ctx, builderapp.NewActor("user_test", nil), request)
			results <- outcome{version, err}
		}()
	}
	for reached := 0; reached < 2; reached++ {
		select {
		case <-ready:
		case <-ctx.Done():
			t.Fatalf("template saves did not reach transaction boundary: %v", ctx.Err())
		}
	}
	close(release)
	var outcomes [2]outcome
	for index := range outcomes {
		select {
		case outcomes[index] = <-results:
		case <-ctx.Done():
			t.Fatalf("template save did not finish: %v", ctx.Err())
		}
	}
	if outcomes[0].err != nil || outcomes[1].err != nil || outcomes[0].version.ID != outcomes[1].version.ID || outcomes[0].version.VersionNumber != 2 || outcomes[1].version.VersionNumber != 2 {
		t.Fatalf("concurrent template saves=%#v", outcomes)
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM yk_builder_template_versions WHERE template_id=?`, seed.TemplateID).Scan(&count); err != nil || count != 2 {
		t.Fatalf("concurrent template version count=%d err=%v", count, err)
	}
}

func TestMySQLBuilderRepositorySaveModesAndConflicts(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	original := createIntegrationDocument(t, transactions, "save_modes")
	changed := original
	changed.Revision, changed.Document.Revision = 1, 1
	changed.Document.Pages[0].Title = "Changed page"
	changed.Document.GlobalSettings.SEODefaults.Description = "must not persist"
	changed.PageRevisions[changed.Document.Pages[0].ID] = 1
	changed.UpdatedAt = changed.UpdatedAt.Add(time.Second)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), changed, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{changed.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatal(err)
	}
	got, err := transactions.ReadStore().GetDocument(t.Context(), original.Document.ID)
	if err != nil || got.Revision != 1 || got.PageRevisions[got.Document.Pages[0].ID] != 1 || got.Document.Pages[0].Title != "Changed page" || got.Document.GlobalSettings.SEODefaults.Description != original.Document.GlobalSettings.SEODefaults.Description {
		t.Fatalf("changed-page save mismatch: %#v err=%v", got, err)
	}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), changed, builderapp.SaveSet{Pages: builderapp.PageWriteNone, AssetReferences: []builderapp.AssetReference{}})
	}); !errors.Is(err, builderapp.ErrDocumentConflict) {
		t.Fatalf("expected document conflict, got %v", err)
	}
	stalePage := got
	stalePage.Revision, stalePage.Document.Revision = 2, 2
	stalePage.UpdatedAt = stalePage.UpdatedAt.Add(time.Second)
	stalePage.PageRevisions[stalePage.Document.Pages[0].ID] = 1
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), stalePage, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{stalePage.Document.Pages[0].ID}, AssetReferences: []builderapp.AssetReference{}})
	}); !errors.Is(err, builderapp.ErrPageConflict) {
		t.Fatalf("expected page conflict, got %v", err)
	}
	afterConflict, _ := transactions.ReadStore().GetDocument(t.Context(), original.Document.ID)
	if afterConflict.Revision != 1 {
		t.Fatalf("page conflict did not roll back global revision: %d", afterConflict.Revision)
	}
	global := afterConflict
	global.Revision, global.Document.Revision = 2, 2
	global.Document.GlobalSettings.SEODefaults.Description = "persisted global"
	global.UpdatedAt = global.UpdatedAt.Add(time.Second)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), global, builderapp.SaveSet{Global: true, Pages: builderapp.PageWriteNone, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatal(err)
	}
	replacement := global
	replacement.Revision, replacement.Document.Revision = 3, 3
	replacement.Document.Pages[0].ID = "replacement_page"
	replacement.PageRevisions = map[string]uint64{"replacement_page": 0}
	replacement.UpdatedAt = replacement.UpdatedAt.Add(time.Second)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), replacement, builderapp.SaveSet{Pages: builderapp.PageWriteReplaceAll, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatal(err)
	}
	replaced, _ := transactions.ReadStore().GetDocument(t.Context(), original.Document.ID)
	if replaced.Revision != 3 || len(replaced.Document.Pages) != 1 || replaced.Document.Pages[0].ID != "replacement_page" || replaced.Document.GlobalSettings.SEODefaults.Description != "persisted global" {
		t.Fatalf("replace-all mismatch: %#v", replaced)
	}
	rollback := replaced
	rollback.Revision, rollback.Document.Revision = 4, 4
	rollback.Document.Pages[0].ID = "rollback_page"
	rollback.PageRevisions = map[string]uint64{"rollback_page": 0}
	rollback.UpdatedAt = rollback.UpdatedAt.Add(time.Second)
	err = transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), rollback, builderapp.SaveSet{Pages: builderapp.PageWriteReplaceAll, AssetReferences: []builderapp.AssetReference{{AssetID: "missing"}}})
	})
	if err == nil {
		t.Fatal("expected replace-all rollback failure")
	}
	afterRollback, _ := transactions.ReadStore().GetDocument(t.Context(), original.Document.ID)
	if afterRollback.Revision != 3 || afterRollback.Document.Pages[0].ID != "replacement_page" {
		t.Fatalf("replace-all failure partially committed: %#v", afterRollback)
	}
}

func TestMySQLBuilderRepositoryChangedPagesInsertNewRevisionZeroPage(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	original := createIntegrationDocument(t, transactions, "changed_insert")
	changed := original
	changed.Revision, changed.Document.Revision = 1, 1
	newPage := cloneIntegrationPage(t, changed.Document.Pages[0], "_new")
	changed.Document.Pages = append(changed.Document.Pages, newPage)
	changed.PageRevisions[newPage.ID] = 0
	changed.UpdatedAt = changed.UpdatedAt.Add(time.Second)

	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		return store.SaveDocument(t.Context(), changed, builderapp.SaveSet{Pages: builderapp.PageWriteChanged, ChangedPageIDs: []string{newPage.ID}, AssetReferences: []builderapp.AssetReference{}})
	}); err != nil {
		t.Fatal(err)
	}
	got, err := transactions.ReadStore().GetDocument(t.Context(), original.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Revision != 1 || len(got.Document.Pages) != 2 || got.PageRevisions[original.Document.Pages[0].ID] != 0 || got.PageRevisions[newPage.ID] != 0 {
		t.Fatalf("changed-page insert mismatch: revision=%d pages=%d revisions=%v", got.Revision, len(got.Document.Pages), got.PageRevisions)
	}
}

func TestMySQLBuilderRepositoryReceiptLeaseTakeoverTokenLossAndExpiryDelete(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "receipt_lease")
	now := time.Date(2026, 7, 15, 9, 0, 0, 0, time.UTC)
	request := builderapp.ReceiptReservation{ID: "receipt_lease", DocumentID: stored.Document.ID, IdempotencyKey: "lease", RequestFingerprint: strings.Repeat("6", 64), ProcessingToken: strings.Repeat("7", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
	var old builderapp.CommandReceipt
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		result, err := store.ReserveReceipt(t.Context(), request)
		old = result.Receipt
		return err
	}); err != nil {
		t.Fatal(err)
	}
	takeover := request
	takeover.ProcessingToken = strings.Repeat("8", 64)
	takeover.CreatedAt = now.Add(2 * time.Minute)
	takeover.ProcessingExpiresAt = now.Add(3 * time.Minute)
	takeover.ExpiresAt = now.Add(4 * time.Minute)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		result, err := store.ReserveReceipt(t.Context(), takeover)
		if err == nil && result.Disposition != builderapp.ReceiptReserved {
			return fmt.Errorf("unexpected takeover %s", result.Disposition)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		result, err := store.ReserveReceipt(t.Context(), takeover)
		if err == nil && result.Disposition != builderapp.ReceiptBusy {
			return fmt.Errorf("unexpected active disposition %s", result.Disposition)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	completedAt := takeover.CreatedAt.Add(time.Second)
	resultRevision := uint64(1)
	old.Status, old.ResponseOutcome, old.ResponseJSON, old.CompletedAt, old.ResultRevision = builderapp.ReceiptCompleted, builderapp.ResponseSucceeded, json.RawMessage(`{"old":true}`), &completedAt, &resultRevision
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CompleteReceipt(t.Context(), old) }); !errors.Is(err, builderapp.ErrProcessingTokenLost) {
		t.Fatalf("old token completion was not rejected: %v", err)
	}
	var current builderapp.CommandReceipt
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		var err error
		current, err = store.LockReceipt(t.Context(), request.DocumentID, request.IdempotencyKey)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	current.Status, current.ResponseOutcome, current.ResponseJSON, current.CompletedAt, current.ResultRevision = builderapp.ReceiptCompleted, builderapp.ResponseSucceeded, json.RawMessage(`{"new":true}`), &completedAt, &resultRevision
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { return store.CompleteReceipt(t.Context(), current) }); err != nil {
		t.Fatal(err)
	}
	var deleted int
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		var err error
		deleted, err = store.DeleteExpiredReceipts(t.Context(), 10)
		return err
	}); err != nil || deleted != 1 {
		t.Fatalf("expired receipt delete mismatch: deleted=%d err=%v", deleted, err)
	}
}

func TestMySQLBuilderRepositoryFailedReceiptRoundTripsStableErrorCode(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "receipt_failed")
	now := time.Date(2026, 7, 15, 10, 0, 0, 0, time.UTC)
	basePageRevision := uint64(0)
	for index, request := range []builderapp.ReceiptReservation{
		{ID: "receipt_failed_page", DocumentID: stored.Document.ID, IdempotencyKey: "failed-page", RequestFingerprint: strings.Repeat("9", 64), PageID: stored.Document.Pages[0].ID, ProcessingToken: strings.Repeat("a", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now},
		{ID: "receipt_failed_global", DocumentID: stored.Document.ID, IdempotencyKey: "failed-global", RequestFingerprint: strings.Repeat("8", 64), BasePageRevision: &basePageRevision, ProcessingToken: strings.Repeat("b", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now},
	} {
		completedAt := now.Add(time.Duration(index+1) * time.Second)
		wantBody := json.RawMessage(`{"error":"invalid command"}`)
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error { _, err := store.ReserveReceipt(t.Context(), request); return err }); err != nil {
			t.Fatal(err)
		}
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
			receipt, err := store.LockReceipt(t.Context(), request.DocumentID, request.IdempotencyKey)
			if err != nil {
				return err
			}
			receipt.Status, receipt.ResponseOutcome, receipt.ResponseErrorCode = builderapp.ReceiptFailed, builderapp.ResponseRejected, "command_scope_invalid"
			receipt.ResponseJSON, receipt.CompletedAt = wantBody, &completedAt
			return store.CompleteReceipt(t.Context(), receipt)
		}); err != nil {
			t.Fatal(err)
		}
		if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
			result, err := store.ReserveReceipt(t.Context(), request)
			if err != nil {
				return err
			}
			if result.Disposition != builderapp.ReceiptReplay || result.Receipt.PageID != request.PageID || !reflect.DeepEqual(result.Receipt.BasePageRevision, request.BasePageRevision) || result.Receipt.ResponseErrorCode != "command_scope_invalid" || !reflect.DeepEqual(result.Receipt.ResponseJSON, wantBody) {
				return fmt.Errorf("failed receipt replay mismatch: %#v", result)
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
}
