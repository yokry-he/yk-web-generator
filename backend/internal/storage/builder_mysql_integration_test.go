package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

type fixtureRegistryProvider struct{}

func (fixtureRegistryProvider) RegistryFor(packageID string) (*builder.Registry, error) {
	if packageID != "personal-site" {
		return nil, builderapp.ErrTemplatePackageUnsupported
	}
	return builder.FixtureRegistry(), nil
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
	if err := runner.Up(t.Context(), "002"); err != nil {
		t.Fatalf("apply builder migrations: %v", err)
	}
	for _, statement := range []string{
		`DELETE FROM yk_builder_asset_references`, `DELETE FROM yk_builder_command_receipts`,
		`DELETE FROM yk_builder_template_versions`, `DELETE FROM yk_builder_templates`,
		`DELETE FROM yk_builder_versions`, `DELETE FROM yk_builder_pages`,
		`DELETE FROM yk_builder_documents`, `DELETE FROM yk_media_assets`, `DELETE FROM yk_projects`,
	} {
		if _, err := db.ExecContext(t.Context(), statement); err != nil {
			t.Fatalf("clean dedicated builder database: %v", err)
		}
	}
	return db
}

func TestMySQLTransactionsImplementsBuilderPort(t *testing.T) {
	var db *sql.DB
	var transactions builderapp.Transactions = NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	if transactions == nil {
		t.Fatal("expected mysql transactions")
	}
}

func TestMySQLBuilderRepositoryRoundTripsCanonicalDocument(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	now := time.Date(2026, 7, 15, 2, 3, 4, 123456000, time.UTC)
	document := builder.FixtureDocument()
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
	template := builderapp.StoredTemplate{TemplateSummary: builderapp.TemplateSummary{ID: "tpl_unique", TemplatePackageID: "personal-site", OwnerID: "user_test", Kind: builderapp.TemplatePersonal, Name: "Unique", Slug: "unique", Status: builderapp.TemplateDraft, CurrentVersionNumber: &current, CreatedAt: now, UpdatedAt: now}}
	version := builderapp.StoredTemplateVersion{Template: template.TemplateSummary, ID: "tplver_unique", TemplateID: template.ID, VersionNumber: 1, SchemaVersion: 1, DocumentJSON: snapshot, ContentSHA256: strings.Repeat("d", 64), CreatedAt: now}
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
	if _, err := db.ExecContext(t.Context(), `UPDATE yk_builder_pages SET page_json=JSON_SET(page_json,'$.unknownField',true) WHERE id=?`, pageID); err != nil {
		t.Fatal(err)
	}
	_, err := transactions.ReadStore().GetDocument(t.Context(), stored.Document.ID)
	if !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("expected strict JSON validation error, got %v", err)
	}
}

func TestMySQLBuilderRepositoryKeepsCompletedReceiptAfterPageDeletion(t *testing.T) {
	db := builderIntegrationDB(t)
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "receipt_history")
	now := time.Date(2026, 7, 15, 5, 0, 0, 0, time.UTC)
	request := builderapp.ReceiptReservation{ID: "receipt_history", DocumentID: stored.Document.ID, IdempotencyKey: "history", RequestFingerprint: strings.Repeat("e", 64), PageID: stored.Document.Pages[0].ID, ProcessingToken: strings.Repeat("f", 64), ProcessingExpiresAt: now.Add(time.Minute), RequestJSON: json.RawMessage(`{}`), ExpiresAt: now.Add(time.Hour), CreatedAt: now}
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		_, err := store.ReserveReceipt(t.Context(), request)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	completedAt := now.Add(time.Second)
	if err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
		receipt, err := store.LockReceipt(t.Context(), request.DocumentID, request.IdempotencyKey)
		if err != nil {
			return err
		}
		receipt.Status = builderapp.ReceiptCompleted
		receipt.ResponseOutcome = builderapp.ResponseSucceeded
		receipt.ResponseETag = "builder-history-r1"
		receipt.ResponseJSON = json.RawMessage(`{"ok":true}`)
		receipt.CompletedAt = &completedAt
		return store.CompleteReceipt(t.Context(), receipt)
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(t.Context(), `DELETE FROM yk_builder_pages WHERE id=?`, request.PageID); err != nil {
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
}
