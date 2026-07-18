package builderapp

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"yk-web-generator/backend/internal/personalsite"
)

type officialSyncClock struct{ value time.Time }

func (clock officialSyncClock) Now() time.Time { return clock.value }

type officialSyncTransactions struct {
	store  *officialSyncStore
	writes int
	calls  int
}

func (transactions *officialSyncTransactions) ReadStore() ReadStore { return nil }

func (transactions *officialSyncTransactions) WithinTransaction(ctx context.Context, callback func(Store) error) error {
	transactions.calls++
	assets := clonePackageAssetMap(transactions.store.assets)
	templates := cloneOfficialVersionMap(transactions.store.templates)
	before := transactions.store.writes
	err := callback(transactions.store)
	if err != nil {
		transactions.store.assets = assets
		transactions.store.templates = templates
		transactions.store.writes = before
		return err
	}
	transactions.writes += transactions.store.writes - before
	return nil
}

func TestOfficialTemplateSyncValidatesCatalogBeforeRepositoryAccess(t *testing.T) {
	base, _ := personalsite.LoadCatalog()
	cases := map[string]func(*personalsite.Catalog){
		"package identity":  func(c *personalsite.Catalog) { c.PackageID = "other" },
		"semantic version":  func(c *personalsite.Catalog) { c.PackageVersion = "1.0" },
		"asset byte budget": func(c *personalsite.Catalog) { c.Assets[0].ByteSize = personalsite.MaxAssetBytes + 1 },
		"template version":  func(c *personalsite.Catalog) { c.Templates[0].TemplateVersion = 0 },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			catalog := base
			catalog.Assets = append([]personalsite.PackageAsset(nil), base.Assets...)
			catalog.Templates = append([]personalsite.Template(nil), base.Templates...)
			mutate(&catalog)
			transactions := newOfficialSyncTransactions()
			syncer, _ := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Now()}, nil)
			if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{}); !errors.Is(err, ErrValidation) || transactions.calls != 0 {
				t.Fatalf("err=%v transactionCalls=%d", err, transactions.calls)
			}
		})
	}
}

func TestOfficialTemplateSyncDryRunHasNoAuditSideEffects(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	transactions := newOfficialSyncTransactions()
	audit := &recordingAuditSink{}
	syncer, _ := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Date(2026, 7, 18, 0, 0, 0, 0, time.UTC)}, audit)
	if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{DryRun: true}); err != nil {
		t.Fatal(err)
	}
	if len(audit.events) != 0 {
		t.Fatalf("dry-run audits=%#v", audit.events)
	}
	if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{}); err != nil {
		t.Fatal(err)
	}
	if len(audit.events) != len(catalog.Assets)+len(catalog.Templates) {
		t.Fatalf("apply audit count=%d", len(audit.events))
	}
	for _, event := range audit.events {
		if event.ActorID != PackageAssetOwner || len(event.Metadata) != 1 || event.Metadata["state"] != "created" {
			t.Fatalf("unsafe audit=%#v", event)
		}
	}
}

type officialSyncStore struct {
	Store
	assets        map[string]PackageAssetRecord
	templates     map[string]StoredTemplateVersion
	writes        int
	failTemplate  string
	documentCalls int
}

func (store *officialSyncStore) GetDocument(context.Context, string, LockMode) (StoredDocument, error) {
	store.documentCalls++
	return StoredDocument{}, ErrNotFound
}

func (store *officialSyncStore) CreateDocument(context.Context, StoredDocument) error {
	store.documentCalls++
	return ErrInvalidArgument
}

func (store *officialSyncStore) SaveDocument(context.Context, StoredDocument, SaveSet) error {
	store.documentCalls++
	return ErrInvalidArgument
}

func newOfficialSyncTransactions() *officialSyncTransactions {
	return &officialSyncTransactions{store: &officialSyncStore{assets: map[string]PackageAssetRecord{}, templates: map[string]StoredTemplateVersion{}}}
}

func (store *officialSyncStore) GetPackageAsset(_ context.Context, id string) (PackageAssetRecord, error) {
	asset, ok := store.assets[id]
	if !ok {
		return PackageAssetRecord{}, ErrNotFound
	}
	return asset.Clone(), nil
}

func (store *officialSyncStore) CreatePackageAsset(_ context.Context, asset PackageAssetRecord) error {
	if _, ok := store.assets[asset.ID]; ok {
		return ErrRepositoryConflict
	}
	store.assets[asset.ID] = asset.Clone()
	store.writes++
	return nil
}

func (store *officialSyncStore) GetTemplateVersionForUpdate(_ context.Context, id string, _ *uint64) (StoredTemplateVersion, error) {
	version, ok := store.templates[id]
	if !ok {
		return StoredTemplateVersion{}, ErrNotFound
	}
	return version.Clone(), nil
}

func (store *officialSyncStore) CreateTemplateVersion(_ context.Context, template StoredTemplate, version StoredTemplateVersion) error {
	if store.failTemplate == template.ID {
		store.writes++ // proves the transaction restores partial work
		return errors.New("injected template failure")
	}
	store.templates[template.ID] = version.Clone()
	store.writes++
	return nil
}

func TestOfficialTemplateSyncDryRunAndIdempotency(t *testing.T) {
	catalog, err := personalsite.LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	transactions := newOfficialSyncTransactions()
	syncer, err := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Date(2026, 7, 18, 4, 5, 6, 123456789, time.FixedZone("offset", 8*60*60))}, nil)
	if err != nil {
		t.Fatal(err)
	}
	dry, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{DryRun: true})
	if err != nil || len(dry.Created) != 6 || transactions.store.writes != 0 || len(transactions.store.assets) != 0 {
		t.Fatalf("dry=%#v writes=%d assets=%d err=%v", dry, transactions.store.writes, len(transactions.store.assets), err)
	}
	first, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{})
	if err != nil || len(first.Created) != 6 || len(first.Rejected) != 0 {
		t.Fatalf("first=%#v err=%v", first, err)
	}
	writes := transactions.store.writes
	second, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{})
	if err != nil || len(second.Unchanged) != 6 || transactions.store.writes != writes {
		t.Fatalf("second=%#v writes=%d/%d err=%v", second, transactions.store.writes, writes, err)
	}
	for _, version := range transactions.store.templates {
		if version.Template.Kind != TemplateOfficial || version.Template.OwnerID != "" || version.Template.Status != TemplatePublished || version.CreatedAt.Nanosecond()%1000 != 0 {
			t.Fatalf("invalid official template metadata: %#v", version)
		}
	}
}

func TestOfficialTemplateSyncChangedSnapshotAdvancesAndFailureIsolated(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	transactions := newOfficialSyncTransactions()
	syncer, _ := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Date(2026, 7, 18, 0, 0, 0, 0, time.UTC)}, nil)
	if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{}); err != nil {
		t.Fatal(err)
	}
	changedCatalog := catalog
	changedCatalog.Templates = append([]personalsite.Template(nil), catalog.Templates...)
	changedCatalog.Templates[0].TemplateVersion = 2
	changedCatalog.Templates[1].TemplateVersion = 2
	changedCatalog.Templates[0].Document.GlobalSettings.DefaultThemeID = "editorial-minimal"
	changedCatalog.Templates[1].Document.GlobalSettings.DefaultThemeID = "editorial-minimal"
	transactions.store.failTemplate = catalog.Templates[1].ID
	result, err := syncer.Sync(t.Context(), changedCatalog, OfficialSyncOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Updated) != 1 || len(result.Rejected) != 1 || transactions.store.templates[catalog.Templates[0].ID].VersionNumber != 2 || transactions.store.templates[catalog.Templates[1].ID].VersionNumber != 1 {
		t.Fatalf("created=%v updated=%v unchanged=%v rejected=%v firstVersion=%d failedVersion=%d", result.Created, result.Updated, result.Unchanged, result.Rejected, transactions.store.templates[catalog.Templates[0].ID].VersionNumber, transactions.store.templates[catalog.Templates[1].ID].VersionNumber)
	}
}

func TestOfficialTemplateSyncPackageVersionOnlyIsUnchanged(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	transactions := newOfficialSyncTransactions()
	syncer, _ := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Date(2026, 7, 18, 0, 0, 0, 0, time.UTC)}, nil)
	if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{}); err != nil {
		t.Fatal(err)
	}
	writesBefore := transactions.store.writes
	next := catalog
	next.PackageVersion = "1.0.1"
	next.Templates = append([]personalsite.Template(nil), catalog.Templates...)
	for index := range next.Templates {
		next.Templates[index].PackageVersion = next.PackageVersion
	}
	result, err := syncer.Sync(t.Context(), next, OfficialSyncOptions{})
	if err != nil || len(result.Unchanged) != 6 || len(result.Updated) != 0 || len(result.Rejected) != 0 || transactions.store.writes != writesBefore {
		t.Fatalf("result=%#v writes=%d err=%v", result, transactions.store.writes-writesBefore, err)
	}
	next.Templates[0].Document.GlobalSettings.DefaultThemeID = "editorial-minimal"
	next.Templates[0].TemplateVersion = 2
	changed, err := syncer.Sync(t.Context(), next, OfficialSyncOptions{})
	version := transactions.store.templates[next.Templates[0].ID]
	if err != nil || len(changed.Updated) != 1 || len(changed.Unchanged) != 5 || version.VersionNumber != 2 || version.ReleaseNotes != "personal-site@1.0.1" {
		t.Fatalf("changed=%#v version=%#v err=%v", changed, version, err)
	}
}

func TestOfficialTemplateSyncRejectsSkippedOrStaleContentVersions(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	transactions := newOfficialSyncTransactions()
	syncer, _ := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Date(2026, 7, 18, 0, 0, 0, 0, time.UTC)}, nil)
	if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{}); err != nil {
		t.Fatal(err)
	}
	for name, version := range map[string]int{"stale": 1, "skipped": 3} {
		t.Run(name, func(t *testing.T) {
			next := catalog
			next.Templates = append([]personalsite.Template(nil), catalog.Templates...)
			next.Templates[0].Document.GlobalSettings.DefaultThemeID = "editorial-minimal"
			next.Templates[0].TemplateVersion = version
			result, err := syncer.Sync(t.Context(), next, OfficialSyncOptions{})
			if err != nil || result.Rejected[next.Templates[0].ID] != "validation_failed" || transactions.store.templates[next.Templates[0].ID].VersionNumber != 1 {
				t.Fatalf("result=%#v err=%v", result, err)
			}
		})
	}
}

func TestOfficialTemplateSyncRejectsCatalogMetadataDriftWithoutRepair(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	mutations := map[string]func(*TemplateSummary){
		"name":        func(summary *TemplateSummary) { summary.Name = "Drifted" },
		"description": func(summary *TemplateSummary) { summary.Description = "drifted" },
		"draft":       func(summary *TemplateSummary) { summary.Status = TemplateDraft },
		"archived":    func(summary *TemplateSummary) { summary.Status = TemplateArchived },
	}
	for name, mutate := range mutations {
		t.Run(name, func(t *testing.T) {
			transactions := newOfficialSyncTransactions()
			syncer, _ := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Date(2026, 7, 18, 0, 0, 0, 0, time.UTC)}, nil)
			if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{}); err != nil {
				t.Fatal(err)
			}
			id := catalog.Templates[0].ID
			drifted := transactions.store.templates[id]
			mutate(&drifted.Template)
			transactions.store.templates[id] = drifted
			writes := transactions.store.writes
			result, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{})
			if err != nil || result.Rejected[id] != "template_immutable" || transactions.store.writes != writes || !reflect.DeepEqual(transactions.store.templates[id], drifted) {
				t.Fatalf("result=%#v writes=%d err=%v", result, transactions.store.writes-writes, err)
			}
		})
	}
}

func TestOfficialTemplateSyncNeverTouchesPersonalTemplatesOrDocuments(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	transactions := newOfficialSyncTransactions()
	syncer, _ := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Date(2026, 7, 18, 0, 0, 0, 0, time.UTC)}, nil)
	if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{}); err != nil {
		t.Fatal(err)
	}
	id := catalog.Templates[0].ID
	collision := transactions.store.templates[id]
	collision.Template.Kind, collision.Template.OwnerID = TemplatePersonal, "personal_owner"
	transactions.store.templates[id] = collision
	unrelated := transactions.store.templates[catalog.Templates[1].ID]
	unrelated.Template.ID, unrelated.TemplateID, unrelated.Template.Kind, unrelated.Template.OwnerID = "personal_template_sentinel", "personal_template_sentinel", TemplatePersonal, "personal_owner"
	transactions.store.templates[unrelated.TemplateID] = unrelated
	writes := transactions.store.writes
	result, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{})
	if err != nil || result.Rejected[id] != "template_immutable" || transactions.store.writes != writes || transactions.store.documentCalls != 0 || !reflect.DeepEqual(transactions.store.templates[id], collision) || !reflect.DeepEqual(transactions.store.templates[unrelated.TemplateID], unrelated) {
		t.Fatalf("result=%#v writes=%d documentCalls=%d err=%v", result, transactions.store.writes-writes, transactions.store.documentCalls, err)
	}
}

// Existing unit-test stores intentionally do not exercise package asset I/O.
// These stubs keep their capability surface explicit after Store gained the
// immutable package-asset methods.
func (*serviceStoreFake) GetPackageAsset(context.Context, string) (PackageAssetRecord, error) {
	return PackageAssetRecord{}, ErrNotFound
}
func (*serviceStoreFake) CreatePackageAsset(context.Context, PackageAssetRecord) error {
	return ErrInvalidArgument
}
func (storeFake) GetPackageAsset(context.Context, string) (PackageAssetRecord, error) {
	return PackageAssetRecord{}, ErrNotFound
}
func (storeFake) CreatePackageAsset(context.Context, PackageAssetRecord) error {
	return ErrInvalidArgument
}
func (*commandStoreFake) GetPackageAsset(context.Context, string) (PackageAssetRecord, error) {
	return PackageAssetRecord{}, ErrNotFound
}
func (*commandStoreFake) CreatePackageAsset(context.Context, PackageAssetRecord) error {
	return ErrInvalidArgument
}
func (*idempotencyStoreFake) GetPackageAsset(context.Context, string) (PackageAssetRecord, error) {
	return PackageAssetRecord{}, ErrNotFound
}
func (*idempotencyStoreFake) CreatePackageAsset(context.Context, PackageAssetRecord) error {
	return ErrInvalidArgument
}
func (*versionStoreFake) GetPackageAsset(context.Context, string) (PackageAssetRecord, error) {
	return PackageAssetRecord{}, ErrNotFound
}
func (*versionStoreFake) CreatePackageAsset(context.Context, PackageAssetRecord) error {
	return ErrInvalidArgument
}

func TestOfficialTemplateSyncRejectsImmutablePackageAssetMismatch(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	transactions := newOfficialSyncTransactions()
	syncer, _ := NewOfficialTemplateSynchronizer(transactions, officialSyncClock{time.Now()}, nil)
	if _, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{}); err != nil {
		t.Fatal(err)
	}
	first := catalog.Assets[0]
	id := PackageAssetID(first.ID)
	mutated := transactions.store.assets[id]
	mutated.SHA256 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	transactions.store.assets[id] = mutated
	beforeTemplates := cloneOfficialVersionMap(transactions.store.templates)
	result, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{})
	if err != nil || result.Rejected[id] == "" || len(result.Created)+len(result.Updated) != 0 {
		t.Fatalf("result=%#v err=%v", result, err)
	}
	if len(transactions.store.templates) != len(beforeTemplates) {
		t.Fatal("asset rejection mutated templates")
	}
}

func clonePackageAssetMap(input map[string]PackageAssetRecord) map[string]PackageAssetRecord {
	result := make(map[string]PackageAssetRecord, len(input))
	for key, value := range input {
		result[key] = value.Clone()
	}
	return result
}

func cloneOfficialVersionMap(input map[string]StoredTemplateVersion) map[string]StoredTemplateVersion {
	result := make(map[string]StoredTemplateVersion, len(input))
	for key, value := range input {
		result[key] = value.Clone()
	}
	return result
}
