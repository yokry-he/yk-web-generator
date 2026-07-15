package builderapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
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
		{ErrValidation, "validation_failed"},
		{fmt.Errorf("validation context: %w", ErrValidation), "validation_failed"},
		{ErrPersistenceUnavailable, "persistence_unavailable"},
		{fmt.Errorf("persistence context: %w", ErrPersistenceUnavailable), "persistence_unavailable"},
		{ErrCommandScope, "command_scope_invalid"},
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
	if ErrCommandScope != ErrCommandScopeInvalid || !errors.Is(fmt.Errorf("scope: %w", ErrCommandScope), ErrCommandScopeInvalid) {
		t.Fatal("command scope aliases must be the same sentinel and survive wrapping")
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

func TestCommandBatchClonePreservesNilAndEmptyCommands(t *testing.T) {
	tests := []struct {
		name     string
		commands []builder.Command
		wantNil  bool
	}{
		{name: "nil", commands: nil, wantNil: true},
		{name: "empty", commands: []builder.Command{}, wantNil: false},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			clone, err := (CommandBatch{Commands: test.commands}).Clone()
			if err != nil {
				t.Fatal(err)
			}
			if (clone.Commands == nil) != test.wantNil || len(clone.Commands) != 0 {
				t.Fatalf("Commands = %#v, want nil=%v", clone.Commands, test.wantNil)
			}
		})
	}
}

func TestStoredDocumentCloneRejectsAggregateWideNodeAliases(t *testing.T) {
	tests := []struct {
		name string
		edit func(*builder.Document)
	}{
		{
			name: "across pages",
			edit: func(document *builder.Document) {
				page := document.Pages[0]
				page.ID = "page-shared-root"
				page.Key = "shared-root"
				page.RoutePath = "/shared-root"
				document.Pages = append(document.Pages, page)
			},
		},
		{
			name: "across child slots",
			edit: func(document *builder.Document) {
				child := document.Pages[0].Root.Children["default"][0]
				document.Pages[0].Root.Children["secondary"] = []*builder.Node{child}
			},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			document := builder.FixtureDocument()
			test.edit(&document)
			_, err := (StoredDocument{Document: document}).Clone()
			if !errors.Is(err, ErrInvalidArgument) || !containsAll(err.Error(), "pages") {
				t.Fatalf("aggregate node alias error = %v", err)
			}
		})
	}
}

func TestStoredDocumentCloneRejectsAggregateWideDynamicAliases(t *testing.T) {
	shared := map[string]any{"value": "shared"}
	document := builder.FixtureDocument()
	document.DataSources["shared"] = shared
	document.Pages[0].Root.Props["shared"] = shared
	_, err := (StoredDocument{Document: document}).Clone()
	if !errors.Is(err, ErrInvalidArgument) || !containsAll(err.Error(), "dataSources", "pages") {
		t.Fatalf("aggregate dynamic alias error = %v", err)
	}
}

func TestStoredDocumentCloneAllowsIndependentEqualValuesAndPreservesEmptyContainers(t *testing.T) {
	document := builder.FixtureDocument()
	document.DataSources["first"] = map[string]any{"items": []any{"equal"}}
	document.Pages[0].Root.Props["second"] = map[string]any{"items": []any{"equal"}}
	document.Pages[0].Root.Children["nil"] = nil
	document.Pages[0].Root.Children["empty"] = []*builder.Node{}
	clone, err := (StoredDocument{Document: document}).Clone()
	if err != nil {
		t.Fatal(err)
	}
	if clone.Document.Pages[0].Root.Children["nil"] != nil || clone.Document.Pages[0].Root.Children["empty"] == nil {
		t.Fatalf("children nil/empty semantics changed: %#v", clone.Document.Pages[0].Root.Children)
	}
}

func TestCommandBatchCloneRejectsAggregateWideAliasesAndCycles(t *testing.T) {
	type namedMap map[string]any
	type namedSlice []any
	newNode := func(id string) *builder.Node {
		return &builder.Node{ID: id, Props: map[string]any{}, Styles: map[string]builder.ResponsiveValue{}, Responsive: map[string]builder.ResponsiveValue{}, Effects: []builder.EffectConfig{}, Bindings: map[string]builder.DataBinding{}, Children: map[string][]*builder.Node{}}
	}
	tests := []struct {
		name  string
		batch func() CommandBatch
		paths []string
	}{
		{
			name: "node and wrapper share node",
			batch: func() CommandBatch {
				node := newNode("shared-node")
				return CommandBatch{Commands: []builder.Command{{Node: node, Wrapper: node}}}
			},
			paths: []string{"commands[0].node", "commands[0].wrapper"},
		},
		{
			name: "node and document share node",
			batch: func() CommandBatch {
				document := builder.FixtureDocument()
				node := document.Pages[0].Root
				return CommandBatch{Commands: []builder.Command{{Node: node, Document: &document}}}
			},
			paths: []string{"commands[0].node", "commands[0].document.pages"},
		},
		{
			name: "map across commands",
			batch: func() CommandBatch {
				shared := map[string]any{"value": true}
				return CommandBatch{Commands: []builder.Command{{Patch: shared}, {Props: shared}}}
			},
			paths: []string{"commands[0].patch", "commands[1].props"},
		},
		{
			name: "slice across command fields",
			batch: func() CommandBatch {
				shared := []any{"value"}
				return CommandBatch{Commands: []builder.Command{{Patch: map[string]any{"shared": shared}, Props: map[string]any{"shared": shared}}}}
			},
			paths: []string{"commands[0].patch", "commands[0].props"},
		},
		{
			name: "dynamic cycle",
			batch: func() CommandBatch {
				cycle := map[string]any{}
				cycle["self"] = cycle
				return CommandBatch{Commands: []builder.Command{{Patch: cycle}}}
			},
			paths: []string{"commands[0].patch", "self"},
		},
		{
			name: "named and unnamed map views share identity",
			batch: func() CommandBatch {
				shared := namedMap{"value": true}
				return CommandBatch{Commands: []builder.Command{{Patch: map[string]any(shared), Value: shared}}}
			},
			paths: []string{"commands[0].patch", "commands[0].value"},
		},
		{
			name: "named and unnamed slice views share identity",
			batch: func() CommandBatch {
				shared := namedSlice{"value"}
				return CommandBatch{Commands: []builder.Command{{Patch: map[string]any{"shared": []any(shared)}, Value: shared}}}
			},
			paths: []string{"commands[0].patch", "commands[0].value"},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, err := test.batch().Clone()
			if !errors.Is(err, ErrInvalidArgument) || !containsAll(err.Error(), test.paths...) {
				t.Fatalf("aggregate alias/cycle error = %v", err)
			}
		})
	}
}

func TestCommandBatchCloneAllowsIndependentEqualDynamicValues(t *testing.T) {
	batch := CommandBatch{Commands: []builder.Command{
		{Patch: map[string]any{"items": []any{"equal"}}},
		{Props: map[string]any{"items": []any{"equal"}}},
	}}
	if _, err := batch.Clone(); err != nil {
		t.Fatal(err)
	}
}

func TestCommandBatchCloneRejectsSharedEmptyMapsAndSafelyHandlesEmptySlices(t *testing.T) {
	sharedMap := map[string]any{}
	sharedSlice := []any{}
	batch := CommandBatch{Commands: []builder.Command{{
		Patch: map[string]any{"map": sharedMap, "slice": sharedSlice},
		Props: map[string]any{"map": sharedMap, "slice": sharedSlice},
	}}}
	if _, err := batch.Clone(); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("shared empty map must be rejected: %v", err)
	}

	batch.Commands[0].Props = map[string]any{"slice": sharedSlice}
	batch.Commands[0].Patch = map[string]any{"slice": sharedSlice}
	if _, err := batch.Clone(); err != nil {
		t.Fatalf("zero-capacity empty slices must be handled safely: %v", err)
	}
}

func TestClonePreservesNilAndEmptySlices(t *testing.T) {
	tests := []struct {
		name    string
		clone   func() (nilSlice bool, length int, err error)
		wantNil bool
	}{
		{
			name: "document asset ids nil",
			clone: func() (bool, int, error) {
				document := builder.FixtureDocument()
				document.AssetIDs = nil
				clone, err := (StoredDocument{Document: document}).Clone()
				return clone.Document.AssetIDs == nil, len(clone.Document.AssetIDs), err
			},
			wantNil: true,
		},
		{
			name: "document asset ids empty",
			clone: func() (bool, int, error) {
				document := builder.FixtureDocument()
				document.AssetIDs = []string{}
				clone, err := (StoredDocument{Document: document}).Clone()
				return clone.Document.AssetIDs == nil, len(clone.Document.AssetIDs), err
			},
		},
		{
			name: "node effects nil",
			clone: func() (bool, int, error) {
				node := &builder.Node{Effects: nil}
				clone, err := (CommandBatch{Commands: []builder.Command{{Node: node}}}).Clone()
				return clone.Commands[0].Node.Effects == nil, len(clone.Commands[0].Node.Effects), err
			},
			wantNil: true,
		},
		{
			name: "node effects empty",
			clone: func() (bool, int, error) {
				node := &builder.Node{Effects: []builder.EffectConfig{}}
				clone, err := (CommandBatch{Commands: []builder.Command{{Node: node}}}).Clone()
				return clone.Commands[0].Node.Effects == nil, len(clone.Commands[0].Node.Effects), err
			},
		},
		{
			name: "command node ids nil",
			clone: func() (bool, int, error) {
				clone, err := (CommandBatch{Commands: []builder.Command{{NodeIDs: nil}}}).Clone()
				return clone.Commands[0].NodeIDs == nil, len(clone.Commands[0].NodeIDs), err
			},
			wantNil: true,
		},
		{
			name: "command node ids empty",
			clone: func() (bool, int, error) {
				clone, err := (CommandBatch{Commands: []builder.Command{{NodeIDs: []string{}}}}).Clone()
				return clone.Commands[0].NodeIDs == nil, len(clone.Commands[0].NodeIDs), err
			},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			nilSlice, length, err := test.clone()
			if err != nil {
				t.Fatal(err)
			}
			if nilSlice != test.wantNil || length != 0 {
				t.Fatalf("clone nil=%v len=%d, want nil=%v len=0", nilSlice, length, test.wantNil)
			}
		})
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

func TestStoredTemplateVersionCloneIncludesJoinedTemplateSnapshot(t *testing.T) {
	currentVersion := uint64(7)
	version := StoredTemplateVersion{
		Template: TemplateSummary{
			ID: "template-1", TemplatePackageID: "personal-site", OwnerID: "actor-1",
			Kind: TemplatePersonal, Status: TemplatePublished, Name: "Portfolio", Slug: "portfolio",
			CurrentVersionNumber: &currentVersion,
		},
		ID: "template-version-7", TemplateID: "template-1", VersionNumber: 7,
		DocumentJSON: json.RawMessage(`{"schemaVersion":1}`),
	}
	clone := version.Clone()
	if clone.Template.ID != version.TemplateID || clone.Template.TemplatePackageID != "personal-site" || clone.Template.OwnerID != "actor-1" || clone.Template.Kind != TemplatePersonal || clone.Template.Status != TemplatePublished || clone.Template.Name != "Portfolio" || clone.Template.Slug != "portfolio" || clone.Template.CurrentVersionNumber == nil || *clone.Template.CurrentVersionNumber != 7 {
		t.Fatalf("joined template snapshot lost fields: %+v", clone.Template)
	}
	*clone.Template.CurrentVersionNumber = 8
	clone.DocumentJSON[2] = 'X'
	if *version.Template.CurrentVersionNumber != 7 || string(version.DocumentJSON) != `{"schemaVersion":1}` {
		t.Fatal("StoredTemplateVersion clone shares joined metadata or snapshot bytes")
	}
}

func containsAll(value string, parts ...string) bool {
	for _, part := range parts {
		if !strings.Contains(value, part) {
			return false
		}
	}
	return true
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
	_ ReadStore        = readStoreFake{}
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
func (transactionsFake) ReadStore() ReadStore { return readStoreFake{} }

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
