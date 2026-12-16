package builderapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
)

const testTemplatePackageVersion = "1.0.0"

func TestDefaultLimitsMatchPublishedContract(t *testing.T) {
	limits := DefaultLimits()
	if limits.MaxCommands != 100 || limits.MaxPages != 32 || limits.MaxBodyBytes != 2<<20 {
		t.Fatalf("unexpected request limits: %+v", limits)
	}
	if limits.MaxPageJSONBytes != 2<<20 || limits.MaxSnapshotJSONBytes != 10<<20 {
		t.Fatalf("unexpected persistence limits: %+v", limits)
	}
	if limits.MaxCreationResponseJSONBytes != 12<<20 {
		t.Fatalf("unexpected creation response limit: %+v", limits)
	}
	if limits.DefaultPageSize != 20 || limits.MaxPageSize != 100 {
		t.Fatalf("unexpected pagination limits: %+v", limits)
	}
	if limits.ProcessingLease != 2*time.Minute || limits.ReceiptRetention != 24*time.Hour {
		t.Fatalf("unexpected receipt limits: %+v", limits)
	}
}

func TestNewServiceRequiresBudgetLargeEnoughForEveryStableCloneFailure(t *testing.T) {
	maxRequestID := maxCloneRequestIDForBudget()
	minimum, err := MinimumCreationResponseJSONBytes()
	if err != nil {
		t.Fatal(err)
	}
	observedMaximum := 0
	for _, candidate := range stableTemplateCloneErrors() {
		response, err := canonicalCloneFailureResponse(candidate, maxRequestID, DefaultLimits().MaxCreationResponseJSONBytes)
		if err != nil {
			t.Fatalf("canonical failure %s: %v", Code(candidate), err)
		}
		var envelope cloneFailureEnvelope
		if err := json.Unmarshal(response.JSON, &envelope); err != nil || envelope.Error.Code != Code(candidate) || envelope.Error.Message != candidate.Error() || envelope.Error.RequestID != maxRequestID {
			t.Fatalf("stable failure %s response=%s err=%v", Code(candidate), response.JSON, err)
		}
		if len(response.JSON) > observedMaximum {
			observedMaximum = len(response.JSON)
		}
	}
	if minimum != observedMaximum || len(maxRequestID) != MaxCloneRequestIDBytes {
		t.Fatalf("dynamic minimum=%d observed=%d requestIDBytes=%d", minimum, observedMaximum, len(maxRequestID))
	}
	transactions := newServiceTransactionsFake()
	for _, test := range []struct {
		name  string
		limit int
		valid bool
	}{{"minimum", minimum, true}, {"below minimum", minimum - 1, false}} {
		t.Run(test.name, func(t *testing.T) {
			limits := DefaultLimits()
			limits.MaxCreationResponseJSONBytes = test.limit
			service, err := NewService(transactions, clockFake{}, &recordingIDGenerator{}, registryProviderFake{}, auditSinkFake{}, limits)
			if test.valid && (err != nil || service == nil) {
				t.Fatalf("minimum creation response budget rejected: service=%v err=%v", service, err)
			}
			if !test.valid && (!errors.Is(err, ErrInvalidArgument) || service != nil) {
				t.Fatalf("below-minimum creation response budget accepted: service=%v err=%v", service, err)
			}
		})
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
			ID: "template-1", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, OwnerID: "actor-1",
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
	first, err := provider.RegistryFor("personal-site", testTemplatePackageVersion)
	if err != nil {
		t.Fatal(err)
	}
	if err := first.Register(builder.ComponentDescriptor{
		Type: "test.extra", Version: 1, NodeKind: builder.NodeComponent,
		AllowedParents: []string{}, Slots: map[string]builder.SlotDescriptor{}, DefaultProps: map[string]any{},
		PropertySchemas: map[string]builder.PropertySchema{}, AllowedEffects: []string{},
		Accessibility: builder.AccessibilityDescriptor{Label: "Test extra"}, PerformanceTier: 1,
	}); err != nil {
		t.Fatal(err)
	}
	second, err := provider.RegistryFor("personal-site", testTemplatePackageVersion)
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

func TestNewServiceRequiresDependenciesAndDefaultsOnlyCompleteZeroLimits(t *testing.T) {
	transactions := newServiceTransactionsFake()
	dependencies := []struct {
		name         string
		transactions Transactions
		clock        Clock
		ids          IDGenerator
		registry     RegistryProvider
		audit        AuditSink
	}{
		{name: "transactions", clock: clockFake{}, ids: &recordingIDGenerator{}, registry: registryProviderFake{}, audit: auditSinkFake{}},
		{name: "clock", transactions: transactions, ids: &recordingIDGenerator{}, registry: registryProviderFake{}, audit: auditSinkFake{}},
		{name: "ids", transactions: transactions, clock: clockFake{}, registry: registryProviderFake{}, audit: auditSinkFake{}},
		{name: "registry", transactions: transactions, clock: clockFake{}, ids: &recordingIDGenerator{}, audit: auditSinkFake{}},
		{name: "audit", transactions: transactions, clock: clockFake{}, ids: &recordingIDGenerator{}, registry: registryProviderFake{}},
	}
	for _, dependency := range dependencies {
		t.Run(dependency.name, func(t *testing.T) {
			if _, err := NewService(dependency.transactions, dependency.clock, dependency.ids, dependency.registry, dependency.audit, Limits{}); !errors.Is(err, ErrInvalidArgument) {
				t.Fatalf("nil %s error = %v", dependency.name, err)
			}
		})
	}
	for _, test := range []struct {
		name string
		read ReadStore
	}{
		{name: "nil read store"},
		{name: "typed nil read store", read: (*serviceReadStoreFake)(nil)},
	} {
		t.Run(test.name, func(t *testing.T) {
			transactions := readStoreTransactionsFake{read: test.read}
			if _, err := NewService(transactions, clockFake{}, &recordingIDGenerator{}, registryProviderFake{}, auditSinkFake{}, Limits{}); !errors.Is(err, ErrInvalidArgument) {
				t.Fatalf("invalid read store error = %v", err)
			}
		})
	}

	service, err := NewService(transactions, clockFake{}, &recordingIDGenerator{}, registryProviderFake{}, auditSinkFake{}, Limits{})
	if err != nil || service.limits != DefaultLimits() {
		t.Fatalf("zero limits were not defaulted: limits=%+v err=%v", service.limits, err)
	}
	partial := Limits{MaxPages: 1}
	service, err = NewService(transactions, clockFake{}, &recordingIDGenerator{}, registryProviderFake{}, auditSinkFake{}, partial)
	if !errors.Is(err, ErrInvalidArgument) || service != nil {
		t.Fatalf("partial limits without a terminal response budget were accepted: service=%v err=%v", service, err)
	}
	for name, mutate := range map[string]func(*Limits){
		"zero creation response": func(limits *Limits) { limits.MaxCreationResponseJSONBytes = 0 },
		"zero lease":             func(limits *Limits) { limits.ProcessingLease = 0 },
		"submicro retention":     func(limits *Limits) { limits.ReceiptRetention = time.Nanosecond },
		"oversized lease":        func(limits *Limits) { limits.ProcessingLease = maxCreationReceiptDuration + time.Microsecond },
	} {
		t.Run(name, func(t *testing.T) {
			limits := DefaultLimits()
			mutate(&limits)
			if service, err := NewService(transactions, clockFake{}, &recordingIDGenerator{}, registryProviderFake{}, auditSinkFake{}, limits); !errors.Is(err, ErrInvalidArgument) || service != nil {
				t.Fatalf("invalid creation receipt duration accepted: service=%v err=%v", service, err)
			}
		})
	}
}

func TestServiceIDGeneratorUsesStablePrefixes(t *testing.T) {
	transactions := newServiceTransactionsFake()
	ids := &recordingIDGenerator{values: []string{"bdoc_one", "bver_one", "btpl_one", "brec_one"}}
	service := mustService(t, transactions, ids, DefaultLimits())
	for _, prefix := range []string{"bdoc_", "bver_", "btpl_", "brec_"} {
		id, err := service.newID(prefix)
		if err != nil || id != prefix+"one" {
			t.Fatalf("newID(%q) = %q, %v", prefix, id, err)
		}
	}
	if _, err := service.newID("invalid_"); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("invalid prefix error = %v", err)
	}
	if diff := fmt.Sprint(ids.prefixes); diff != "[bdoc_ bver_ btpl_ brec_]" {
		t.Fatalf("ID prefixes = %s", diff)
	}
}

func TestServiceIDGeneratorRejectsNonRepositoryIDs(t *testing.T) {
	for name, value := range map[string]string{
		"too long":     "bdoc_" + strings.Repeat("a", 60),
		"space":        "bdoc_bad value",
		"newline":      "bdoc_bad\r\nvalue",
		"wrong prefix": "bver_value",
		"empty suffix": "bdoc_",
	} {
		t.Run(name, func(t *testing.T) {
			service := mustService(t, newServiceTransactionsFake(), &recordingIDGenerator{values: []string{value}}, DefaultLimits())
			if _, err := service.newID(documentIDPrefix); !errors.Is(err, ErrInvalidArgument) {
				t.Fatalf("generated ID %q error = %v", value, err)
			}
		})
	}
}

func TestCreateDocumentPersistsValidatedIndependentClone(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-1"] = StoredProject{ID: "project-1", Name: "Project", CreatedBy: "actor-1"}
	ids := &recordingIDGenerator{values: []string{"bdoc_generated"}}
	service := mustService(t, transactions, ids, DefaultLimits())
	audit := &recordingAuditSink{}
	service.audit = audit
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Revision = "client-id", "other-project", 99
	result, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-1", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &document})
	if err != nil {
		t.Fatal(err)
	}
	assertAuditEvent(t, audit, 1, "builder.document.created", "bdoc_generated")
	if len(ids.prefixes) != 1 || ids.prefixes[0] != "bdoc_" {
		t.Fatalf("document ID prefix = %v", ids.prefixes)
	}
	stored := transactions.store.documents["bdoc_generated"]
	pageID := stored.Document.Pages[0].ID
	if stored.Document.ID != "bdoc_generated" || stored.Document.ProjectID != "project-1" || stored.Document.TemplatePackageID != "personal-site" || stored.Document.Revision != 0 || stored.Revision != 0 || stored.Status != DocumentDraft || stored.CreatedBy != "actor-1" || stored.UpdatedBy != "actor-1" || len(stored.PageRevisions) != len(stored.Document.Pages) || stored.PageRevisions[pageID] != 0 {
		t.Fatalf("stored document was not normalized: %+v", stored)
	}
	document.Pages[0].Title = "request mutation"
	result.Document.Pages[0].Title = "result mutation"
	result.PageRevisions[pageID] = 99
	stored = transactions.store.documents["bdoc_generated"]
	if stored.Document.Pages[0].Title == "request mutation" || stored.Document.Pages[0].Title == "result mutation" || stored.PageRevisions[pageID] != 0 {
		t.Fatal("request or result mutation changed persisted document")
	}
}

func TestCreateDocumentRejectsUnsupportedExactPackageVersion(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-version"] = StoredProject{ID: "project-version", CreatedBy: "actor-1"}
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_version"}}, DefaultLimits())
	document := builder.FixtureDocument()
	document.TemplatePackageVersion = "9.9.9"

	_, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{
		ProjectID: "project-version", TemplatePackageID: "personal-site", TemplatePackageVersion: "9.9.9", InitialDocument: &document,
	})
	if !errors.Is(err, ErrTemplatePackageUnsupported) {
		t.Fatalf("unsupported exact package version error = %v", err)
	}
	if len(transactions.store.documents) != 0 {
		t.Fatal("unsupported exact package version reached persistence")
	}
}

func TestCreateDocumentRejectsMissingProjectOrDuplicateProject(t *testing.T) {
	transactions := newServiceTransactionsFake()
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_missing", "bdoc_duplicate"}}, DefaultLimits())
	document := builder.FixtureDocument()
	request := CreateDocumentRequest{ProjectID: "project-1", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &document}
	if _, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), request); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing project error = %v", err)
	}
	transactions.store.projects["project-1"] = StoredProject{ID: "project-1", CreatedBy: "actor-1"}
	existing := builder.FixtureDocument()
	existing.ID, existing.ProjectID = "bdoc_existing", "project-1"
	transactions.store.documents[existing.ID] = storedDocumentForTest(existing, 0, "actor-1")
	if _, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), request); !errors.Is(err, ErrProjectBuilderExists) {
		t.Fatalf("duplicate project document error = %v", err)
	}
	if len(transactions.store.documents) != 1 {
		t.Fatalf("duplicate create stored a second document: %d", len(transactions.store.documents))
	}
}

func TestGetDocumentRejectsWrongOwner(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID = "bdoc_private", "project-private"
	transactions.store.projects[document.ProjectID] = StoredProject{ID: document.ProjectID, CreatedBy: "actor-a"}
	transactions.store.documents[document.ID] = storedDocumentForTest(document, 0, "actor-a")
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	_, wrongOwnerErr := service.GetDocument(t.Context(), NewActor("actor-b", nil), document.ID)
	_, missingErr := service.GetDocument(t.Context(), NewActor("actor-b", nil), "bdoc_missing")
	if !errors.Is(wrongOwnerErr, ErrNotFound) || !errors.Is(missingErr, ErrNotFound) || Code(wrongOwnerErr) != Code(missingErr) || wrongOwnerErr.Error() != missingErr.Error() {
		t.Fatalf("ownership leaked through not-found behavior: wrong=%v missing=%v", wrongOwnerErr, missingErr)
	}
}

func TestGetDocumentReturnsPageRevisionsAndETagData(t *testing.T) {
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Revision = "bdoc_read", "project-read", 7
	transactions.store.projects[document.ProjectID] = StoredProject{ID: document.ProjectID, CreatedBy: "actor-1"}
	stored := storedDocumentForTest(document, 7, "actor-1")
	stored.PageRevisions[document.Pages[0].ID] = 3
	transactions.store.documents[document.ID] = stored
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	result, err := service.GetDocument(t.Context(), NewActor("actor-1", nil), document.ID)
	if err != nil {
		t.Fatal(err)
	}
	if result.Revision != 7 || result.PageRevisions[document.Pages[0].ID] != 3 || result.ETag != "builder-bdoc_read-r7" {
		t.Fatalf("read result = %+v", result)
	}
	result.Document.Pages[0].Title = "mutated"
	result.PageRevisions[document.Pages[0].ID] = 99
	again := transactions.store.documents[document.ID]
	if again.Document.Pages[0].Title == "mutated" || again.PageRevisions[document.Pages[0].ID] != 3 {
		t.Fatal("read result shares repository state")
	}
	if _, err := service.GetDocument(t.Context(), NewActor("admin", []string{"settings.manage"}), document.ID); err != nil {
		t.Fatalf("admin could not read document: %v", err)
	}
}

func TestGetDocumentAuthorizesProjectionBeforeAggregateDecode(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.read.documentProjects["bdoc_corrupt_private"] = DocumentProjectAccess{DocumentID: "bdoc_corrupt_private", ProjectID: "project-private", ProjectCreatedBy: "owner"}
	transactions.read.documentErrors["bdoc_corrupt_private"] = ErrValidation
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())

	_, unauthorizedErr := service.GetDocument(t.Context(), NewActor("other", nil), "bdoc_corrupt_private")
	_, missingErr := service.GetDocument(t.Context(), NewActor("other", nil), "bdoc_missing")
	if !errors.Is(unauthorizedErr, ErrNotFound) || unauthorizedErr.Error() != missingErr.Error() {
		t.Fatalf("private aggregate corruption leaked: unauthorized=%v missing=%v", unauthorizedErr, missingErr)
	}
	if transactions.read.getDocumentCalls != 0 {
		t.Fatalf("unauthorized read decoded aggregate %d times", transactions.read.getDocumentCalls)
	}
}

func TestGetDocumentFailsClosedWhenDocumentDisappearsAfterProjection(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.read.documentProjects["bdoc_deleted"] = DocumentProjectAccess{DocumentID: "bdoc_deleted", ProjectID: "project-deleted", ProjectCreatedBy: "owner"}
	transactions.read.documentErrors["bdoc_deleted"] = ErrNotFound
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	if _, err := service.GetDocument(t.Context(), NewActor("owner", nil), "bdoc_deleted"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete race error = %v", err)
	}
}

func TestCreateDocumentRejectsMoreThan32PagesAndOversizedPage(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-limit"] = StoredProject{ID: "project-limit", CreatedBy: "actor-1"}
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	tooMany := builder.FixtureDocument()
	tooMany.Pages = make([]builder.Page, 33)
	request := CreateDocumentRequest{ProjectID: "project-limit", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &tooMany}
	if _, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), request); !errors.Is(err, ErrLimitExceeded) {
		t.Fatalf("too many pages error = %v", err)
	}
	if transactions.withinCalls != 0 {
		t.Fatalf("page-count limit entered transaction %d times", transactions.withinCalls)
	}

	oversized := builder.FixtureDocument()
	oversized.Pages[0].Root.Responsive["oversized"] = builder.ResponsiveValue{Base: strings.Repeat("x", DefaultLimits().MaxPageJSONBytes)}
	request.InitialDocument = &oversized
	if _, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), request); !errors.Is(err, ErrLimitExceeded) {
		t.Fatalf("oversized page error = %v", err)
	}
	if transactions.withinCalls != 0 {
		t.Fatalf("page-size limit entered transaction %d times", transactions.withinCalls)
	}
}

func TestCreateDocumentRejectsDuplicateSortOrderBeforeTransaction(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-sort"] = StoredProject{ID: "project-sort", CreatedBy: "actor-1"}
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_sort"}}, DefaultLimits())
	document := builder.FixtureDocument()
	owned, err := cloneBuilderDocument(document)
	if err != nil {
		t.Fatal(err)
	}
	duplicate := owned.Pages[0]
	duplicate.ID = "page_duplicate_sort"
	duplicate.Key = "duplicate-sort"
	duplicate.RoutePath = "/duplicate-sort"
	stack := []*builder.Node{duplicate.Root}
	for len(stack) != 0 {
		node := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		node.ID += "_duplicate_sort"
		for _, children := range node.Children {
			stack = append(stack, children...)
		}
	}
	document.Pages = append(document.Pages, duplicate)

	_, err = service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-sort", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &document})
	if !errors.Is(err, ErrValidation) {
		t.Fatalf("duplicate sort order error = %v", err)
	}
	if transactions.withinCalls != 0 {
		t.Fatalf("duplicate sort order entered transaction %d times", transactions.withinCalls)
	}
}

func TestCreateDocumentPreservesRepositoryConflict(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-conflict"] = StoredProject{ID: "project-conflict", CreatedBy: "actor-1"}
	transactions.store.createErr = ErrRepositoryConflict
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_conflict"}}, DefaultLimits())
	document := builder.FixtureDocument()

	_, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-conflict", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &document})
	if !errors.Is(err, ErrRepositoryConflict) || errors.Is(err, ErrProjectBuilderExists) {
		t.Fatalf("repository conflict was reclassified: %v", err)
	}
}

func TestCreateDocumentRequiresExactlyOneSourceAndNormalizesTemplateReference(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-template"] = StoredProject{ID: "project-template", CreatedBy: "actor-1"}
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Revision = "template-document", "template-project", 8
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	versionNumber := uint64(4)
	transactions.read.templates[serviceTemplateKey("template-1", versionNumber)] = StoredTemplateVersion{Template: TemplateSummary{ID: "template-1", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Status: TemplatePublished}, ID: "template-version-4", TemplateID: "template-1", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: versionNumber, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload}
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_template"}}, DefaultLimits())
	actor := NewActor("actor-1", nil)
	if _, err := service.CreateDocument(t.Context(), actor, CreateDocumentRequest{ProjectID: "project-template", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("missing source error = %v", err)
	}
	if _, err := service.CreateDocument(t.Context(), actor, CreateDocumentRequest{ProjectID: "project-template", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-1", TemplateVersion: &versionNumber, InitialDocument: &document}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("multiple source error = %v", err)
	}
	result, err := service.CreateDocument(t.Context(), actor, CreateDocumentRequest{ProjectID: "project-template", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-1", TemplateVersion: &versionNumber})
	if err != nil {
		t.Fatal(err)
	}
	stored := transactions.store.documents[result.Document.ID]
	if stored.SourceTemplateID != "template-1" || stored.SourceTemplateVersionNumber == nil || *stored.SourceTemplateVersionNumber != versionNumber || stored.Document.ID != "bdoc_template" || stored.Document.ProjectID != "project-template" || stored.Document.TemplatePackageID != "personal-site" || stored.Revision != 0 || stored.Document.Revision != 0 {
		t.Fatalf("template create was not normalized: %+v", stored)
	}
}

func TestCreateDocumentTemplateAuthorizationIsFailClosed(t *testing.T) {
	tests := []struct {
		name    string
		actor   Actor
		kind    TemplateKind
		status  TemplateStatus
		owner   string
		allowed bool
	}{
		{name: "official published", actor: NewActor("reader", nil), kind: TemplateOfficial, status: TemplatePublished, allowed: true},
		{name: "official draft", actor: NewActor("reader", nil), kind: TemplateOfficial, status: TemplateDraft},
		{name: "official archived", actor: NewActor("reader", nil), kind: TemplateOfficial, status: TemplateArchived},
		{name: "personal owner draft", actor: NewActor("owner", nil), kind: TemplatePersonal, status: TemplateDraft, owner: "owner", allowed: true},
		{name: "personal owner published", actor: NewActor("owner", nil), kind: TemplatePersonal, status: TemplatePublished, owner: "owner", allowed: true},
		{name: "personal nonowner", actor: NewActor("reader", nil), kind: TemplatePersonal, status: TemplatePublished, owner: "owner"},
		{name: "personal owner archived", actor: NewActor("owner", nil), kind: TemplatePersonal, status: TemplateArchived, owner: "owner"},
		{name: "admin official draft", actor: NewActor("admin", []string{adminPermission}), kind: TemplateOfficial, status: TemplateDraft, allowed: true},
		{name: "admin personal archived", actor: NewActor("admin", []string{adminPermission}), kind: TemplatePersonal, status: TemplateArchived, owner: "owner", allowed: true},
		{name: "invalid official owner", actor: NewActor("admin", []string{adminPermission}), kind: TemplateOfficial, status: TemplatePublished, owner: "owner"},
		{name: "invalid personal owner", actor: NewActor("admin", []string{adminPermission}), kind: TemplatePersonal, status: TemplatePublished},
		{name: "invalid kind", actor: NewActor("admin", []string{adminPermission}), kind: TemplateKind("invalid"), status: TemplatePublished},
		{name: "invalid status", actor: NewActor("admin", []string{adminPermission}), kind: TemplateOfficial, status: TemplateStatus("invalid")},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			transactions := newServiceTransactionsFake()
			transactions.store.projects["project-auth"] = StoredProject{ID: "project-auth", CreatedBy: test.actor.ID}
			document := builder.FixtureDocument()
			payload, err := json.Marshal(document)
			if err != nil {
				t.Fatal(err)
			}
			version := uint64(1)
			transactions.read.templates[serviceTemplateKey("template-auth", version)] = StoredTemplateVersion{Template: TemplateSummary{ID: "template-auth", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, OwnerID: test.owner, Kind: test.kind, Status: test.status}, ID: "template-version-auth", TemplateID: "template-auth", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: version, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload}
			service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_auth"}}, DefaultLimits())
			_, err = service.CreateDocument(t.Context(), test.actor, CreateDocumentRequest{ProjectID: "project-auth", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-auth", TemplateVersion: &version})
			if test.allowed && err != nil {
				t.Fatalf("allowed template rejected: %v", err)
			}
			if !test.allowed && !errors.Is(err, ErrNotFound) {
				t.Fatalf("hidden template error = %v", err)
			}
		})
	}
}

func TestCreateDocumentHidesInvalidTemplateRepositoryMetadata(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-hidden-template"] = StoredProject{ID: "project-hidden-template", CreatedBy: "actor-1"}
	version := uint64(1)
	transactions.read.templateErrors[serviceTemplateKey("template-hidden", version)] = ErrValidation
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	_, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-hidden-template", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-hidden", TemplateVersion: &version})
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("invalid private template metadata leaked: %v", err)
	}
	if transactions.withinCalls != 0 {
		t.Fatalf("invalid template metadata entered transaction %d times", transactions.withinCalls)
	}
}

func TestCreateDocumentReauthorizesLockedTemplateVersion(t *testing.T) {
	for name, mutate := range map[string]func(*StoredTemplateVersion){
		"archived before transaction": func(version *StoredTemplateVersion) { version.Template.Status = TemplateArchived },
		"snapshot hash changed":       func(version *StoredTemplateVersion) { version.ContentSHA256 = "changed-hash" },
		"version identity changed":    func(version *StoredTemplateVersion) { version.ID = "template-race-v1-replaced" },
	} {
		t.Run(name, func(t *testing.T) {
			transactions := newServiceTransactionsFake()
			transactions.store.projects["project-template-race"] = StoredProject{ID: "project-template-race", CreatedBy: "actor-1"}
			document := builder.FixtureDocument()
			payload, err := json.Marshal(document)
			if err != nil {
				t.Fatal(err)
			}
			versionNumber := uint64(1)
			key := serviceTemplateKey("template-race", versionNumber)
			external := StoredTemplateVersion{Template: TemplateSummary{ID: "template-race", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Status: TemplatePublished}, ID: "template-race-v1", TemplateID: "template-race", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: versionNumber, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: "stable-hash"}
			transactions.read.templates[key] = external
			locked := external.Clone()
			mutate(&locked)
			transactions.store.lockedTemplates[key] = locked
			service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_template_race"}}, DefaultLimits())
			_, err = service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-template-race", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-race", TemplateVersion: &versionNumber})
			if !errors.Is(err, ErrNotFound) {
				t.Fatalf("stale template authorization error = %v", err)
			}
			if transactions.withinCalls != 1 || transactions.store.createCalls != 0 || transactions.store.lockedTemplateCalls != 1 {
				t.Fatalf("transaction calls=%d locked=%d create=%d", transactions.withinCalls, transactions.store.lockedTemplateCalls, transactions.store.createCalls)
			}
		})
	}
}

func TestCreateDocumentPreservesLockedTemplateInfrastructureError(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-template-infra"] = StoredProject{ID: "project-template-infra", CreatedBy: "actor-1"}
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	versionNumber := uint64(1)
	key := serviceTemplateKey("template-infra", versionNumber)
	transactions.read.templates[key] = StoredTemplateVersion{Template: TemplateSummary{ID: "template-infra", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Status: TemplatePublished}, ID: "template-infra-v1", TemplateID: "template-infra", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: versionNumber, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: "stable-hash"}
	transactions.store.lockedTemplateErr = ErrPersistenceUnavailable
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_template_infra"}}, DefaultLimits())
	_, err = service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-template-infra", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-infra", TemplateVersion: &versionNumber})
	if !errors.Is(err, ErrPersistenceUnavailable) || errors.Is(err, ErrNotFound) {
		t.Fatalf("locked template infrastructure error = %v", err)
	}
}

func TestCreateDocumentRemapsTemplatePageIDsPerDocument(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-clone-1"] = StoredProject{ID: "project-clone-1", CreatedBy: "actor-1"}
	transactions.store.projects["project-clone-2"] = StoredProject{ID: "project-clone-2", CreatedBy: "actor-1"}
	document := builder.FixtureDocument()
	originalPageID := document.Pages[0].ID
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	version := uint64(1)
	transactions.read.templates[serviceTemplateKey("template-clone", version)] = StoredTemplateVersion{Template: TemplateSummary{ID: "template-clone", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Status: TemplatePublished}, ID: "template-version-clone", TemplateID: "template-clone", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: version, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload}
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_clone_1", "bdoc_clone_2"}}, DefaultLimits())
	first, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-clone-1", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-clone", TemplateVersion: &version})
	if err != nil {
		t.Fatal(err)
	}
	second, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-clone-2", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-clone", TemplateVersion: &version})
	if err != nil {
		t.Fatal(err)
	}
	firstID, secondID := first.Document.Pages[0].ID, second.Document.Pages[0].ID
	if firstID == originalPageID || secondID == originalPageID || firstID == secondID || !ValidRepositoryID(firstID) || !ValidRepositoryID(secondID) {
		t.Fatalf("template page IDs were not independently remapped: original=%q first=%q second=%q", originalPageID, firstID, secondID)
	}
	if first.PageRevisions[firstID] != 0 || second.PageRevisions[secondID] != 0 {
		t.Fatalf("remapped page revisions = first:%v second:%v", first.PageRevisions, second.PageRevisions)
	}
}

func TestCreateDocumentChecksCanonicalPageSizeAfterTemplateRemap(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-remap-size"] = StoredProject{ID: "project-remap-size", CreatedBy: "actor-1"}
	document := builder.FixtureDocument()
	document.Pages[0].ID = "p"
	pageJSON, err := json.Marshal(document.Pages[0])
	if err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	version := uint64(1)
	transactions.read.templates[serviceTemplateKey("template-remap-size", version)] = StoredTemplateVersion{Template: TemplateSummary{ID: "template-remap-size", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: TemplateOfficial, Status: TemplatePublished}, ID: "template-remap-size-v1", TemplateID: "template-remap-size", TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: version, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: payload, ContentSHA256: "hash-before-remap"}
	limits := DefaultLimits()
	limits.MaxPageJSONBytes = len(pageJSON) + 10
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_remap_size"}}, limits)
	_, err = service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-remap-size", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, TemplateID: "template-remap-size", TemplateVersion: &version})
	if !errors.Is(err, ErrLimitExceeded) {
		t.Fatalf("remapped canonical page size error = %v", err)
	}
	if transactions.withinCalls != 0 {
		t.Fatalf("remapped oversized page entered transaction %d times", transactions.withinCalls)
	}
}

func TestCreateDocumentRejectsPersistentPageBoundsBeforeTransaction(t *testing.T) {
	maxInt32 := int(^uint32(0) >> 1)
	minInt32 := -maxInt32 - 1
	tests := []struct {
		name   string
		mutate func(*builder.Page)
		valid  bool
	}{
		{name: "maximum boundaries", valid: true, mutate: func(page *builder.Page) {
			page.ID = "p" + strings.Repeat("a", 63)
			page.Key = strings.Repeat("界", 190)
			page.Title = strings.Repeat("题", 190)
			page.SortOrder = maxInt32
		}},
		{name: "minimum sort", valid: true, mutate: func(page *builder.Page) { page.SortOrder = minInt32 }},
		{name: "empty id", mutate: func(page *builder.Page) { page.ID = "" }},
		{name: "unstable id", mutate: func(page *builder.Page) { page.ID = "bad/id" }},
		{name: "long id", mutate: func(page *builder.Page) { page.ID = strings.Repeat("a", 65) }},
		{name: "empty key", mutate: func(page *builder.Page) { page.Key = " " }},
		{name: "long key", mutate: func(page *builder.Page) { page.Key = strings.Repeat("k", 191) }},
		{name: "empty title", mutate: func(page *builder.Page) { page.Title = " " }},
		{name: "long title", mutate: func(page *builder.Page) { page.Title = strings.Repeat("t", 191) }},
		{name: "empty route", mutate: func(page *builder.Page) { page.RoutePath = "" }},
		{name: "long route", mutate: func(page *builder.Page) { page.RoutePath = "/" + strings.Repeat("r", 512) }},
		{name: "sort above int32", mutate: func(page *builder.Page) { page.SortOrder = maxInt32 + 1 }},
		{name: "sort below int32", mutate: func(page *builder.Page) { page.SortOrder = minInt32 - 1 }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			transactions := newServiceTransactionsFake()
			transactions.store.projects["project-bounds"] = StoredProject{ID: "project-bounds", CreatedBy: "actor-1"}
			document := builder.FixtureDocument()
			test.mutate(&document.Pages[0])
			service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_bounds"}}, DefaultLimits())
			_, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-bounds", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &document})
			if test.valid && err != nil {
				t.Fatalf("valid boundary rejected: %v", err)
			}
			if !test.valid && !errors.Is(err, ErrValidation) {
				t.Fatalf("invalid page boundary error = %v", err)
			}
			if !test.valid && transactions.withinCalls != 0 {
				t.Fatalf("invalid page boundary entered transaction %d times", transactions.withinCalls)
			}
		})
	}
}

func TestCreateDocumentRejectsInvalidUTF8PageStringsBeforeTransaction(t *testing.T) {
	invalid := string([]byte{0xff})
	for name, mutate := range map[string]func(*builder.Page){
		"id":    func(page *builder.Page) { page.ID = "p" + invalid },
		"key":   func(page *builder.Page) { page.Key = "key" + invalid },
		"title": func(page *builder.Page) { page.Title = "title" + invalid },
		"route": func(page *builder.Page) { page.RoutePath = "/route" + invalid },
	} {
		t.Run(name, func(t *testing.T) {
			transactions := newServiceTransactionsFake()
			transactions.store.projects["project-utf8"] = StoredProject{ID: "project-utf8", CreatedBy: "actor-1"}
			document := builder.FixtureDocument()
			mutate(&document.Pages[0])
			service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_utf8"}}, DefaultLimits())
			_, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-utf8", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &document})
			if !errors.Is(err, ErrValidation) {
				t.Fatalf("invalid UTF-8 %s error = %v", name, err)
			}
			if !strings.Contains(err.Error(), "UTF-8") {
				t.Fatalf("invalid UTF-8 %s was rejected for the wrong reason: %v", name, err)
			}
			if transactions.withinCalls != 0 {
				t.Fatalf("invalid UTF-8 %s entered transaction %d times", name, transactions.withinCalls)
			}
		})
	}
}

func TestValidatePersistentDocumentPagesAcceptsMaximumRouteLength(t *testing.T) {
	document := builder.Document{Pages: []builder.Page{{ID: "page_route_max", Key: "route-max", Title: "Route max", RoutePath: "/" + strings.Repeat("r", 511)}}}
	if err := validatePersistentDocumentPages(document); err != nil {
		t.Fatalf("512-character route rejected: %v", err)
	}
}

func TestCreateDocumentRejectsUnsupportedSchemaBeforeTransaction(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-schema"] = StoredProject{ID: "project-schema", CreatedBy: "actor-1"}
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_schema"}}, DefaultLimits())
	document := builder.FixtureDocument()
	document.SchemaVersion = builder.BuilderSchemaVersion + 1
	_, err := service.CreateDocument(t.Context(), NewActor("actor-1", nil), CreateDocumentRequest{ProjectID: "project-schema", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &document})
	if !errors.Is(err, ErrValidation) {
		t.Fatalf("unsupported schema error = %v", err)
	}
	if transactions.withinCalls != 0 {
		t.Fatalf("unsupported schema entered transaction %d times", transactions.withinCalls)
	}
}

func mustService(t *testing.T, transactions Transactions, ids IDGenerator, limits Limits) *Service {
	t.Helper()
	service, err := NewService(transactions, clockAt{value: time.Date(2026, 7, 15, 8, 0, 0, 0, time.FixedZone("test", 8*60*60))}, ids, registryProviderFake{}, auditSinkFake{}, limits)
	if err != nil {
		t.Fatal(err)
	}
	return service
}

func storedDocumentForTest(document builder.Document, revision uint64, owner string) StoredDocument {
	pageRevisions := make(map[string]uint64, len(document.Pages))
	for _, page := range document.Pages {
		pageRevisions[page.ID] = 0
	}
	return StoredDocument{Document: document, Revision: revision, Status: DocumentDraft, PageRevisions: pageRevisions, CreatedBy: owner, UpdatedBy: owner}
}

type recordingIDGenerator struct {
	values   []string
	prefixes []string
}

func (generator *recordingIDGenerator) NewID(prefix string) (string, error) {
	generator.prefixes = append(generator.prefixes, prefix)
	if len(generator.values) == 0 {
		return prefix + "fallback", nil
	}
	value := generator.values[0]
	generator.values = generator.values[1:]
	return value, nil
}

type clockAt struct{ value time.Time }

func (clock clockAt) Now() time.Time { return clock.value }

type serviceStoreFake struct {
	storeFake
	projects             map[string]StoredProject
	documents            map[string]StoredDocument
	createErr            error
	templateVersions     map[string]StoredTemplateVersion
	lockedTemplates      map[string]StoredTemplateVersion
	lockedTemplateCalls  int
	lockedTemplateErr    error
	createCalls          int
	templateCreateCalls  int
	lockOrder            []string
	creationReceipts     map[string]CreationReceipt
	creationReservations []CreationReceiptReservation
	completeCreationErr  error
}

func (store *serviceStoreFake) GetProject(_ context.Context, id string, lock LockMode) (StoredProject, error) {
	if lock == LockUpdate {
		store.lockOrder = append(store.lockOrder, "project")
	}
	project, ok := store.projects[id]
	if !ok {
		return StoredProject{}, ErrNotFound
	}
	return project.Clone(), nil
}

func (store *serviceStoreFake) GetDocument(_ context.Context, id string, lock LockMode) (StoredDocument, error) {
	if lock == LockUpdate {
		store.lockOrder = append(store.lockOrder, "document")
	}
	document, ok := store.documents[id]
	if !ok {
		return StoredDocument{}, ErrNotFound
	}
	return document.Clone()
}

func (store *serviceStoreFake) CreateDocument(_ context.Context, document StoredDocument) error {
	store.createCalls++
	if store.createErr != nil {
		return store.createErr
	}
	for _, existing := range store.documents {
		if existing.Document.ProjectID == document.Document.ProjectID {
			return ErrProjectBuilderExists
		}
	}
	owned, err := document.Clone()
	if err != nil {
		return err
	}
	store.documents[document.Document.ID] = owned
	return nil
}

func (store *serviceStoreFake) CreateProject(_ context.Context, project StoredProject) error {
	if _, exists := store.projects[project.ID]; exists {
		return ErrRepositoryConflict
	}
	store.projects[project.ID] = project.Clone()
	return nil
}

func creationReceiptTestKey(actorID, scope, key string) string {
	return actorID + "\x00" + scope + "\x00" + key
}

func (store *serviceStoreFake) ReserveCreationReceipt(_ context.Context, request CreationReceiptReservation) (CreationReceiptReservationResult, error) {
	store.creationReservations = append(store.creationReservations, request)
	key := creationReceiptTestKey(request.ActorID, request.OperationScope, request.IdempotencyKey)
	existing, ok := store.creationReceipts[key]
	if !ok {
		receipt := CreationReceipt{CreationReceiptReservation: request, Status: ReceiptProcessing}
		store.creationReceipts[key] = receipt
		return CreationReceiptReservationResult{Disposition: ReceiptReserved, Receipt: receipt.Clone()}, nil
	}
	if existing.RequestFingerprint != request.RequestFingerprint {
		return CreationReceiptReservationResult{}, ErrIdempotencyKeyReused
	}
	if existing.Status != ReceiptProcessing {
		return CreationReceiptReservationResult{Disposition: ReceiptReplay, Receipt: existing.Clone()}, nil
	}
	if existing.ProcessingExpiresAt.After(request.ProcessingExpiresAt.Add(-DefaultLimits().ProcessingLease)) {
		return CreationReceiptReservationResult{Disposition: ReceiptBusy, Receipt: existing.Clone()}, nil
	}
	existing.ProcessingToken, existing.ProcessingExpiresAt, existing.ExpiresAt = request.ProcessingToken, request.ProcessingExpiresAt, request.ExpiresAt
	store.creationReceipts[key] = existing
	return CreationReceiptReservationResult{Disposition: ReceiptReserved, Receipt: existing.Clone()}, nil
}

func (store *serviceStoreFake) LockCreationReceipt(_ context.Context, actorID, scope, key string) (CreationReceipt, error) {
	receipt, ok := store.creationReceipts[creationReceiptTestKey(actorID, scope, key)]
	if !ok {
		return CreationReceipt{}, ErrNotFound
	}
	return receipt.Clone(), nil
}

func (store *serviceStoreFake) CompleteCreationReceipt(_ context.Context, receipt CreationReceipt) error {
	if store.completeCreationErr != nil {
		return store.completeCreationErr
	}
	key := creationReceiptTestKey(receipt.ActorID, receipt.OperationScope, receipt.IdempotencyKey)
	existing, ok := store.creationReceipts[key]
	if !ok || existing.Status != ReceiptProcessing || existing.ProcessingToken != receipt.ProcessingToken {
		return ErrProcessingTokenLost
	}
	receipt.ProcessingToken = ""
	receipt.ProcessingExpiresAt = time.Time{}
	store.creationReceipts[key] = receipt.Clone()
	return nil
}

func (store *serviceStoreFake) CreateTemplateVersion(_ context.Context, template StoredTemplate, version StoredTemplateVersion) error {
	store.templateCreateCalls++
	store.templateVersions[serviceTemplateKey(template.ID, version.VersionNumber)] = version.Clone()
	return nil
}

func (store *serviceStoreFake) GetTemplateVersionByChecksum(_ context.Context, id, checksum string) (StoredTemplateVersion, error) {
	for _, version := range store.templateVersions {
		if version.TemplateID == id && version.ContentSHA256 == checksum {
			return version.Clone(), nil
		}
	}
	return StoredTemplateVersion{}, ErrNotFound
}

func (store *serviceStoreFake) GetTemplateVersionForUpdate(_ context.Context, id string, version *uint64) (StoredTemplateVersion, error) {
	store.lockedTemplateCalls++
	if store.lockedTemplateErr != nil {
		return StoredTemplateVersion{}, store.lockedTemplateErr
	}
	if version == nil {
		for _, stored := range store.templateVersions {
			if stored.TemplateID == id && stored.Template.CurrentVersionNumber != nil && *stored.Template.CurrentVersionNumber == stored.VersionNumber {
				return stored.Clone(), nil
			}
		}
		return StoredTemplateVersion{}, ErrNotFound
	}
	key := serviceTemplateKey(id, *version)
	if locked, ok := store.lockedTemplates[key]; ok {
		return locked.Clone(), nil
	}
	stored, ok := store.templateVersions[key]
	if !ok {
		return StoredTemplateVersion{}, ErrNotFound
	}
	return stored.Clone(), nil
}

type serviceReadStoreFake struct {
	readStoreFake
	store            *serviceStoreFake
	templates        map[string]StoredTemplateVersion
	templateErrors   map[string]error
	documentProjects map[string]DocumentProjectAccess
	documentErrors   map[string]error
	getDocumentCalls int
}

func (read *serviceReadStoreFake) GetProject(ctx context.Context, id string) (StoredProject, error) {
	return read.store.GetProject(ctx, id, LockNone)
}
func (read *serviceReadStoreFake) GetDocument(ctx context.Context, id string) (StoredDocument, error) {
	read.getDocumentCalls++
	if err := read.documentErrors[id]; err != nil {
		return StoredDocument{}, err
	}
	return read.store.GetDocument(ctx, id, LockNone)
}
func (read *serviceReadStoreFake) GetDocumentProject(_ context.Context, id string) (DocumentProjectAccess, error) {
	if projection, ok := read.documentProjects[id]; ok {
		return projection, nil
	}
	document, ok := read.store.documents[id]
	if !ok {
		return DocumentProjectAccess{}, ErrNotFound
	}
	project, ok := read.store.projects[document.Document.ProjectID]
	if !ok {
		return DocumentProjectAccess{}, ErrNotFound
	}
	return DocumentProjectAccess{DocumentID: id, ProjectID: project.ID, ProjectCreatedBy: project.CreatedBy}, nil
}
func (read *serviceReadStoreFake) GetTemplateVersion(_ context.Context, id string, version *uint64) (StoredTemplateVersion, error) {
	if version == nil {
		for _, template := range read.templates {
			if template.TemplateID == id && template.Template.CurrentVersionNumber != nil && *template.Template.CurrentVersionNumber == template.VersionNumber {
				return template.Clone(), nil
			}
		}
		return StoredTemplateVersion{}, ErrNotFound
	}
	if err := read.templateErrors[serviceTemplateKey(id, *version)]; err != nil {
		return StoredTemplateVersion{}, err
	}
	template, ok := read.templates[serviceTemplateKey(id, *version)]
	if !ok {
		return StoredTemplateVersion{}, ErrNotFound
	}
	return template.Clone(), nil
}

func (read *serviceReadStoreFake) ListTemplates(_ context.Context, filter TemplateFilter) ([]TemplateSummary, error) {
	byID := map[string]TemplateSummary{}
	for _, version := range read.templates {
		template := version.Template
		if template.CurrentVersionNumber == nil || *template.CurrentVersionNumber != version.VersionNumber {
			continue
		}
		if filter.PublishedOfficialOrOwner && !((template.Kind == TemplateOfficial && template.Status == TemplatePublished) || (template.Kind == TemplatePersonal && template.OwnerID == filter.VisibilityOwnerID)) {
			continue
		}
		byID[template.ID] = template
	}
	result := make([]TemplateSummary, 0, len(byID))
	for _, template := range byID {
		result = append(result, template)
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].UpdatedAt.Equal(result[j].UpdatedAt) {
			return result[i].ID > result[j].ID
		}
		return result[i].UpdatedAt.After(result[j].UpdatedAt)
	})
	if len(result) > filter.Page.Limit {
		result = result[:filter.Page.Limit]
	}
	return result, nil
}

type serviceTransactionsFake struct {
	store       *serviceStoreFake
	read        *serviceReadStoreFake
	withinCalls int
}

type readStoreTransactionsFake struct{ read ReadStore }

func (transactions readStoreTransactionsFake) WithinTransaction(context.Context, func(Store) error) error {
	return errors.New("unexpected transaction")
}
func (transactions readStoreTransactionsFake) ReadStore() ReadStore { return transactions.read }

func newServiceTransactionsFake() *serviceTransactionsFake {
	templates := map[string]StoredTemplateVersion{}
	store := &serviceStoreFake{projects: map[string]StoredProject{}, documents: map[string]StoredDocument{}, templateVersions: templates, lockedTemplates: map[string]StoredTemplateVersion{}, creationReceipts: map[string]CreationReceipt{}}
	return &serviceTransactionsFake{store: store, read: &serviceReadStoreFake{store: store, templates: templates, templateErrors: map[string]error{}, documentProjects: map[string]DocumentProjectAccess{}, documentErrors: map[string]error{}}}
}

func (transactions *serviceTransactionsFake) WithinTransaction(ctx context.Context, callback func(Store) error) error {
	transactions.withinCalls++
	return callback(transactions.store)
}
func (transactions *serviceTransactionsFake) ReadStore() ReadStore { return transactions.read }

func serviceTemplateKey(id string, version uint64) string { return fmt.Sprintf("%s:%d", id, version) }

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
func (storeFake) ReserveCreationReceipt(context.Context, CreationReceiptReservation) (CreationReceiptReservationResult, error) {
	return CreationReceiptReservationResult{}, nil
}
func (storeFake) LockCreationReceipt(context.Context, string, string, string) (CreationReceipt, error) {
	return CreationReceipt{}, nil
}
func (storeFake) CompleteCreationReceipt(context.Context, CreationReceipt) error { return nil }
func (storeFake) CreateVersion(context.Context, StoredVersion) error             { return nil }
func (storeFake) ListVersions(context.Context, string, PageRequest) ([]VersionSummary, error) {
	return nil, nil
}
func (storeFake) GetVersion(context.Context, string, string) (StoredVersion, error) {
	return StoredVersion{}, nil
}
func (storeFake) SetPublication(context.Context, string, VersionSummary) error {
	return ErrInvalidArgument
}
func (storeFake) GetPublication(context.Context, string) (Publication, error) {
	return Publication{}, ErrNotFound
}
func (storeFake) GetLatestVersionSummary(context.Context, string) (VersionSummary, error) {
	return VersionSummary{}, ErrNotFound
}
func (storeFake) GetVersionByChecksum(context.Context, string, string) (StoredVersion, error) {
	return StoredVersion{}, ErrNotFound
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
func (storeFake) GetTemplateVersionForUpdate(context.Context, string, *uint64) (StoredTemplateVersion, error) {
	return StoredTemplateVersion{}, nil
}
func (storeFake) GetTemplateVersionByChecksum(context.Context, string, string) (StoredTemplateVersion, error) {
	return StoredTemplateVersion{}, ErrNotFound
}
func (storeFake) DeleteExpiredReceipts(context.Context, int) (int, error) {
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

func (registryProviderFake) RegistryFor(packageID, packageVersion string) (*builder.Registry, error) {
	if packageID != "personal-site" || packageVersion != testTemplatePackageVersion {
		return nil, ErrTemplatePackageUnsupported
	}
	return builder.FixtureRegistry(), nil
}

type auditSinkFake struct{}

func (auditSinkFake) Record(context.Context, AuditEvent) error { return nil }

func (*serviceReadStoreFake) ListSiteProjects(context.Context, string, PageRequest) ([]SiteProject, error) {
	return nil, ErrInvalidArgument
}
