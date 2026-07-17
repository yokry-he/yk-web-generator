package builderapp

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
)

func TestCloneTemplateExactReplay(t *testing.T) {
	transactions, service, request := templateCloneIdempotencyFixture(t)
	first, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	second, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	if first.Project.ID != second.Project.ID || first.Document.Document.ID != second.Document.Document.ID {
		t.Fatalf("replay identities differ: first=%s/%s second=%s/%s", first.Project.ID, first.Document.Document.ID, second.Project.ID, second.Document.Document.ID)
	}
	if len(transactions.store.projects) != 1 || len(transactions.store.documents) != 1 {
		t.Fatalf("exact replay created projects=%d documents=%d", len(transactions.store.projects), len(transactions.store.documents))
	}
}

func TestCloneTemplateRejectsChangedPayloadForSameKey(t *testing.T) {
	_, service, request := templateCloneIdempotencyFixture(t)
	if _, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request); err != nil {
		t.Fatal(err)
	}
	request.ProjectName = "changed"
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	if _, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request); !errors.Is(err, ErrIdempotencyKeyReused) {
		t.Fatalf("changed payload error=%v", err)
	}
}

func templateCloneIdempotencyFixture(t *testing.T) (*serviceTransactionsFake, *Service, CloneTemplateRequest) {
	t.Helper()
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 7, 17, 0, 0, 0, 0, time.UTC)
	version := uint64(1)
	template := TemplateSummary{ID: "btpl_idempotent", TemplatePackageID: document.TemplatePackageID, Kind: TemplateOfficial, Name: "Idempotent", Slug: "idempotent", Status: TemplatePublished, CurrentVersionNumber: &version, CreatedAt: now, UpdatedAt: now}
	storedVersion := StoredTemplateVersion{Template: template, ID: "btplv_idempotent", TemplateID: template.ID, VersionNumber: version, SchemaVersion: document.SchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: now}
	transactions.read.templates[serviceTemplateKey(template.ID, version)] = storedVersion
	transactions.store.templateVersions[serviceTemplateKey(template.ID, version)] = storedVersion
	request := CloneTemplateRequest{
		TemplateID: "btpl_idempotent", TemplateVersion: &version,
		ProjectName: "Clone", ProjectDescription: "exact",
		StackJSON: json.RawMessage(`{"runtime":"vue"}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft",
		IdempotencyKey: "clone-key-1",
	}
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	ids := &recordingIDGenerator{values: []string{"bcrec_one", "bcrec_token", "project_clone", "bdoc_clone", "bpage_clone", "bnode_clone_1", "bnode_clone_2", "bnode_clone_3", "bnode_clone_4", "bcrec_replay", "bcrec_replay_token"}}
	service := mustService(t, transactions, ids, DefaultLimits())
	return transactions, service, request
}
