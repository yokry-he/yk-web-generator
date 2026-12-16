package storage

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

type legacyPersonalSiteRegistryProvider struct{}

func (legacyPersonalSiteRegistryProvider) RegistryFor(packageID, packageVersion string) (*builder.Registry, error) {
	return fixtureRegistryProvider{}.RegistryFor(packageID, packageVersion)
}

func (legacyPersonalSiteRegistryProvider) MigrationRegistryFor(packageID string) (*builder.MigrationRegistry, error) {
	if packageID != "personal-site" {
		return nil, builderapp.ErrTemplatePackageUnsupported
	}
	return builder.PersonalSiteMigrationRegistry(), nil
}

func TestBuilderDocumentCodecRoundTripsCanonicalFixture(t *testing.T) {
	fixture := builder.FixtureDocument()
	fixture.DataSources["largeInteger"] = json.Number("900719925474099312345")
	fixture.Pages[0].Root.Responsive["preciseDecimal"] = builder.ResponsiveValue{Base: json.Number("0.123456789012345678901")}
	stored := builderapp.StoredDocument{
		Document:      fixture,
		Revision:      0,
		Status:        builderapp.DocumentDraft,
		PageRevisions: map[string]uint64{},
		CreatedAt:     time.Date(2026, 7, 15, 1, 2, 3, 4, time.UTC),
		UpdatedAt:     time.Date(2026, 7, 15, 1, 2, 3, 4, time.UTC),
	}
	for _, page := range fixture.Pages {
		stored.PageRevisions[page.ID] = 0
	}

	encoded, err := encodeStoredDocument(stored, builderapp.DefaultLimits(), fixtureRegistryProvider{})
	if err != nil {
		t.Fatal(err)
	}
	if encoded.document.dataSourcesJSON[0] != '"' || encoded.pages[0].pageJSON[0] != '"' {
		t.Fatal("dynamic builder JSON was not stored in a lossless envelope")
	}
	decoded, err := assembleStoredDocument(encoded.document, encoded.pages, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(decoded, stored) {
		t.Fatalf("round trip mismatch\n got: %#v\nwant: %#v", decoded, stored)
	}
	legacyData, err := decodeLosslessJSON(encoded.document.dataSourcesJSON)
	if err != nil {
		t.Fatal(err)
	}
	legacyPage, err := decodeLosslessJSON(encoded.pages[0].pageJSON)
	if err != nil {
		t.Fatal(err)
	}
	encoded.document.dataSourcesJSON = legacyData
	encoded.pages[0].pageJSON = legacyPage
	if _, err := assembleStoredDocument(encoded.document, encoded.pages, fixtureRegistryProvider{}, builderapp.DefaultLimits()); err != nil {
		t.Fatalf("historical unwrapped JSON row is unreadable: %v", err)
	}
	decoded.PageRevisions[fixture.Pages[0].ID] = 99
	decoded.Document.Pages[0].Root.Props["mutated"] = true
	if stored.PageRevisions[fixture.Pages[0].ID] != 0 || stored.Document.Pages[0].Root.Props["mutated"] != nil {
		t.Fatal("codec returned shared mutable state")
	}
}

func TestBuilderDocumentCodecMigratesPersistedPersonalSiteSchemaV1AfterPackageBackfill(t *testing.T) {
	fixture := builder.FixtureDocument()
	stored := builderapp.StoredDocument{
		Document:      fixture,
		Revision:      0,
		Status:        builderapp.DocumentDraft,
		PageRevisions: map[string]uint64{},
		CreatedAt:     time.Date(2026, 7, 15, 1, 2, 3, 4, time.UTC),
		UpdatedAt:     time.Date(2026, 7, 15, 1, 2, 3, 4, time.UTC),
	}
	for _, page := range fixture.Pages {
		stored.PageRevisions[page.ID] = 0
	}
	encoded, err := encodeStoredDocument(stored, builderapp.DefaultLimits(), fixtureRegistryProvider{})
	if err != nil {
		t.Fatal(err)
	}

	// Migration 004 backfills the indexed package version but deliberately
	// leaves historical Builder payloads at schema v1 for the package-owned
	// decode/migration chain to normalize on read.
	encoded.document.schemaVersion = 1
	decoded, err := assembleStoredDocument(encoded.document, encoded.pages, legacyPersonalSiteRegistryProvider{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatalf("read persisted personal-site schema v1 after 004 backfill: %v", err)
	}
	if decoded.Document.SchemaVersion != builder.CurrentSchemaVersion || decoded.Document.TemplatePackageVersion != "1.0.0" {
		t.Fatalf("migrated document schema=%d packageVersion=%q", decoded.Document.SchemaVersion, decoded.Document.TemplatePackageVersion)
	}

	for _, test := range []struct {
		name     string
		provider builderapp.RegistryProvider
		mutate   func(*builderDocumentRow)
	}{
		{name: "unknown package", provider: legacyPersonalSiteRegistryProvider{}, mutate: func(row *builderDocumentRow) { row.templatePackageID = "unknown-package" }},
		{name: "unknown package version", provider: legacyPersonalSiteRegistryProvider{}, mutate: func(row *builderDocumentRow) { row.templatePackageVersion = "9.9.9" }},
		{name: "missing migration provider", provider: fixtureRegistryProvider{}, mutate: func(*builderDocumentRow) {}},
	} {
		t.Run(test.name, func(t *testing.T) {
			row := encoded.document
			test.mutate(&row)
			if _, err := assembleStoredDocument(row, encoded.pages, test.provider, builderapp.DefaultLimits()); !errors.Is(err, builderapp.ErrTemplatePackageUnsupported) {
				t.Fatalf("historical package must fail closed: %v", err)
			}
		})
	}
}

func TestMySQLTransactionsRollbackCommitAndPanicPolicy(t *testing.T) {
	callbackFailure := errors.New("callback failed")
	t.Run("callback error rolls back", func(t *testing.T) {
		db, state := newSeedTestDatabase(t, seedDriverConfig{})
		transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
		err := transactions.WithinTransaction(t.Context(), func(store builderapp.Store) error {
			mysqlStore, ok := store.(*mySQLBuilderStore)
			if !ok || !mysqlStore.transactional {
				t.Fatalf("callback did not receive tx-bound store: %T", store)
			}
			return callbackFailure
		})
		if !errors.Is(err, callbackFailure) || strings.Join(state.snapshotEvents(), ",") != "begin,rollback" {
			t.Fatalf("callback rollback mismatch: events=%v err=%v", state.snapshotEvents(), err)
		}
	})
	t.Run("commit error is preserved", func(t *testing.T) {
		commitFailure := errors.New("commit failed")
		db, state := newSeedTestDatabase(t, seedDriverConfig{commitErr: commitFailure})
		transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
		err := transactions.WithinTransaction(t.Context(), func(builderapp.Store) error { return nil })
		if !errors.Is(err, commitFailure) || !strings.Contains(strings.Join(state.snapshotEvents(), ","), "commit") {
			t.Fatalf("commit failure mismatch: events=%v err=%v", state.snapshotEvents(), err)
		}
	})
	t.Run("panic rolls back and propagates", func(t *testing.T) {
		db, state := newSeedTestDatabase(t, seedDriverConfig{})
		transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
		func() {
			defer func() {
				if recovered := recover(); recovered != "boom" {
					t.Fatalf("unexpected panic: %v", recovered)
				}
			}()
			_ = transactions.WithinTransaction(t.Context(), func(builderapp.Store) error { panic("boom") })
		}()
		if got := strings.Join(state.snapshotEvents(), ","); got != "begin,rollback" {
			t.Fatalf("panic policy did not roll back: %s", got)
		}
	})
}

func TestBuilderDocumentCodecRejectsIndexedPageMismatch(t *testing.T) {
	fixture := builder.FixtureDocument()
	stored := builderapp.StoredDocument{Document: fixture, Revision: 0, Status: builderapp.DocumentDraft, PageRevisions: map[string]uint64{}, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}
	for _, page := range fixture.Pages {
		stored.PageRevisions[page.ID] = 0
	}
	encoded, err := encodeStoredDocument(stored, builderapp.DefaultLimits(), fixtureRegistryProvider{})
	if err != nil {
		t.Fatal(err)
	}
	encoded.pages[0].routePath = "/tampered"
	_, err = assembleStoredDocument(encoded.document, encoded.pages, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	if !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("expected validation error, got %v", err)
	}
}

func TestBuilderDocumentCodecRejectsOversizedPage(t *testing.T) {
	fixture := builder.FixtureDocument()
	fixture.Pages[0].Title = string(make([]byte, 4096))
	stored := builderapp.StoredDocument{Document: fixture, Revision: 0, Status: builderapp.DocumentDraft, PageRevisions: map[string]uint64{}, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}
	for _, page := range fixture.Pages {
		stored.PageRevisions[page.ID] = 0
	}
	limits := builderapp.DefaultLimits()
	limits.MaxPageJSONBytes = 100
	_, err := encodeStoredDocument(stored, limits, fixtureRegistryProvider{})
	if !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("expected limit error, got %v", err)
	}
}

func TestSnapshotLogicalLimitAllowsEscapeHeavyEnvelopeAtMaximum(t *testing.T) {
	document := builder.FixtureDocument()
	document.DataSources["escapeHeavy"] = strings.Repeat("<&\"", 256)
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	limits := builderapp.DefaultLimits()
	limits.MaxSnapshotJSONBytes = len(payload)
	store := &mySQLBuilderStore{registry: fixtureRegistryProvider{}, limits: limits}
	envelope, err := encodeLosslessJSONWithinLimit(payload, limits.MaxSnapshotJSONBytes)
	if err != nil {
		t.Fatal(err)
	}
	if len(envelope) <= len(payload) {
		t.Fatalf("escape-heavy snapshot did not exercise envelope expansion: inner=%d outer=%d", len(payload), len(envelope))
	}
	decoded, err := store.validateSnapshot(envelope)
	if err != nil {
		t.Fatalf("escape-heavy snapshot at logical maximum was rejected: %v", err)
	}
	if !reflect.DeepEqual(decoded, document) {
		t.Fatalf("escape-heavy snapshot changed after envelope read")
	}
}

func TestSnapshotLogicalLimitRejectsOversizedInnerAndOuter(t *testing.T) {
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	limits := builderapp.DefaultLimits()
	limits.MaxSnapshotJSONBytes = len(payload) - 1
	store := &mySQLBuilderStore{registry: fixtureRegistryProvider{}, limits: limits}
	if _, err := encodeLosslessJSONWithinLimit(payload, limits.MaxSnapshotJSONBytes); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("oversized logical snapshot write error = %v", err)
	}
	if _, err := store.validateSnapshot(payload); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("oversized logical snapshot error = %v", err)
	}

	limits.MaxSnapshotJSONBytes = len(payload)
	store.limits = limits
	envelope, err := encodeLosslessJSON(payload)
	if err != nil {
		t.Fatal(err)
	}
	maliciousOuter := append([]byte(strings.Repeat(" ", len(payload)*7)), envelope...)
	if _, err := store.validateSnapshot(maliciousOuter); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("malicious oversized snapshot envelope error = %v", err)
	}
	if _, err := losslessJSONOuterByteLimit(int(^uint(0) >> 1)); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("overflowing outer limit error = %v", err)
	}
}

func TestProjectComponentsRoundTripThroughMySQLDraftCodec(t *testing.T) {
	doc := builder.FixtureDocument()
	root := doc.Pages[0].Root.Children["default"][0].Children["default"][0]
	root.Responsive["precision"] = builder.ResponsiveValue{Base: json.Number("900719925474099312345")}
	saved, _, err := builder.ApplyCommand(doc, builder.FixtureRegistry(), builder.Command{Type: builder.CommandSaveProjectComponent, DefinitionID: "hero", SourceNodeID: root.ID, Definition: &builder.ProjectComponent{Name: "横幅", Root: root, Fields: []builder.ProjectField{}}})
	if err != nil {
		t.Fatal(err)
	}
	stored := builderapp.StoredDocument{Document: saved, Status: builderapp.DocumentDraft, PageRevisions: map[string]uint64{"home-page": 0}}
	encoded, err := encodeStoredDocument(stored, builderapp.DefaultLimits(), fixtureRegistryProvider{})
	if err != nil {
		t.Fatal(err)
	}
	if encoded.document.globalSettingsJSON[0] != '"' {
		t.Fatal("未使用无损数值信封")
	}
	decoded, err := assembleStoredDocument(encoded.document, encoded.pages, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	if err != nil || !reflect.DeepEqual(stored, decoded) {
		t.Fatalf("项目组件草稿不能无损往返: %v", err)
	}
}
