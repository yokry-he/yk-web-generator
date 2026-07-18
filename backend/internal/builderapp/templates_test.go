package builderapp

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/personalsite"
)

func snapshotSHAForTest(payload []byte) string {
	digest := sha256.Sum256(payload)
	return hex.EncodeToString(digest[:])
}

func TestSavePersonalTemplateCreatesImmutableVersionAndReusesChecksum(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Revision = "bdoc_personal_save", "project_personal_save", 3
	transactions.store.projects[document.ProjectID] = StoredProject{ID: document.ProjectID, CreatedBy: "owner"}
	transactions.store.documents[document.ID] = storedDocumentForTest(document, 3, "owner")
	ids := &recordingIDGenerator{values: []string{"btpl_personal", "btplv_personal_v1"}}
	service := mustService(t, transactions, ids, DefaultLimits())
	audit := &recordingAuditSink{}
	service.audit = audit
	request := SavePersonalTemplateRequest{DocumentID: document.ID, BaseRevision: 3, Name: "Portfolio", Slug: "my-portfolio", Description: "Personal template", ReleaseNotes: "First"}

	first, err := service.SavePersonalTemplate(t.Context(), NewActor("owner", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	assertAuditEvent(t, audit, 1, "builder.template.saved", first.TemplateID)
	if first.Template.Kind != TemplatePersonal || first.Template.OwnerID != "owner" || first.Template.Slug != request.Slug || first.VersionNumber != 1 || first.CreatedBy != "owner" || first.SchemaVersion != builder.BuilderSchemaVersion || len(first.DocumentJSON) == 0 {
		t.Fatalf("saved personal version=%#v", first)
	}
	if !reflect.DeepEqual(transactions.store.lockOrder, []string{"project", "document"}) {
		t.Fatalf("save lock order=%v", transactions.store.lockOrder)
	}
	request.TemplateID = first.TemplateID
	second, err := service.SavePersonalTemplate(t.Context(), NewActor("owner", nil), request)
	if err != nil || !reflect.DeepEqual(first, second) || transactions.store.templateCreateCalls != 1 || len(ids.prefixes) != 2 {
		t.Fatalf("checksum reuse first=%#v second=%#v err=%v creates=%d ids=%v", first, second, err, transactions.store.templateCreateCalls, ids.prefixes)
	}
	assertAuditEvent(t, audit, 1, "builder.template.saved", first.TemplateID)
}

func TestSavePersonalTemplateProjectionAndIdentityAreFailClosed(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID = "bdoc_personal_projection", "project_personal_projection"
	transactions.store.projects[document.ProjectID] = StoredProject{ID: document.ProjectID, CreatedBy: "owner"}
	transactions.store.documents[document.ID] = storedDocumentForTest(document, 0, "owner")
	transactions.read.documentProjects[document.ID] = DocumentProjectAccess{DocumentID: document.ID, ProjectID: document.ProjectID, ProjectCreatedBy: "other"}
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	request := SavePersonalTemplateRequest{DocumentID: document.ID, BaseRevision: 0, Name: "Private", Slug: "private"}
	if _, err := service.SavePersonalTemplate(t.Context(), NewActor("owner", []string{adminPermission}), request); !errors.Is(err, ErrNotFound) || transactions.withinCalls != 0 {
		t.Fatalf("projection leak err=%v transactions=%d", err, transactions.withinCalls)
	}

	transactions.read.documentProjects[document.ID] = DocumentProjectAccess{DocumentID: document.ID, ProjectID: document.ProjectID, ProjectCreatedBy: "owner"}
	number := uint64(1)
	payload, _ := json.Marshal(document)
	version := StoredTemplateVersion{Template: TemplateSummary{ID: "btpl_identity", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, OwnerID: "owner", Kind: TemplatePersonal, Slug: "stable-slug", Status: TemplateDraft, CurrentVersionNumber: &number}, ID: "btplv_identity", TemplateID: "btpl_identity", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: time.Date(2026, 7, 15, 0, 0, 0, 0, time.UTC)}
	transactions.store.templateVersions[serviceTemplateKey(version.TemplateID, 1)] = version
	request.TemplateID, request.Slug = version.TemplateID, "changed-slug"
	if _, err := service.SavePersonalTemplate(t.Context(), NewActor("owner", nil), request); !errors.Is(err, ErrTemplateImmutable) {
		t.Fatalf("personal identity mutation error=%v", err)
	}
}

func TestSavePersonalTemplateRejectsVersionOverflowWithoutAllocatingID(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID = "bdoc_personal_max", "project_personal_max"
	document.DataSources["changed"] = true
	transactions.store.projects[document.ProjectID] = StoredProject{ID: document.ProjectID, CreatedBy: "owner"}
	transactions.store.documents[document.ID] = storedDocumentForTest(document, 1, "owner")
	old := document
	old.DataSources["changed"] = false
	payload, _ := json.Marshal(old)
	latest := uint64(MaxJavaScriptSafeInteger)
	version := StoredTemplateVersion{Template: TemplateSummary{ID: "btpl_max", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, OwnerID: "owner", Kind: TemplatePersonal, Name: "Max", Slug: "max", Status: TemplateDraft, CurrentVersionNumber: &latest}, ID: "btplv_max", TemplateID: "btpl_max", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: latest, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: time.Date(2026, 7, 15, 0, 0, 0, 0, time.UTC)}
	transactions.store.templateVersions[serviceTemplateKey(version.TemplateID, latest)] = version
	ids := &recordingIDGenerator{}
	service := mustService(t, transactions, ids, DefaultLimits())
	_, err := service.SavePersonalTemplate(t.Context(), NewActor("owner", nil), SavePersonalTemplateRequest{DocumentID: document.ID, TemplateID: version.TemplateID, BaseRevision: 1, Name: "Max", Slug: "max"})
	if !errors.Is(err, ErrRevisionOutOfRange) || len(ids.prefixes) != 0 {
		t.Fatalf("overflow save err=%v ids=%v", err, ids.prefixes)
	}
}

func TestSavePersonalTemplateHidesOfficialAndRejectsInvalidSlug(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID = "bdoc_personal_hidden", "project_personal_hidden"
	transactions.store.projects[document.ProjectID] = StoredProject{ID: document.ProjectID, CreatedBy: "owner"}
	transactions.store.documents[document.ID] = storedDocumentForTest(document, 0, "owner")
	payload, _ := json.Marshal(document)
	number := uint64(1)
	official := StoredTemplateVersion{Template: TemplateSummary{ID: "btpl_official", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Status: TemplatePublished, CurrentVersionNumber: &number}, ID: "btplv_official", TemplateID: "btpl_official", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: time.Date(2026, 7, 15, 0, 0, 0, 0, time.UTC)}
	transactions.store.templateVersions[serviceTemplateKey(official.TemplateID, 1)] = official
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	base := SavePersonalTemplateRequest{DocumentID: document.ID, TemplateID: official.TemplateID, BaseRevision: 0, Name: "No", Slug: "valid-slug"}
	if _, err := service.SavePersonalTemplate(t.Context(), NewActor("owner", []string{templatesWritePermission}), base); !errors.Is(err, ErrTemplateImmutable) {
		t.Fatalf("official template mutation error: %v", err)
	}
	base.TemplateID = ""
	for _, slug := range []string{"Upper", "under_score", "-leading", "trailing-", strings.Repeat("a", 81)} {
		base.Slug = slug
		if _, err := service.SavePersonalTemplate(t.Context(), NewActor("owner", nil), base); !errors.Is(err, ErrInvalidArgument) {
			t.Fatalf("invalid slug %q error=%v", slug, err)
		}
	}
}

func TestCloneTemplateCreatesNewProjectAndRemapsEveryStructuralID(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	document.Pages = append(document.Pages, clonePageWithIdentity(t, document.Pages[0], "second"))
	document.DataSources = map[string]any{"catalog": map[string]any{"id": "home-hero-container"}}
	document.Pages[0].Root.Bindings["title"] = builder.DataBinding{SourceID: "catalog", Path: "title"}
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	current := uint64(2)
	now := time.Date(2026, 7, 15, 0, 0, 0, 0, time.UTC)
	template := TemplateSummary{ID: "btpl_clone", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Name: "Clone", Slug: "clone", Status: TemplatePublished, CurrentVersionNumber: &current, CreatedAt: now, UpdatedAt: now}
	old := StoredTemplateVersion{Template: template, ID: "btplv_clone_v1", TemplateID: template.ID, TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: now}
	transactions.store.templateVersions[serviceTemplateKey(template.ID, 1)] = old
	transactions.read.templates[serviceTemplateKey(template.ID, 1)] = old
	version := uint64(1)
	values := append([]string{"bcrec_clone_a", "bcrec_token_a", "project_clone_a", "bdoc_clone_a", "bpage_clone_a1", "bnode_clone_a1", "bnode_clone_a2", "bnode_clone_a3", "bnode_clone_a4", "bpage_clone_a2", "bnode_clone_a5", "bnode_clone_a6", "bnode_clone_a7", "bnode_clone_a8"}, []string{"bcrec_clone_b", "bcrec_token_b", "project_clone_b", "bdoc_clone_b", "bpage_clone_b1", "bnode_clone_b1", "bnode_clone_b2", "bnode_clone_b3", "bnode_clone_b4", "bpage_clone_b2", "bnode_clone_b5", "bnode_clone_b6", "bnode_clone_b7", "bnode_clone_b8"}...)
	ids := &recordingIDGenerator{values: values}
	service, err := NewService(transactions, clockAt{value: now}, ids, customizationRegistryProviderFake{}, auditSinkFake{}, DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	audit := &recordingAuditSink{}
	service.audit = audit
	request := CloneTemplateRequest{TemplateID: template.ID, TemplateVersion: &version, PresetID: "design-engineer", ThemeID: "lavender-glass", ProjectName: "Cloned", ProjectDescription: "Exact", StackJSON: json.RawMessage(`{"runtime":"vue"}`), FeaturesJSON: json.RawMessage(`{"cms":true}`), VariablesJSON: json.RawMessage(`{"brand":"blue"}`), ProjectStatus: "draft"}
	request.IdempotencyKey = "clone-a"
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)

	first, err := service.CloneTemplate(t.Context(), NewActor("reader", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	request.IdempotencyKey = "clone-b"
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	second, err := service.CloneTemplate(t.Context(), NewActor("reader", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	assertAuditEvent(t, audit, 2, "builder.template.cloned", second.Document.Document.ID)
	if first.Project.CreatedBy != "reader" || !reflect.DeepEqual(first.Project.StackJSON, request.StackJSON) || first.Project.Status != request.ProjectStatus {
		t.Fatalf("cloned project=%#v", first.Project)
	}
	firstStored := transactions.store.documents[first.Document.Document.ID]
	if firstStored.SourceTemplateID != template.ID || firstStored.SourceTemplateVersionNumber == nil || *firstStored.SourceTemplateVersionNumber != 1 {
		t.Fatalf("requested old-version provenance=%#v", firstStored)
	}
	assertCloneStructuralIDsDisjoint(t, document, first.Document.Document, second.Document.Document)
	if first.Document.Document.Pages[0].Root.Bindings["title"].SourceID != "catalog" || first.Document.Document.DataSources["catalog"].(map[string]any)["id"] != "home-hero-container" {
		t.Fatalf("data binding or arbitrary data string was rewritten: %#v %#v", first.Document.Document.Pages[0].Root.Bindings, first.Document.Document.DataSources)
	}
	identity := first.Document.Document.DataSources["identity"].(map[string]any)
	if first.Document.Document.GlobalSettings.DefaultThemeID != "lavender-glass" || identity["role"] != "设计工程师" {
		t.Fatalf("production package customization missing: settings=%#v identity=%#v", first.Document.Document.GlobalSettings, identity)
	}
	if first.Document.Revision != 0 || firstStored.Revision != 0 || firstStored.PageRevisions[first.Document.Document.Pages[0].ID] != 0 {
		t.Fatalf("clone revisions=%#v stored=%#v", first.Document, firstStored)
	}
	request.IdempotencyKey = "clone-conflict"
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	ids.values = []string{"bcrec_clone_conflict", "bcrec_token_conflict", "project_clone_conflict", "bdoc_clone_conflict", "bpage_clone_c1", "bnode_clone_c1", "bnode_clone_c2", "bnode_clone_c3", "bnode_clone_c4", "bpage_clone_c2", "bnode_clone_c5", "bnode_clone_c6", "bnode_clone_c7", "bnode_clone_c8", "bcrec_archived", "bcrec_token_archived"}
	transactions.store.createErr = ErrRepositoryConflict
	if _, err := service.CloneTemplate(t.Context(), NewActor("reader", nil), request); !errors.Is(err, ErrRepositoryConflict) {
		t.Fatalf("clone repository conflict error=%v", err)
	}
	assertAuditEvent(t, audit, 3, "builder.conflict", template.ID)
	transactions.store.createErr = nil
	request.IdempotencyKey = "clone-archived"
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	archived := old
	archived.Template.Kind, archived.Template.OwnerID, archived.Template.Status = TemplatePersonal, "reader", TemplateArchived
	transactions.read.templates[serviceTemplateKey(template.ID, 1)] = archived
	transactions.store.templateVersions[serviceTemplateKey(template.ID, 1)] = archived
	if _, err := service.CloneTemplate(t.Context(), NewActor("reader", nil), request); !errors.Is(err, ErrNotFound) {
		t.Fatalf("archived personal template clone error=%v", err)
	}
}

type legacyMigrationRegistryProviderFake struct{ registryProviderFake }

func (legacyMigrationRegistryProviderFake) MigrationRegistryFor(packageID string) (*builder.MigrationRegistry, error) {
	if packageID != "personal-site" {
		return nil, ErrTemplatePackageUnsupported
	}
	return builder.PersonalSiteMigrationRegistry(), nil
}

func TestCloneTemplateMigratesSchemaV1UsingPersistedPackagePin(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	var raw map[string]any
	if err := json.Unmarshal(payload, &raw); err != nil {
		t.Fatal(err)
	}
	delete(raw, "templatePackageVersion")
	raw["schemaVersion"] = 1
	legacyPayload, err := json.Marshal(raw)
	if err != nil {
		t.Fatal(err)
	}
	number := uint64(1)
	now := time.Date(2026, 7, 15, 0, 0, 0, 0, time.UTC)
	template := TemplateSummary{ID: "btpl_schema_v1", TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", Kind: TemplateOfficial, Name: "Schema v1", Slug: "schema-v1", Status: TemplatePublished, CurrentVersionNumber: &number, CreatedAt: now, UpdatedAt: now}
	version := StoredTemplateVersion{Template: template, ID: "btplv_schema_v1", TemplateID: template.ID, TemplatePackageVersion: "1.0.0", VersionNumber: number, SchemaVersion: 1, DocumentJSON: legacyPayload, ContentSHA256: snapshotSHAForTest(legacyPayload), CreatedAt: now}
	transactions.read.templates[serviceTemplateKey(template.ID, number)] = version
	transactions.store.templateVersions[serviceTemplateKey(template.ID, number)] = version
	ids := &recordingIDGenerator{values: []string{"bcrec_schema_v1", "bcrec_schema_v1_token", "project_schema_v1", "bdoc_schema_v1", "bpage_schema_v1", "bnode_schema_v1_1", "bnode_schema_v1_2", "bnode_schema_v1_3", "bnode_schema_v1_4"}}
	service, err := NewService(transactions, clockAt{value: now}, ids, legacyMigrationRegistryProviderFake{}, auditSinkFake{}, DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	request := CloneTemplateRequest{TemplateID: template.ID, TemplateVersion: &number, ProjectName: "Migrated clone", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft", IdempotencyKey: "schema-v1-clone"}
	request.RequestFingerprint, err = cloneTemplateFingerprint(request)
	if err != nil {
		t.Fatal(err)
	}
	result, err := service.CloneTemplate(t.Context(), NewActor("reader", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	if result.Document.Document.SchemaVersion != builder.CurrentSchemaVersion || result.Document.Document.TemplatePackageVersion != "1.0.0" {
		t.Fatalf("clone schema=%d packageVersion=%q", result.Document.Document.SchemaVersion, result.Document.Document.TemplatePackageVersion)
	}
}

type customizationRegistryProviderFake struct{ registryProviderFake }

func (customizationRegistryProviderFake) CustomizationFor(packageID, packageVersion string) (builder.TemplateCustomizationStrategy, error) {
	return personalsite.NewCustomizationProvider().CustomizationFor(packageID, packageVersion)
}

func TestCustomizeClonedTemplateUsesInjectedPackageStrategy(t *testing.T) {
	document := builder.FixtureDocument()
	document.DataSources = map[string]any{"identity": map[string]any{"name": "Original"}}
	document.Pages[0].Root.Props["headline"] = "Original headline"
	version := StoredTemplateVersion{Template: TemplateSummary{Kind: TemplateOfficial}}
	service := &Service{registry: customizationRegistryProviderFake{}}

	customized, err := service.customizeClonedTemplate(document, version, "design-engineer", "lavender-glass")
	if err != nil {
		t.Fatal(err)
	}
	identity := customized.DataSources["identity"].(map[string]any)
	if customized.GlobalSettings.DefaultThemeID != "lavender-glass" || identity["role"] != "设计工程师" {
		t.Fatalf("customization=%#v identity=%#v", customized.GlobalSettings, identity)
	}
	for _, invalid := range []struct{ preset, theme string }{{"unknown", ""}, {"", "unknown"}} {
		if _, err := service.customizeClonedTemplate(document, version, invalid.preset, invalid.theme); !errors.Is(err, ErrInvalidArgument) {
			t.Fatalf("invalid customization %#v error=%v", invalid, err)
		}
	}
	version.Template.Kind = TemplatePersonal
	if _, err := service.customizeClonedTemplate(document, version, "design-engineer", ""); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("personal template customization error=%v", err)
	}
}

func TestCloneTemplateNormalizesRealClockToUTCMicrosecondsBeforeCommit(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	versionNumber := uint64(1)
	templateTime := time.Date(2026, 7, 15, 0, 0, 0, 0, time.UTC)
	template := StoredTemplateVersion{
		Template: TemplateSummary{ID: "btpl_clone_clock", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Name: "Clock", Slug: "clock", Status: TemplatePublished, CurrentVersionNumber: &versionNumber, CreatedAt: templateTime, UpdatedAt: templateTime},
		ID:       "btplv_clone_clock", TemplateID: "btpl_clone_clock", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: versionNumber, SchemaVersion: builder.CurrentSchemaVersion,
		DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: templateTime,
	}
	transactions.store.templateVersions[serviceTemplateKey(template.TemplateID, versionNumber)] = template
	transactions.read.templates[serviceTemplateKey(template.TemplateID, versionNumber)] = template
	ids := &recordingIDGenerator{values: []string{"bcrec_clock", "bcrec_clock_token", "project_clock", "bdoc_clock", "bpage_clock", "bnode_clock_1", "bnode_clock_2", "bnode_clock_3", "bnode_clock_4"}}
	service, err := NewService(transactions, realNanosecondClock{}, ids, registryProviderFake{}, auditSinkFake{}, DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	request := CloneTemplateRequest{TemplateID: template.TemplateID, TemplateVersion: &versionNumber, ProjectName: "Clock clone", StackJSON: json.RawMessage(`{"frontend":"vue"}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft", IdempotencyKey: "clone-clock"}
	request.RequestFingerprint, err = CloneTemplateRequestFingerprint(request)
	if err != nil {
		t.Fatal(err)
	}

	result, err := service.CloneTemplate(t.Context(), NewActor("actor-clock", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	receipt := transactions.store.creationReceipts[creationReceiptTestKey("actor-clock", templateCloneOperationScope, request.IdempotencyKey)]
	reservation := transactions.store.creationReservations[0]
	storedProject := transactions.store.projects[result.Project.ID]
	storedDocument := transactions.store.documents[result.Document.Document.ID]
	if transactions.withinCalls != 2 || storedProject.ID == "" || storedDocument.Document.ID == "" || receipt.Status != ReceiptCompleted {
		t.Fatalf("clone was not committed atomically: transactions=%d project=%#v document=%#v receipt=%#v", transactions.withinCalls, storedProject, storedDocument, receipt)
	}
	for name, value := range map[string]time.Time{
		"result project created":   result.Project.CreatedAt,
		"result project updated":   result.Project.UpdatedAt,
		"stored project created":   storedProject.CreatedAt,
		"stored project updated":   storedProject.UpdatedAt,
		"stored document created":  storedDocument.CreatedAt,
		"stored document updated":  storedDocument.UpdatedAt,
		"reservation lease expiry": reservation.ProcessingExpiresAt,
		"reservation expiry":       reservation.ExpiresAt,
		"receipt retention expiry": receipt.ExpiresAt,
		"receipt completed":        *receipt.CompletedAt,
	} {
		if value.Location() != time.UTC || value.Nanosecond()%1000 != 0 {
			t.Fatalf("%s timestamp is not UTC microsecond precision: %s", name, value.Format(time.RFC3339Nano))
		}
	}
}

type realNanosecondClock struct{}

func (realNanosecondClock) Now() time.Time {
	now := time.Now().UTC()
	if now.Nanosecond()%1000 == 0 {
		now = now.Add(time.Nanosecond)
	}
	return now
}

func TestCloneTemplateRejectsGeneratedIDCollidingWithUnvisitedSource(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Pages[0].ID = "bdoc_source_collision", "project_source_collision", "bpage_source_collision"
	nodeIndex := 0
	var oldDescendantID string
	var assignNodeIDs func(*builder.Node)
	assignNodeIDs = func(node *builder.Node) {
		if node == nil {
			return
		}
		nodeIndex++
		node.ID = fmt.Sprintf("bnode_source_collision_%d", nodeIndex)
		for _, children := range node.Children {
			for _, child := range children {
				assignNodeIDs(child)
				if oldDescendantID == "" {
					oldDescendantID = child.ID
				}
			}
		}
	}
	assignNodeIDs(document.Pages[0].Root)
	payload, _ := json.Marshal(document)
	number := uint64(1)
	now := time.Date(2026, 7, 15, 0, 0, 0, 0, time.UTC)
	template := TemplateSummary{ID: "btpl_collision", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Name: "Collision", Slug: "collision", Status: TemplatePublished, CurrentVersionNumber: &number, CreatedAt: now, UpdatedAt: now}
	version := StoredTemplateVersion{Template: template, ID: "btplv_collision", TemplateID: template.ID, TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: now}
	transactions.read.templates[serviceTemplateKey(template.ID, 1)] = version
	transactions.store.templateVersions[serviceTemplateKey(template.ID, 1)] = version
	request := CloneTemplateRequest{TemplateID: template.ID, TemplateVersion: &number, ProjectName: "Collision", StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft"}
	for name, values := range map[string][]string{
		"unvisited node":  {"project_collision", "bdoc_collision", "bpage_collision", oldDescendantID},
		"source document": {"project_collision", document.ID},
		"source project":  {document.ProjectID, "bdoc_collision"},
	} {
		t.Run(name, func(t *testing.T) {
			transactions.withinCalls = 0
			request.IdempotencyKey = "collision-" + strings.ReplaceAll(name, " ", "-")
			request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
			values = append([]string{"bcrec_collision", "bcrec_token_collision"}, values...)
			service := mustService(t, transactions, &recordingIDGenerator{values: values}, DefaultLimits())
			_, err := service.CloneTemplate(t.Context(), NewActor("reader", nil), request)
			if err == nil || !strings.Contains(err.Error(), "structural identity") || transactions.withinCalls != 1 {
				t.Fatalf("source ID collision err=%v transactions=%d", err, transactions.withinCalls)
			}
		})
	}
}

func TestTemplateListAndReadAreVisibilityFailClosed(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	payload, _ := json.Marshal(document)
	now := time.Date(2026, 7, 15, 1, 0, 0, 0, time.UTC)
	number := uint64(1)
	makeVersion := func(id, owner string, kind TemplateKind, status TemplateStatus) StoredTemplateVersion {
		summary := TemplateSummary{ID: id, TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, OwnerID: owner, Kind: kind, Name: id, Slug: strings.ReplaceAll(strings.TrimPrefix(id, "btpl_"), "_", "-"), Status: status, CurrentVersionNumber: &number, CreatedAt: now, UpdatedAt: now}
		return StoredTemplateVersion{Template: summary, ID: "btplv_" + strings.TrimPrefix(id, "btpl_"), TemplateID: id, TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: now}
	}
	for _, version := range []StoredTemplateVersion{makeVersion("btpl_official_public", "", TemplateOfficial, TemplatePublished), makeVersion("btpl_official_draft", "", TemplateOfficial, TemplateDraft), makeVersion("btpl_personal_owner", "owner", TemplatePersonal, TemplateDraft), makeVersion("btpl_personal_other", "other", TemplatePersonal, TemplatePublished)} {
		transactions.read.templates[serviceTemplateKey(version.TemplateID, 1)] = version
		transactions.store.templateVersions[serviceTemplateKey(version.TemplateID, 1)] = version
	}
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	page, err := service.ListTemplates(t.Context(), NewActor("owner", nil), TemplateFilter{Page: PageRequest{Limit: 10}})
	if err != nil || len(page.Templates) != 2 {
		t.Fatalf("visible templates=%#v err=%v", page, err)
	}
	if _, err := service.GetTemplateVersion(t.Context(), NewActor("owner", nil), "btpl_personal_other", &number); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other personal leaked: %v", err)
	}
	if _, err := service.GetTemplateVersion(t.Context(), NewActor("admin", []string{adminPermission}), "btpl_official_draft", &number); err != nil {
		t.Fatalf("admin draft read: %v", err)
	}
	corrupt := transactions.read.templates[serviceTemplateKey("btpl_official_public", 1)]
	corrupt.Template.Name = ""
	transactions.read.templates[serviceTemplateKey("btpl_official_public", 1)] = corrupt
	if _, err := service.GetTemplateVersion(t.Context(), NewActor("owner", nil), "btpl_official_public", &number); !errors.Is(err, ErrNotFound) {
		t.Fatalf("invalid single-version summary leaked: %v", err)
	}
	if _, err := service.ListTemplates(t.Context(), NewActor("owner", nil), TemplateFilter{Page: PageRequest{Limit: 10}}); !errors.Is(err, ErrValidation) {
		t.Fatalf("invalid indexed summary error=%v", err)
	}
}

func assertCloneStructuralIDsDisjoint(t *testing.T, original, first, second builder.Document) {
	t.Helper()
	collect := func(document builder.Document) map[string]bool {
		ids := map[string]bool{document.ID: true}
		var walk func(*builder.Node)
		walk = func(node *builder.Node) {
			if node == nil {
				return
			}
			ids[node.ID] = true
			for _, children := range node.Children {
				for _, child := range children {
					walk(child)
				}
			}
		}
		for _, page := range document.Pages {
			ids[page.ID] = true
			walk(page.Root)
		}
		return ids
	}
	originalIDs, firstIDs, secondIDs := collect(original), collect(first), collect(second)
	for id := range firstIDs {
		if originalIDs[id] || secondIDs[id] {
			t.Fatalf("clone structural ID reused: %s", id)
		}
	}
}
