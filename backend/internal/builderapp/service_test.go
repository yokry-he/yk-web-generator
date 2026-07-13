package builderapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
)

func TestDefaultLimitsMatchPublishedContract(t *testing.T) {
	limits := DefaultLimits()
	if limits.MaxCommands != 100 || limits.MaxPages != 32 || limits.MaxBodyBytes != 2<<20 {
		t.Fatalf("unexpected request limits: %+v", limits)
	}
	if limits.MaxPageJSONBytes != 2<<20 || limits.MaxSnapshotJSONBytes != 10<<20 {
		t.Fatalf("unexpected persistence limits: %+v", limits)
	}
	if limits.DefaultPageSize != 20 || limits.MaxPageSize != 100 {
		t.Fatalf("unexpected pagination limits: %+v", limits)
	}
	if limits.ProcessingLease != 2*time.Minute || limits.ReceiptRetention != 24*time.Hour {
		t.Fatalf("unexpected receipt limits: %+v", limits)
	}
}

func TestStableErrorCodesSurviveWrapping(t *testing.T) {
	tests := []struct {
		err  error
		code string
	}{
		{ErrDocumentConflict, "document_revision_conflict"},
		{ErrPageConflict, "page_revision_conflict"},
		{fmt.Errorf("repository context: %w", ErrPageConflict), "page_revision_conflict"},
		{errors.New("unclassified dependency failure"), "internal_error"},
		{nil, ""},
	}
	for _, test := range tests {
		if got := Code(test.err); got != test.code {
			t.Errorf("Code(%v) = %q, want %q", test.err, got, test.code)
		}
	}
	if !errors.Is(fmt.Errorf("write: %w", ErrDocumentConflict), ErrDocumentConflict) {
		t.Fatal("coded sentinel must support errors.Is through wrapping")
	}
}

func TestRevisionConversionsEnforceJavaScriptSafeRange(t *testing.T) {
	for _, storage := range []uint64{0, MaxJavaScriptSafeInteger} {
		builderRevision, err := BuilderRevision(storage)
		if err != nil {
			t.Fatalf("BuilderRevision(%d): %v", storage, err)
		}
		roundTrip, err := StorageRevision(builderRevision)
		if err != nil || roundTrip != storage {
			t.Fatalf("round trip %d = %d, %v", storage, roundTrip, err)
		}
	}
	if _, err := BuilderRevision(MaxJavaScriptSafeInteger + 1); !errors.Is(err, ErrRevisionOutOfRange) {
		t.Fatalf("unsafe storage revision error = %v", err)
	}
	if _, err := StorageRevision(-1); !errors.Is(err, ErrRevisionOutOfRange) {
		t.Fatalf("negative builder revision error = %v", err)
	}
}

func TestActorOwnsPermissionSet(t *testing.T) {
	permissions := []string{"builder:read"}
	actor := NewActor("actor-1", permissions)
	permissions[0] = "builder:admin"
	if !actor.HasPermission("builder:read") || actor.HasPermission("builder:admin") {
		t.Fatal("actor permissions changed through constructor input")
	}
	clone := actor.Clone()
	if clone.ID != actor.ID || !clone.HasPermission("builder:read") {
		t.Fatalf("unexpected actor clone: %+v", clone)
	}
}

func TestCrossLayerRecordsReturnIndependentClones(t *testing.T) {
	doc := builder.FixtureDocument()
	stored := StoredDocument{
		Document:      doc,
		PageRevisions: map[string]uint64{doc.Pages[0].ID: 3},
	}
	storedClone, err := stored.Clone()
	if err != nil {
		t.Fatal(err)
	}
	if stored.Document.AssetIDs == nil || storedClone.Document.AssetIDs == nil {
		t.Fatal("StoredDocument clone must preserve non-nil empty arrays")
	}
	if stored.Document.Pages[0].Root.Effects == nil || storedClone.Document.Pages[0].Root.Effects == nil {
		t.Fatal("StoredDocument clone must preserve non-nil empty node arrays")
	}
	storedClone.Document.DataSources["mutated"] = true
	storedClone.Document.Pages[0].Root.Props["mutated"] = true
	storedClone.PageRevisions[doc.Pages[0].ID] = 99
	if _, ok := stored.Document.DataSources["mutated"]; ok {
		t.Fatal("StoredDocument clone shares document maps")
	}
	if _, ok := stored.Document.Pages[0].Root.Props["mutated"]; ok {
		t.Fatal("StoredDocument clone shares node maps")
	}
	if stored.PageRevisions[doc.Pages[0].ID] != 3 {
		t.Fatal("StoredDocument clone shares page revisions")
	}

	result := CommandBatchResult{
		Document: func() builder.Document {
			withAsset := doc
			withAsset.AssetIDs = []string{"asset-1"}
			return withAsset
		}(),
		Revision:      4,
		PageRevisions: map[string]uint64{doc.Pages[0].ID: 4},
		Response: ResponseRecord{
			Outcome:   ResponseSucceeded,
			ErrorCode: "",
			ETag:      "builder-doc-r4",
			JSON:      json.RawMessage(`{"ok":true}`),
		},
	}
	resultClone, err := result.Clone()
	if err != nil {
		t.Fatal(err)
	}
	resultClone.Document.AssetIDs[0] = "changed"
	resultClone.PageRevisions[doc.Pages[0].ID] = 10
	resultClone.Response.JSON[2] = 'X'
	if result.Document.AssetIDs[0] == "changed" || result.PageRevisions[doc.Pages[0].ID] != 4 || resultClone.Response.ErrorCode != "" || string(result.Response.JSON) != `{"ok":true}` {
		t.Fatal("CommandBatchResult clone shares mutable state")
	}

	completedAt := time.Now().UTC()
	receipt := CommandReceipt{
		RequestJSON:  json.RawMessage(`{"commands":[]}`),
		ResponseJSON: json.RawMessage(`{"revision":4}`),
		CompletedAt:  &completedAt,
	}
	receiptClone := receipt.Clone()
	receiptClone.RequestJSON[2] = 'X'
	receiptClone.ResponseJSON[2] = 'Y'
	*receiptClone.CompletedAt = receiptClone.CompletedAt.Add(time.Hour)
	if string(receipt.RequestJSON) != `{"commands":[]}` || string(receipt.ResponseJSON) != `{"revision":4}` || !receipt.CompletedAt.Equal(completedAt) {
		t.Fatal("CommandReceipt clone shares mutable state")
	}
}

func TestCommandBatchClonePreservesAndOwnsCommands(t *testing.T) {
	basePageRevision := uint64(2)
	batch := CommandBatch{
		BasePageRevision: &basePageRevision,
		Commands: []builder.Command{{
			Type:   builder.CommandUpdateProps,
			NodeID: "hero-main",
			Patch:  map[string]any{"heading": "Original"},
		}},
	}
	clone, err := batch.Clone()
	if err != nil {
		t.Fatal(err)
	}
	if len(clone.Commands) != 1 || clone.Commands[0].Type != builder.CommandUpdateProps || clone.Commands[0].NodeID != "hero-main" {
		t.Fatalf("clone lost command fields: %+v", clone.Commands)
	}
	clone.Commands[0].Patch["heading"] = "Changed"
	*clone.BasePageRevision = 3
	if batch.Commands[0].Patch["heading"] != "Original" || *batch.BasePageRevision != 2 {
		t.Fatal("CommandBatch clone shares mutable command state")
	}
}

func TestStoredDocumentCloneRejectsSharedNodeGraphs(t *testing.T) {
	document := builder.FixtureDocument()
	children := document.Pages[0].Root.Children["default"]
	document.Pages[0].Root.Children["default"] = append(children, children[0])
	if _, err := (StoredDocument{Document: document}).Clone(); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("shared node graph error = %v", err)
	}
}

func TestAuditEventCloneOwnsMetadata(t *testing.T) {
	event := AuditEvent{Metadata: map[string]string{"revision": "4"}}
	clone := event.Clone()
	if clone.Metadata["revision"] != "4" {
		t.Fatal("audit event clone lost metadata")
	}
	clone.Metadata["revision"] = "5"
	if event.Metadata["revision"] != "4" {
		t.Fatal("audit event clone shares metadata")
	}
}

func TestRegistryProviderContractReturnsSeparateRegistries(t *testing.T) {
	var provider RegistryProvider = registryProviderFake{}
	first, err := provider.RegistryFor("personal-site")
	if err != nil {
		t.Fatal(err)
	}
	if err := first.Register(builder.ComponentDescriptor{
		Type: "test.extra", Version: 1, NodeKind: builder.NodeComponent,
		AllowedParents: []string{}, Slots: map[string]builder.SlotDescriptor{}, DefaultProps: map[string]any{},
	}); err != nil {
		t.Fatal(err)
	}
	second, err := provider.RegistryFor("personal-site")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := second.Get("test.extra", 1); ok {
		t.Fatal("mutating one registry result affected a later result")
	}
}

func TestLockModeRejectsUnknownValues(t *testing.T) {
	if !LockNone.Valid() || !LockUpdate.Valid() {
		t.Fatal("declared lock modes must be valid")
	}
	if LockMode(99).Valid() {
		t.Fatal("unknown lock mode must be invalid")
	}
}

// These assignments intentionally compile every application port against a
// minimal fake. Future signature drift therefore fails in this small package.
var (
	_ Store            = storeFake{}
	_ Transactions     = transactionsFake{}
	_ Clock            = clockFake{}
	_ IDGenerator      = idGeneratorFake{}
	_ RegistryProvider = registryProviderFake{}
	_ AuditSink        = auditSinkFake{}
)

type storeFake struct{}

func (storeFake) GetProject(context.Context, string, LockMode) (StoredProject, error) {
	return StoredProject{}, nil
}
func (storeFake) CreateProject(context.Context, StoredProject) error { return nil }
func (storeFake) GetDocument(context.Context, string, LockMode) (StoredDocument, error) {
	return StoredDocument{}, nil
}
func (storeFake) CreateDocument(context.Context, StoredDocument) error        { return nil }
func (storeFake) SaveDocument(context.Context, StoredDocument, SaveSet) error { return nil }
func (storeFake) ReserveReceipt(context.Context, ReceiptReservation) (ReceiptReservationResult, error) {
	return ReceiptReservationResult{}, nil
}
func (storeFake) LockReceipt(context.Context, string, string) (CommandReceipt, error) {
	return CommandReceipt{}, nil
}
func (storeFake) CompleteReceipt(context.Context, CommandReceipt) error { return nil }
func (storeFake) CreateVersion(context.Context, StoredVersion) error    { return nil }
func (storeFake) ListVersions(context.Context, string, PageRequest) ([]VersionSummary, error) {
	return nil, nil
}
func (storeFake) GetVersion(context.Context, string, string) (StoredVersion, error) {
	return StoredVersion{}, nil
}
func (storeFake) CreateTemplateVersion(context.Context, StoredTemplate, StoredTemplateVersion) error {
	return nil
}
func (storeFake) ListTemplates(context.Context, TemplateFilter) ([]TemplateSummary, error) {
	return nil, nil
}
func (storeFake) GetTemplateVersion(context.Context, string, *uint64) (StoredTemplateVersion, error) {
	return StoredTemplateVersion{}, nil
}
func (storeFake) DeleteExpiredReceipts(context.Context, time.Time, int) (int, error) {
	return 0, nil
}

type transactionsFake struct{}

func (transactionsFake) WithinTransaction(ctx context.Context, fn func(Store) error) error {
	return fn(storeFake{})
}
func (transactionsFake) ReadStore() Store { return storeFake{} }

type clockFake struct{}

func (clockFake) Now() time.Time { return time.Unix(0, 0).UTC() }

type idGeneratorFake struct{}

func (idGeneratorFake) NewID(string) (string, error) { return "id", nil }

type registryProviderFake struct{}

func (registryProviderFake) RegistryFor(packageID string) (*builder.Registry, error) {
	if packageID != "personal-site" {
		return nil, ErrTemplatePackageUnsupported
	}
	return builder.FixtureRegistry(), nil
}

type auditSinkFake struct{}

func (auditSinkFake) Record(context.Context, AuditEvent) error { return nil }
