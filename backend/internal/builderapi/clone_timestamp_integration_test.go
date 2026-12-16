package builderapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

func TestCloneTemplateRealNanosecondClockCommitsAndReturnsExactReplay(t *testing.T) {
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(payload)
	versionNumber := uint64(1)
	templateTime := time.Date(2026, 7, 15, 0, 0, 0, 0, time.UTC)
	template := builderapp.StoredTemplateVersion{
		Template: builderapp.TemplateSummary{ID: "btpl_api_clock", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: builderapp.TemplateOfficial, Name: "Clock", Slug: "clock", Status: builderapp.TemplatePublished, CurrentVersionNumber: &versionNumber, CreatedAt: templateTime, UpdatedAt: templateTime},
		ID:       "btplv_api_clock", TemplateID: "btpl_api_clock", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: versionNumber, SchemaVersion: builder.CurrentSchemaVersion,
		DocumentJSON: payload, ContentSHA256: hex.EncodeToString(digest[:]), CreatedAt: templateTime,
	}
	state := &cloneTimestampState{template: template, receipts: map[string]builderapp.CreationReceipt{}, projects: map[string]builderapp.StoredProject{}, documents: map[string]builderapp.StoredDocument{}}
	transactions := &cloneTimestampTransactions{state: state}
	ids := &cloneTimestampIDs{values: []string{"bcrec_api_clock", "bcrec_api_clock_token", "project_api_clock", "bdoc_api_clock", "bpage_api_clock", "bnode_api_clock_1", "bnode_api_clock_2", "bnode_api_clock_3", "bnode_api_clock_4", "bcrec_api_replay", "bcrec_api_replay_token"}}
	service, err := builderapp.NewService(transactions, cloneTimestampRealClock{}, ids, cloneTimestampRegistry{}, cloneTimestampAudit{}, builderapp.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	handler := newTestHandler(t, service, "builder.edit")
	call := func() responseSnapshot {
		response := perform(handler, http.MethodPost, "/api/builder/templates/btpl_api_clock/clone", `{"versionNumber":1,"projectName":"Clock clone"}`, map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "clone-clock"})
		return responseSnapshot{status: response.Code, body: response.Body.String(), etag: response.Header().Get("ETag")}
	}

	first := call()
	if first.status != http.StatusCreated {
		t.Fatalf("clone returned status=%d body=%s after committed transactions=%d projects=%d documents=%d receipts=%d", first.status, first.body, transactions.commits, len(state.projects), len(state.documents), len(state.receipts))
	}
	replay := call()
	if replay != first {
		t.Fatalf("first=%#v replay=%#v", first, replay)
	}
	if transactions.commits != 3 || len(state.projects) != 1 || len(state.documents) != 1 || len(state.receipts) != 1 {
		t.Fatalf("exact replay changed committed state: commits=%d projects=%d documents=%d receipts=%d", transactions.commits, len(state.projects), len(state.documents), len(state.receipts))
	}
}

type responseSnapshot struct {
	status     int
	body, etag string
}

type cloneTimestampState struct {
	template  builderapp.StoredTemplateVersion
	receipts  map[string]builderapp.CreationReceipt
	projects  map[string]builderapp.StoredProject
	documents map[string]builderapp.StoredDocument
}

type cloneTimestampTransactions struct {
	state   *cloneTimestampState
	commits int
}

func (transactions *cloneTimestampTransactions) WithinTransaction(ctx context.Context, callback func(builderapp.Store) error) error {
	if err := callback(&cloneTimestampStore{state: transactions.state}); err != nil {
		return err
	}
	transactions.commits++
	return nil
}
func (transactions *cloneTimestampTransactions) ReadStore() builderapp.ReadStore {
	return cloneTimestampReadStore{state: transactions.state}
}

type cloneTimestampStoreDefaults struct{}

func (cloneTimestampStoreDefaults) GetProject(context.Context, string, builderapp.LockMode) (builderapp.StoredProject, error) {
	return builderapp.StoredProject{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) CreateProject(context.Context, builderapp.StoredProject) error {
	return fmt.Errorf("unexpected CreateProject")
}
func (cloneTimestampStoreDefaults) GetDocument(context.Context, string, builderapp.LockMode) (builderapp.StoredDocument, error) {
	return builderapp.StoredDocument{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) CreateDocument(context.Context, builderapp.StoredDocument) error {
	return fmt.Errorf("unexpected CreateDocument")
}
func (cloneTimestampStoreDefaults) SaveDocument(context.Context, builderapp.StoredDocument, builderapp.SaveSet) error {
	return fmt.Errorf("unexpected SaveDocument")
}
func (cloneTimestampStoreDefaults) ReserveReceipt(context.Context, builderapp.ReceiptReservation) (builderapp.ReceiptReservationResult, error) {
	return builderapp.ReceiptReservationResult{}, fmt.Errorf("unexpected ReserveReceipt")
}
func (cloneTimestampStoreDefaults) LockReceipt(context.Context, string, string) (builderapp.CommandReceipt, error) {
	return builderapp.CommandReceipt{}, fmt.Errorf("unexpected LockReceipt")
}
func (cloneTimestampStoreDefaults) CompleteReceipt(context.Context, builderapp.CommandReceipt) error {
	return fmt.Errorf("unexpected CompleteReceipt")
}
func (cloneTimestampStoreDefaults) ReserveCreationReceipt(context.Context, builderapp.CreationReceiptReservation) (builderapp.CreationReceiptReservationResult, error) {
	return builderapp.CreationReceiptReservationResult{}, fmt.Errorf("unexpected ReserveCreationReceipt")
}
func (cloneTimestampStoreDefaults) LockCreationReceipt(context.Context, string, string, string) (builderapp.CreationReceipt, error) {
	return builderapp.CreationReceipt{}, fmt.Errorf("unexpected LockCreationReceipt")
}
func (cloneTimestampStoreDefaults) CompleteCreationReceipt(context.Context, builderapp.CreationReceipt) error {
	return fmt.Errorf("unexpected CompleteCreationReceipt")
}
func (cloneTimestampStoreDefaults) CreateVersion(context.Context, builderapp.StoredVersion) error {
	return fmt.Errorf("unexpected CreateVersion")
}
func (cloneTimestampStoreDefaults) ListVersions(context.Context, string, builderapp.PageRequest) ([]builderapp.VersionSummary, error) {
	return nil, fmt.Errorf("unexpected ListVersions")
}
func (cloneTimestampStoreDefaults) GetVersion(context.Context, string, string) (builderapp.StoredVersion, error) {
	return builderapp.StoredVersion{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) GetPublication(context.Context, string) (builderapp.Publication, error) {
	return builderapp.Publication{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) SetPublication(context.Context, string, builderapp.VersionSummary) error {
	return builderapp.ErrInvalidArgument
}
func (cloneTimestampStoreDefaults) GetLatestVersionSummary(context.Context, string) (builderapp.VersionSummary, error) {
	return builderapp.VersionSummary{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) GetVersionByChecksum(context.Context, string, string) (builderapp.StoredVersion, error) {
	return builderapp.StoredVersion{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) CreateTemplateVersion(context.Context, builderapp.StoredTemplate, builderapp.StoredTemplateVersion) error {
	return fmt.Errorf("unexpected CreateTemplateVersion")
}
func (cloneTimestampStoreDefaults) ListTemplates(context.Context, builderapp.TemplateFilter) ([]builderapp.TemplateSummary, error) {
	return nil, fmt.Errorf("unexpected ListTemplates")
}
func (cloneTimestampStoreDefaults) GetTemplateVersion(context.Context, string, *uint64) (builderapp.StoredTemplateVersion, error) {
	return builderapp.StoredTemplateVersion{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) GetTemplateVersionForUpdate(context.Context, string, *uint64) (builderapp.StoredTemplateVersion, error) {
	return builderapp.StoredTemplateVersion{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) GetTemplateVersionByChecksum(context.Context, string, string) (builderapp.StoredTemplateVersion, error) {
	return builderapp.StoredTemplateVersion{}, builderapp.ErrNotFound
}
func (cloneTimestampStoreDefaults) DeleteExpiredReceipts(context.Context, int) (int, error) {
	return 0, fmt.Errorf("unexpected DeleteExpiredReceipts")
}

type cloneTimestampStore struct {
	cloneTimestampStoreDefaults
	state *cloneTimestampState
}

func creationKey(actorID, scope, key string) string { return actorID + "\x00" + scope + "\x00" + key }

func (store *cloneTimestampStore) ReserveCreationReceipt(_ context.Context, reservation builderapp.CreationReceiptReservation) (builderapp.CreationReceiptReservationResult, error) {
	key := creationKey(reservation.ActorID, reservation.OperationScope, reservation.IdempotencyKey)
	if receipt, ok := store.state.receipts[key]; ok {
		if receipt.RequestFingerprint != reservation.RequestFingerprint {
			return builderapp.CreationReceiptReservationResult{}, builderapp.ErrIdempotencyKeyReused
		}
		return builderapp.CreationReceiptReservationResult{Disposition: builderapp.ReceiptReplay, Receipt: receipt.Clone()}, nil
	}
	receipt := builderapp.CreationReceipt{CreationReceiptReservation: reservation, Status: builderapp.ReceiptProcessing}
	store.state.receipts[key] = receipt
	return builderapp.CreationReceiptReservationResult{Disposition: builderapp.ReceiptReserved, Receipt: receipt.Clone()}, nil
}
func (store *cloneTimestampStore) LockCreationReceipt(_ context.Context, actorID, scope, key string) (builderapp.CreationReceipt, error) {
	receipt, ok := store.state.receipts[creationKey(actorID, scope, key)]
	if !ok {
		return builderapp.CreationReceipt{}, builderapp.ErrNotFound
	}
	return receipt.Clone(), nil
}
func (store *cloneTimestampStore) CompleteCreationReceipt(_ context.Context, receipt builderapp.CreationReceipt) error {
	key := creationKey(receipt.ActorID, receipt.OperationScope, receipt.IdempotencyKey)
	receipt.ProcessingToken = ""
	store.state.receipts[key] = receipt.Clone()
	return nil
}
func (store *cloneTimestampStore) GetTemplateVersionForUpdate(_ context.Context, id string, version *uint64) (builderapp.StoredTemplateVersion, error) {
	if version == nil || id != store.state.template.TemplateID || *version != store.state.template.VersionNumber {
		return builderapp.StoredTemplateVersion{}, builderapp.ErrNotFound
	}
	return store.state.template.Clone(), nil
}
func (store *cloneTimestampStore) CreateProject(_ context.Context, project builderapp.StoredProject) error {
	store.state.projects[project.ID] = project.Clone()
	return nil
}
func (store *cloneTimestampStore) CreateDocument(_ context.Context, document builderapp.StoredDocument) error {
	clone, err := document.Clone()
	if err != nil {
		return err
	}
	store.state.documents[document.Document.ID] = clone
	return nil
}

type cloneTimestampReadDefaults struct{}

func (cloneTimestampReadDefaults) GetProject(context.Context, string) (builderapp.StoredProject, error) {
	return builderapp.StoredProject{}, builderapp.ErrNotFound
}
func (cloneTimestampReadDefaults) GetDocumentProject(context.Context, string) (builderapp.DocumentProjectAccess, error) {
	return builderapp.DocumentProjectAccess{}, builderapp.ErrNotFound
}
func (cloneTimestampReadDefaults) GetDocument(context.Context, string) (builderapp.StoredDocument, error) {
	return builderapp.StoredDocument{}, builderapp.ErrNotFound
}
func (cloneTimestampReadDefaults) ListVersions(context.Context, string, builderapp.PageRequest) ([]builderapp.VersionSummary, error) {
	return nil, builderapp.ErrNotFound
}
func (cloneTimestampReadDefaults) GetPublication(context.Context, string) (builderapp.Publication, error) {
	return builderapp.Publication{}, builderapp.ErrNotFound
}
func (cloneTimestampReadDefaults) GetVersion(context.Context, string, string) (builderapp.StoredVersion, error) {
	return builderapp.StoredVersion{}, builderapp.ErrNotFound
}
func (cloneTimestampReadDefaults) ListTemplates(context.Context, builderapp.TemplateFilter) ([]builderapp.TemplateSummary, error) {
	return nil, builderapp.ErrNotFound
}
func (cloneTimestampReadDefaults) GetTemplateVersion(context.Context, string, *uint64) (builderapp.StoredTemplateVersion, error) {
	return builderapp.StoredTemplateVersion{}, builderapp.ErrNotFound
}

type cloneTimestampReadStore struct {
	cloneTimestampReadDefaults
	state *cloneTimestampState
}

func (read cloneTimestampReadStore) GetTemplateVersion(_ context.Context, id string, version *uint64) (builderapp.StoredTemplateVersion, error) {
	if version == nil || id != read.state.template.TemplateID || *version != read.state.template.VersionNumber {
		return builderapp.StoredTemplateVersion{}, builderapp.ErrNotFound
	}
	return read.state.template.Clone(), nil
}

type cloneTimestampRealClock struct{}

func (cloneTimestampRealClock) Now() time.Time {
	now := time.Now().UTC()
	if now.Nanosecond()%1000 == 0 {
		now = now.Add(time.Nanosecond)
	}
	return now
}

type cloneTimestampIDs struct{ values []string }

func (ids *cloneTimestampIDs) NewID(string) (string, error) {
	if len(ids.values) == 0 {
		return "", fmt.Errorf("no test IDs left")
	}
	value := ids.values[0]
	ids.values = ids.values[1:]
	return value, nil
}

type cloneTimestampRegistry struct{}

func (cloneTimestampRegistry) RegistryFor(packageID, packageVersion string) (*builder.Registry, error) {
	if packageID != "personal-site" || packageVersion != "1.0.0" {
		return nil, builderapp.ErrTemplatePackageUnsupported
	}
	return builder.FixtureRegistry(), nil
}

type cloneTimestampAudit struct{}

func (cloneTimestampAudit) Record(context.Context, builderapp.AuditEvent) error { return nil }

func (*cloneTimestampStore) GetPackageAsset(context.Context, string) (builderapp.PackageAssetRecord, error) {
	return builderapp.PackageAssetRecord{}, builderapp.ErrNotFound
}

func (*cloneTimestampStore) CreatePackageAsset(context.Context, builderapp.PackageAssetRecord) error {
	return builderapp.ErrInvalidArgument
}

var _ builderapp.Transactions = (*cloneTimestampTransactions)(nil)
var _ builderapp.Store = (*cloneTimestampStore)(nil)
var _ builderapp.ReadStore = cloneTimestampReadStore{}

func (cloneTimestampReadDefaults) ListSiteProjects(context.Context, string, builderapp.PageRequest) ([]builderapp.SiteProject, error) {
	return nil, builderapp.ErrInvalidArgument
}
