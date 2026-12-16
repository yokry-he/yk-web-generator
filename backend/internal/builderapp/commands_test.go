package builderapp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/builder"
)

func TestPublicCommandScopeMatrix(t *testing.T) {
	document := twoPageCommandDocument(t)
	snapshot := document
	tests := []struct {
		name    string
		command builder.Command
		global  bool
		pageID  string
	}{
		{"insert", builder.Command{Type: builder.CommandInsertNode, ParentID: "home-hero-container"}, false, "home-page"},
		{"move", builder.Command{Type: builder.CommandMoveNode, NodeID: "hero-main", ParentID: "home-hero-container"}, false, "home-page"},
		{"remove", builder.Command{Type: builder.CommandRemoveNode, NodeID: "hero-main"}, false, "home-page"},
		{"duplicate", builder.Command{Type: builder.CommandDuplicateNode, NodeID: "hero-main"}, false, "home-page"},
		{"wrap", builder.Command{Type: builder.CommandWrapNodes, NodeIDs: []string{"hero-main"}, ParentID: "home-hero-container"}, false, "home-page"},
		{"props", builder.Command{Type: builder.CommandUpdateProps, NodeID: "hero-main"}, false, "home-page"},
		{"responsive", builder.Command{Type: builder.CommandUpdateResponsiveValue, NodeID: "hero-main"}, false, "home-page"},
		{"binding", builder.Command{Type: builder.CommandBindDataSource, NodeID: "hero-main"}, false, "home-page"},
		{"theme", builder.Command{Type: builder.CommandApplyTheme}, true, ""},
		{"restore", builder.Command{Type: builder.CommandRestoreSnapshot, Document: &snapshot}, true, ""},
		{"add page", builder.Command{Type: builder.CommandAddPage, Page: &document.Pages[1]}, true, "second-page"},
		{"update page", builder.Command{Type: builder.CommandUpdatePage, PageID: "second-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("Second updated")}}, false, "second-page"},
		{"move page", builder.Command{Type: builder.CommandMovePage, PageID: "second-page", Index: 0}, true, "second-page"},
		{"remove page", builder.Command{Type: builder.CommandRemovePage, PageID: "second-page"}, true, "second-page"},
		{"visibility", builder.Command{Type: builder.CommandUpdateVisibility, NodeID: "hero-main", Visibility: &builder.ResponsiveValue{Base: false}}, false, "home-page"},
		{"effects", builder.Command{Type: builder.CommandUpdateEffects, NodeID: "hero-main", Effects: []builder.EffectConfig{}}, false, "home-page"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			scope, err := classifyCommandScope(document, []builder.Command{test.command})
			if err != nil {
				t.Fatal(err)
			}
			if scope.Global != test.global || scope.PageID != test.pageID {
				t.Fatalf("scope = %+v", scope)
			}
		})
	}
}

func TestCommandScopeSeparatesPageSetAndContentChanges(t *testing.T) {
	document := twoPageCommandDocument(t)
	tests := []struct {
		name        string
		command     builder.Command
		pageSet     bool
		contentPage string
	}{
		{"add", builder.Command{Type: builder.CommandAddPage, Page: &document.Pages[1]}, true, ""},
		{"move page", builder.Command{Type: builder.CommandMovePage, PageID: "second-page", Index: 0}, true, ""},
		{"remove page", builder.Command{Type: builder.CommandRemovePage, PageID: "second-page"}, true, ""},
		{"update page", builder.Command{Type: builder.CommandUpdatePage, PageID: "second-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("updated")}}, false, "second-page"},
		{"visibility", builder.Command{Type: builder.CommandUpdateVisibility, NodeID: "hero-main-p2", Visibility: &builder.ResponsiveValue{Base: false}}, false, "second-page"},
		{"effects", builder.Command{Type: builder.CommandUpdateEffects, NodeID: "hero-main-p2", Effects: []builder.EffectConfig{}}, false, "second-page"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			scope, err := classifyCommandScope(document, []builder.Command{test.command})
			if err != nil {
				t.Fatal(err)
			}
			_, changed := scope.ContentPageIDs[test.contentPage]
			if scope.PageSetChanged != test.pageSet || changed != (test.contentPage != "") {
				t.Fatalf("scope = %+v", scope)
			}
		})
	}
}

func commandStringPointer(value string) *string { return &value }

func TestPageCollectionCommandReconcilesRevisionsAndSaveSet(t *testing.T) {
	fixture := newCommandServiceFixture(t, 4, 6)
	page := twoPageCommandDocument(t).Pages[1]
	result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: []builder.Command{{Type: builder.CommandAddPage, Page: &page}, {Type: builder.CommandUpdatePage, PageID: page.ID, PagePatch: &builder.PagePatch{Title: commandStringPointer("Added then updated")}}}})
	if err != nil {
		t.Fatal(err)
	}
	if result.PageRevisions["home-page"] != 6 || result.PageRevisions[page.ID] != 0 || len(result.PageRevisions) != 2 {
		t.Fatalf("page revisions = %v", result.PageRevisions)
	}
	if !fixture.store.saveSet.Global || fixture.store.saveSet.Pages != PageWriteReplaceAll || len(fixture.store.saveSet.ChangedPageIDs) != 0 {
		t.Fatalf("page collection save set = %+v", fixture.store.saveSet)
	}
}

func configureTwoPageCommandFixture(t *testing.T, fixture *commandServiceFixture, homeRevision, secondRevision uint64) builder.Document {
	t.Helper()
	document := twoPageCommandDocument(t)
	document.ID, document.ProjectID, document.Revision = fixture.documentID, fixture.store.project.ID, fixture.store.document.Document.Revision
	fixture.store.document = storedDocumentForTest(document, fixture.store.document.Revision, "actor-1")
	fixture.store.document.PageRevisions["home-page"] = homeRevision
	fixture.store.document.PageRevisions["second-page"] = secondRevision
	return document
}

func TestPageCollectionRevisionMatrix(t *testing.T) {
	t.Run("pure move preserves all existing revisions", func(t *testing.T) {
		fixture := newCommandServiceFixture(t, 4, 6)
		configureTwoPageCommandFixture(t, &fixture, 6, 3)
		result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: []builder.Command{{Type: builder.CommandMovePage, PageID: "second-page", Index: 0}}})
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(result.PageRevisions, map[string]uint64{"home-page": 6, "second-page": 3}) || !reflect.DeepEqual(fixture.store.saved.PageRevisions, result.PageRevisions) {
			t.Fatalf("move revisions result=%v stored=%v", result.PageRevisions, fixture.store.saved.PageRevisions)
		}
		if !fixture.store.saveSet.Global || fixture.store.saveSet.Pages != PageWriteReplaceAll || len(fixture.store.saveSet.ChangedPageIDs) != 0 {
			t.Fatalf("move save = %+v", fixture.store.saveSet)
		}
	})

	t.Run("move and update existing page increments only that page", func(t *testing.T) {
		updates := []struct {
			name    string
			command builder.Command
		}{
			{"page", builder.Command{Type: builder.CommandUpdatePage, PageID: "second-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("Moved and updated")}}},
			{"visibility", builder.Command{Type: builder.CommandUpdateVisibility, NodeID: "hero-main-p2", Visibility: &builder.ResponsiveValue{Base: false}}},
			{"effects", builder.Command{Type: builder.CommandUpdateEffects, NodeID: "hero-main-p2", Effects: []builder.EffectConfig{{ID: "scroll-reveal", Enabled: true, Intensity: "low", Options: map[string]any{}}}}},
		}
		for _, update := range updates {
			t.Run(update.name, func(t *testing.T) {
				fixture := newCommandServiceFixture(t, 4, 6)
				configureTwoPageCommandFixture(t, &fixture, 6, 3)
				result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: []builder.Command{{Type: builder.CommandMovePage, PageID: "second-page", Index: 0}, update.command}})
				if err != nil {
					t.Fatal(err)
				}
				want := map[string]uint64{"home-page": 6, "second-page": 4}
				if !reflect.DeepEqual(result.PageRevisions, want) || !reflect.DeepEqual(fixture.store.saved.PageRevisions, want) {
					t.Fatalf("move+update revisions result=%v stored=%v", result.PageRevisions, fixture.store.saved.PageRevisions)
				}
				if fixture.store.saveSet.Pages != PageWriteReplaceAll || len(fixture.store.saveSet.ChangedPageIDs) != 0 {
					t.Fatalf("move+update save = %+v", fixture.store.saveSet)
				}
			})
		}
	})

	t.Run("remove deletes revision and later reference fails", func(t *testing.T) {
		fixture := newCommandServiceFixture(t, 4, 6)
		configureTwoPageCommandFixture(t, &fixture, 6, 3)
		result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: []builder.Command{{Type: builder.CommandRemovePage, PageID: "second-page"}}})
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(result.PageRevisions, map[string]uint64{"home-page": 6}) {
			t.Fatalf("remove revisions = %v", result.PageRevisions)
		}

		fixture = newCommandServiceFixture(t, 4, 6)
		configureTwoPageCommandFixture(t, &fixture, 6, 3)
		_, err = fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: []builder.Command{{Type: builder.CommandRemovePage, PageID: "second-page"}, {Type: builder.CommandUpdatePage, PageID: "second-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("missing")}}}})
		if !errors.Is(err, ErrValidation) || fixture.store.saveCalls != 0 {
			t.Fatalf("removed reference error=%v saves=%d", err, fixture.store.saveCalls)
		}
	})

	t.Run("collection batch rejects content changes on another page", func(t *testing.T) {
		fixture := newCommandServiceFixture(t, 4, 6)
		configureTwoPageCommandFixture(t, &fixture, 6, 3)
		_, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: []builder.Command{{Type: builder.CommandMovePage, PageID: "second-page", Index: 0}, {Type: builder.CommandUpdatePage, PageID: "home-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("mixed")}}}})
		if !errors.Is(err, ErrCommandScope) || fixture.store.saveCalls != 0 {
			t.Fatalf("mixed pages error=%v saves=%d", err, fixture.store.saveCalls)
		}
	})
}

func thirdPageCommandFixture(t *testing.T) builder.Page {
	t.Helper()
	page := twoPageCommandDocument(t).Pages[1]
	page.ID, page.Key, page.Title, page.RoutePath, page.SortOrder = "third-page", "third", "Third", "/third", 1
	stack := []*builder.Node{page.Root}
	for len(stack) > 0 {
		node := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		node.ID += "-p3"
		for _, children := range node.Children {
			stack = append(stack, children...)
		}
	}
	return page
}

func TestCommandBatchRejectsRemovedPageIdentityReuse(t *testing.T) {
	tests := []struct {
		name     string
		commands func(t *testing.T, document builder.Document) []builder.Command
	}{
		{
			name: "existing page",
			commands: func(t *testing.T, document builder.Document) []builder.Command {
				page := document.Pages[1]
				return []builder.Command{{Type: builder.CommandRemovePage, PageID: page.ID}, {Type: builder.CommandAddPage, Page: &page}}
			},
		},
		{
			name: "new page",
			commands: func(t *testing.T, _ builder.Document) []builder.Command {
				first := thirdPageCommandFixture(t)
				second := thirdPageCommandFixture(t)
				return []builder.Command{{Type: builder.CommandAddPage, Page: &first}, {Type: builder.CommandRemovePage, PageID: first.ID}, {Type: builder.CommandAddPage, Page: &second}}
			},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			fixture := newCommandServiceFixture(t, 4, 6)
			document := configureTwoPageCommandFixture(t, &fixture, 6, 3)
			before, err := fixture.store.document.Clone()
			if err != nil {
				t.Fatal(err)
			}
			_, err = fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: test.commands(t, document)})
			if !errors.Is(err, ErrValidation) || !strings.Contains(err.Error(), "removed page identity") || fixture.store.saveCalls != 0 {
				t.Fatalf("reuse error=%v saves=%d", err, fixture.store.saveCalls)
			}
			if !reflect.DeepEqual(fixture.store.document.Document, before.Document) || !reflect.DeepEqual(fixture.store.document.PageRevisions, before.PageRevisions) {
				t.Fatalf("failed reuse mutated store: before=%+v after=%+v", before, fixture.store.document)
			}
		})
	}
}

func TestCommandBatchAllowsDifferentPageAfterRemoval(t *testing.T) {
	fixture := newCommandServiceFixture(t, 4, 6)
	configureTwoPageCommandFixture(t, &fixture, 6, 3)
	page := thirdPageCommandFixture(t)
	result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: []builder.Command{{Type: builder.CommandRemovePage, PageID: "second-page"}, {Type: builder.CommandAddPage, Page: &page}}})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]uint64{"home-page": 6, "third-page": 0}
	if !reflect.DeepEqual(result.PageRevisions, want) || !reflect.DeepEqual(fixture.store.saved.PageRevisions, want) || fixture.store.saveSet.Pages != PageWriteReplaceAll {
		t.Fatalf("different replacement result=%v stored=%v save=%+v", result.PageRevisions, fixture.store.saved.PageRevisions, fixture.store.saveSet)
	}
}

func TestNewPageContentCommandsUsePageScopedRevisionAndSave(t *testing.T) {
	commands := []struct {
		name    string
		command builder.Command
	}{
		{"page", builder.Command{Type: builder.CommandUpdatePage, PageID: "second-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("Updated")}}},
		{"visibility", builder.Command{Type: builder.CommandUpdateVisibility, NodeID: "hero-main-p2", Visibility: &builder.ResponsiveValue{Base: false}}},
		{"effects", builder.Command{Type: builder.CommandUpdateEffects, NodeID: "hero-main-p2", Effects: []builder.EffectConfig{{ID: "scroll-reveal", Enabled: true, Intensity: "low", Options: map[string]any{}}}}},
		{"responsive clear", builder.Command{Type: builder.CommandUpdateResponsiveValue, NodeID: "hero-main-p2", Property: "gap", Breakpoint: builder.BreakpointTablet, Clear: true}},
	}
	for _, test := range commands {
		t.Run(test.name, func(t *testing.T) {
			fixture := newCommandServiceFixture(t, 4, 6)
			configureTwoPageCommandFixture(t, &fixture, 6, 3)
			basePage := uint64(3)
			result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, PageID: "second-page", BasePageRevision: &basePage, Commands: []builder.Command{test.command}})
			if err != nil {
				t.Fatal(err)
			}
			if result.PageRevisions["second-page"] != 4 || fixture.store.saved.PageRevisions["second-page"] != 4 || fixture.store.saveSet.Global || fixture.store.saveSet.Pages != PageWriteChanged || !reflect.DeepEqual(fixture.store.saveSet.ChangedPageIDs, []string{"second-page"}) {
				t.Fatalf("result=%v stored=%v save=%+v", result.PageRevisions, fixture.store.saved.PageRevisions, fixture.store.saveSet)
			}
		})
	}
}

func TestNonCanonicalUpdatePageUsesGlobalReplaceAll(t *testing.T) {
	fixture := newCommandServiceFixture(t, 4, 6)
	document := configureTwoPageCommandFixture(t, &fixture, 6, 3)
	fixture.store.document.Document.Pages[0].SortOrder = 9
	fixture.store.document.Document.Pages[1].SortOrder = 7
	result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: []builder.Command{{Type: builder.CommandUpdatePage, PageID: "second-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("Normalized")}}}})
	if err != nil {
		t.Fatal(err)
	}
	wantRevisions := map[string]uint64{"home-page": 6, "second-page": 4}
	if !reflect.DeepEqual(result.PageRevisions, wantRevisions) || !reflect.DeepEqual(fixture.store.saved.PageRevisions, wantRevisions) || !reflect.DeepEqual(result.Document, fixture.store.saved.Document) {
		t.Fatalf("result=%+v saved=%+v", result, fixture.store.saved)
	}
	if got := []int{fixture.store.saved.Document.Pages[0].SortOrder, fixture.store.saved.Document.Pages[1].SortOrder}; !reflect.DeepEqual(got, []int{0, 1}) {
		t.Fatalf("saved sort orders = %v from %+v", got, document.Pages)
	}
	if !fixture.store.saveSet.Global || fixture.store.saveSet.Pages != PageWriteReplaceAll || len(fixture.store.saveSet.ChangedPageIDs) != 0 {
		t.Fatalf("save set = %+v", fixture.store.saveSet)
	}

	claimed := newCommandServiceFixture(t, 4, 6)
	configureTwoPageCommandFixture(t, &claimed, 6, 3)
	claimed.store.document.Document.Pages[0].SortOrder, claimed.store.document.Document.Pages[1].SortOrder = 9, 7
	basePage := uint64(3)
	_, err = claimed.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: claimed.documentID, BaseRevision: 4, PageID: "second-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdatePage, PageID: "second-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("wrong claim")}}}})
	if !errors.Is(err, ErrCommandScope) || claimed.store.saveCalls != 0 {
		t.Fatalf("page claim error=%v saves=%d", err, claimed.store.saveCalls)
	}

	stale := newCommandServiceFixture(t, 4, 6)
	configureTwoPageCommandFixture(t, &stale, 6, 3)
	stale.store.document.Document.Pages[0].SortOrder, stale.store.document.Document.Pages[1].SortOrder = 9, 7
	_, err = stale.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: stale.documentID, BaseRevision: 3, Commands: []builder.Command{{Type: builder.CommandUpdatePage, PageID: "second-page", PagePatch: &builder.PagePatch{Title: commandStringPointer("stale")}}}})
	if !errors.Is(err, ErrDocumentConflict) || stale.store.saveCalls != 0 {
		t.Fatalf("global conflict=%v saves=%d", err, stale.store.saveCalls)
	}
}

func TestUpdateEffectsNilPresenceSurvivesRequestCloneAndFingerprint(t *testing.T) {
	fixture := newCommandServiceFixture(t, 4, 6)
	basePage := uint64(6)
	_, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateEffects, NodeID: "hero-main", Effects: nil}}})
	if !errors.Is(err, ErrValidation) || fixture.store.saveCalls != 0 {
		t.Fatalf("nil effects error=%v saves=%d", err, fixture.store.saveCalls)
	}

	base := CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, PageID: "home-page", BasePageRevision: &basePage}
	nilBatch, emptyBatch := base, base
	nilBatch.Commands = []builder.Command{{Type: builder.CommandUpdateEffects, NodeID: "hero-main", Effects: nil}}
	emptyBatch.Commands = []builder.Command{{Type: builder.CommandUpdateEffects, NodeID: "hero-main", Effects: []builder.EffectConfig{}}}
	nilCanonical, nilFingerprint, err := commandBatchFingerprint(nilBatch)
	if err != nil {
		t.Fatal(err)
	}
	emptyCanonical, emptyFingerprint, err := commandBatchFingerprint(emptyBatch)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(nilCanonical, emptyCanonical) || nilFingerprint == emptyFingerprint || !bytes.Contains(nilCanonical, []byte(`"effects":null`)) || !bytes.Contains(emptyCanonical, []byte(`"effects":[]`)) {
		t.Fatalf("presence collapsed: nil=%s empty=%s", nilCanonical, emptyCanonical)
	}
}

func TestPlanningWorkBudgetBoundariesAndEarlyRejection(t *testing.T) {
	document := builder.FixtureDocument()
	document.Pages[0].Root.Props["budget"] = strings.Repeat("x", 1<<20)
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	passesAtLimit := maxPlanningWorkBytes / len(payload)
	if passesAtLimit < 1 {
		t.Fatalf("fixture unexpectedly exceeds budget: %d", len(payload))
	}
	budget := planningWorkBudget{remaining: maxPlanningWorkBytes}
	for pass := 0; pass < passesAtLimit; pass++ {
		if err := budget.consumeDocumentPass(document); err != nil {
			t.Fatalf("pass %d within limit: %v", pass, err)
		}
	}
	if err := budget.consumeDocumentPass(document); !errors.Is(err, ErrLimitExceeded) {
		t.Fatalf("pass over limit: %v", err)
	}
	maxInt := int(^uint(0) >> 1)
	overflowSafe := planningWorkBudget{remaining: maxInt}
	if err := overflowSafe.consumeDocumentPass(document); err != nil || overflowSafe.remaining != maxInt-len(payload) {
		t.Fatalf("overflow-safe decrement error=%v remaining=%d", err, overflowSafe.remaining)
	}
	largeDocument := builder.FixtureDocument()
	largeDocument.DataSources["budget"] = strings.Repeat("x", 9<<20)
	largeBudget := planningWorkBudget{remaining: maxPlanningWorkBytes}
	for pass := 0; pass < 6; pass++ {
		if err := largeBudget.consumeDocumentPass(largeDocument); err != nil {
			t.Fatalf("snapshot-sized pass %d: %v", pass, err)
		}
	}

	fixture := newCommandServiceFixture(t, 4, 6)
	fixture.store.document.Document.DataSources["budget"] = strings.Repeat("x", 700<<10)
	commands := make([]builder.Command, 100)
	for index := range commands {
		commands[index] = builder.Command{Type: builder.CommandApplyTheme, ThemeID: fmt.Sprintf("theme-%d", index)}
	}
	before, err := fixture.store.document.Clone()
	if err != nil {
		t.Fatal(err)
	}
	_, err = fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, Commands: commands})
	if !errors.Is(err, ErrLimitExceeded) || fixture.store.saveCalls != 0 || !reflect.DeepEqual(fixture.store.document.Document, before.Document) {
		t.Fatalf("budget rejection error=%v saves=%d", err, fixture.store.saveCalls)
	}
}

func TestPlanningWorkBudgetTracksGrowingDocumentBeforeEachApply(t *testing.T) {
	fixture := newCommandServiceFixture(t, 4, 6)
	inserted := commandNodeClone(t, fixture.store.document.Document, "hero-main", "hero-budget-growth")
	inserted.Responsive["budget"] = builder.ResponsiveValue{Base: strings.Repeat("x", 1800<<10)}
	commands := make([]builder.Command, 100)
	commands[0] = builder.Command{Type: builder.CommandInsertNode, ParentID: "home-hero-container", Slot: "default", Index: 1, Node: inserted}
	for index := 1; index < len(commands)-1; index++ {
		commands[index] = builder.Command{Type: builder.CommandUpdateResponsiveValue, NodeID: inserted.ID, Property: "iteration", Breakpoint: builder.BreakpointMobile, Value: index}
	}
	// If planning reaches the final command, it returns validation rather than
	// the expected work-limit error. This makes early termination observable.
	commands[len(commands)-1] = builder.Command{Type: builder.CommandUpdateProps, NodeID: "must-not-be-planned", Patch: map[string]any{"unexpected": true}}
	initialPayload, err := json.Marshal(fixture.store.document.Document)
	if err != nil {
		t.Fatal(err)
	}
	if len(initialPayload) > maxPlanningWorkBytes/len(commands) {
		t.Fatalf("test requires the initial-only product to fit: bytes=%d commands=%d", len(initialPayload), len(commands))
	}
	before, err := fixture.store.document.Clone()
	if err != nil {
		t.Fatal(err)
	}
	basePage := uint64(6)
	_, err = fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, PageID: "home-page", BasePageRevision: &basePage, Commands: commands})
	if !errors.Is(err, ErrLimitExceeded) || errors.Is(err, ErrValidation) || fixture.store.saveCalls != 0 || !reflect.DeepEqual(fixture.store.document.Document, before.Document) {
		t.Fatalf("dynamic budget error=%v saves=%d", err, fixture.store.saveCalls)
	}
}

func TestCommandScopeRejectsCrossPageMoveInverseAndClaimMismatch(t *testing.T) {
	document := twoPageCommandDocument(t)
	if _, err := classifyCommandScope(document, []builder.Command{{Type: builder.CommandMoveNode, NodeID: "hero-main", ParentID: "home-hero-container-p2"}}); !errors.Is(err, ErrCommandScope) {
		t.Fatalf("cross-page move error = %v", err)
	}
	for _, commandType := range []builder.CommandType{builder.CommandRestoreProps, builder.CommandRestoreResponsiveProperty, builder.CommandRestoreBindingProperty, builder.CommandUnwrapNodes} {
		if _, err := classifyCommandScope(document, []builder.Command{{Type: commandType, NodeID: "hero-main", ParentID: "home-hero-container"}}); !errors.Is(err, ErrCommandScope) {
			t.Fatalf("inverse %s error = %v", commandType, err)
		}
	}
	scope, err := classifyCommandScope(document, []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main"}})
	if err != nil {
		t.Fatal(err)
	}
	basePage := uint64(0)
	if err := validateClaimedCommandScope(CommandBatch{PageID: "second-page", BasePageRevision: &basePage}, scope); !errors.Is(err, ErrCommandScope) {
		t.Fatalf("claimed page mismatch error = %v", err)
	}
	if _, err := classifyCommandScope(document, []builder.Command{{Type: builder.CommandApplyTheme}, {Type: builder.CommandUpdateProps, NodeID: "hero-main"}}); !errors.Is(err, ErrCommandScope) {
		t.Fatalf("mixed scope error = %v", err)
	}
}

func TestPageBatchMergesWhenGlobalRevisionChangedButPageRevisionMatches(t *testing.T) {
	fixture := newCommandServiceFixture(t, 8, 2)
	basePage := uint64(2)
	result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 7, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "Merged latest"}}}})
	if err != nil {
		t.Fatal(err)
	}
	if result.Revision != 9 || result.Document.Revision != 9 || result.PageRevisions["home-page"] != 3 || fixture.store.saved.Document.Pages[0].Root == nil {
		t.Fatalf("merged result = %+v saved=%+v", result, fixture.store.saved)
	}
	if fixture.store.saveSet.Global || fixture.store.saveSet.Pages != PageWriteChanged || fmt.Sprint(fixture.store.saveSet.ChangedPageIDs) != "[home-page]" {
		t.Fatalf("page save set = %+v", fixture.store.saveSet)
	}
}

func TestPageBatchConflictsWhenPageRevisionChanged(t *testing.T) {
	fixture := newCommandServiceFixture(t, 8, 3)
	basePage := uint64(2)
	_, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 7, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "stale"}}}})
	if !errors.Is(err, ErrPageConflict) || fixture.store.saveCalls != 0 {
		t.Fatalf("page conflict=%v saveCalls=%d", err, fixture.store.saveCalls)
	}
}

func TestGlobalBatchConflictsWhenDocumentRevisionChanged(t *testing.T) {
	fixture := newCommandServiceFixture(t, 8, 2)
	_, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 7, Commands: []builder.Command{{Type: builder.CommandApplyTheme, ThemeID: "new-theme"}}})
	if !errors.Is(err, ErrDocumentConflict) || fixture.store.saveCalls != 0 {
		t.Fatalf("global conflict=%v saveCalls=%d", err, fixture.store.saveCalls)
	}
}

func TestFailedBatchDoesNotSaveDocumentOrRevision(t *testing.T) {
	fixture := newCommandServiceFixture(t, 8, 2)
	basePage := uint64(2)
	_, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 8, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{
		{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "first effect"}},
		{Type: builder.CommandUpdateResponsiveValue, NodeID: "hero-main", Property: "gap", Breakpoint: builder.BreakpointID("invalid"), Value: 1},
	}})
	if !errors.Is(err, ErrValidation) || fixture.store.saveCalls != 0 || fixture.store.document.Revision != 8 || fixture.store.document.Document.Revision != 8 {
		t.Fatalf("failed batch error=%v saveCalls=%d stored=%+v", err, fixture.store.saveCalls, fixture.store.document)
	}
}

func TestBatchAcceptsHundredPublicCommandsAndIncrementsOnce(t *testing.T) {
	fixture := newCommandServiceFixture(t, 4, 6)
	basePage := uint64(6)
	commands := make([]builder.Command, 100)
	for index := range commands {
		commands[index] = builder.Command{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": fmt.Sprintf("heading-%d", index)}}
	}
	result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 4, PageID: "home-page", BasePageRevision: &basePage, Commands: commands})
	if err != nil {
		t.Fatal(err)
	}
	if result.Revision != 5 || result.PageRevisions["home-page"] != 7 || fixture.store.saveCalls != 1 {
		t.Fatalf("100-command result=%+v saves=%d", result, fixture.store.saveCalls)
	}
}

func TestBatchRejectsUnsafeRevisionIncrementAndWrongOwner(t *testing.T) {
	global := newCommandServiceFixture(t, MaxJavaScriptSafeInteger, 2)
	_, err := global.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: global.documentID, BaseRevision: MaxJavaScriptSafeInteger, Commands: []builder.Command{{Type: builder.CommandApplyTheme, ThemeID: "theme"}}})
	if !errors.Is(err, ErrRevisionOutOfRange) || global.store.saveCalls != 0 {
		t.Fatalf("global overflow=%v saves=%d", err, global.store.saveCalls)
	}
	page := newCommandServiceFixture(t, 8, MaxJavaScriptSafeInteger)
	basePage := uint64(MaxJavaScriptSafeInteger)
	_, err = page.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: page.documentID, BaseRevision: 8, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "x"}}}})
	if !errors.Is(err, ErrRevisionOutOfRange) || page.store.saveCalls != 0 {
		t.Fatalf("page overflow=%v saves=%d", err, page.store.saveCalls)
	}
	unsafeUnchangedPage := newCommandServiceFixture(t, 8, MaxJavaScriptSafeInteger+1)
	_, err = unsafeUnchangedPage.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: unsafeUnchangedPage.documentID, BaseRevision: 8, Commands: []builder.Command{{Type: builder.CommandApplyTheme, ThemeID: "theme"}}})
	if !errors.Is(err, ErrRevisionOutOfRange) || unsafeUnchangedPage.store.saveCalls != 0 {
		t.Fatalf("unsafe unchanged page revision=%v saves=%d", err, unsafeUnchangedPage.store.saveCalls)
	}
	owner := newCommandServiceFixture(t, 1, 1)
	basePage = 1
	_, err = owner.service.applyCommandBatchOnce(t.Context(), NewActor("other", nil), CommandBatch{DocumentID: owner.documentID, BaseRevision: 1, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "x"}}}})
	if !errors.Is(err, ErrNotFound) || owner.store.saveCalls != 0 {
		t.Fatalf("wrong owner=%v saves=%d", err, owner.store.saveCalls)
	}
}

func TestGlobalAndRestoreBatchesUseMinimalSaveSets(t *testing.T) {
	theme := newCommandServiceFixture(t, 3, 2)
	if _, err := theme.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: theme.documentID, BaseRevision: 3, Commands: []builder.Command{{Type: builder.CommandApplyTheme, ThemeID: "theme-new"}}}); err != nil {
		t.Fatal(err)
	}
	if !theme.store.saveSet.Global || theme.store.saveSet.Pages != PageWriteNone || len(theme.store.saveSet.ChangedPageIDs) != 0 {
		t.Fatalf("theme save set = %+v", theme.store.saveSet)
	}
	restore := newCommandServiceFixture(t, 3, 2)
	snapshot, err := cloneBuilderDocument(restore.store.document.Document)
	if err != nil {
		t.Fatal(err)
	}
	snapshot.Pages[0].Title = "Restored"
	if _, err := restore.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: restore.documentID, BaseRevision: 3, Commands: []builder.Command{{Type: builder.CommandRestoreSnapshot, Document: &snapshot}}}); err != nil {
		t.Fatal(err)
	}
	if !restore.store.saveSet.Global || restore.store.saveSet.Pages != PageWriteReplaceAll || len(restore.store.saveSet.ChangedPageIDs) != 0 {
		t.Fatalf("restore save set = %+v", restore.store.saveSet)
	}
}

func TestApplyCommandBatchAuthorizesProjectionBeforeAggregateLock(t *testing.T) {
	fixture := newCommandServiceFixture(t, 1, 1)
	fixture.transactions.read.projection.ProjectCreatedBy = "owner"
	fixture.store.documentErr = ErrValidation
	basePage := uint64(1)
	_, unauthorizedErr := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("other", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 1, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "x"}}}})
	fixture.transactions.read.missing = true
	_, missingErr := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("other", nil), CommandBatch{DocumentID: "bdoc_missing_commands", BaseRevision: 1, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "x"}}}})
	if !errors.Is(unauthorizedErr, ErrNotFound) || unauthorizedErr.Error() != missingErr.Error() || fixture.transactions.withinCalls != 0 || fixture.store.documentCalls != 0 {
		t.Fatalf("private corruption leaked: unauthorized=%v missing=%v tx=%d documentCalls=%d", unauthorizedErr, missingErr, fixture.transactions.withinCalls, fixture.store.documentCalls)
	}
}

func TestApplyCommandBatchLocksProjectBeforeDocument(t *testing.T) {
	fixture := newCommandServiceFixture(t, 1, 1)
	basePage := uint64(1)
	if _, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 1, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "x"}}}}); err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(fixture.store.lockOrder) != "[project document]" {
		t.Fatalf("lock order = %v", fixture.store.lockOrder)
	}
}

func TestBatchPlansCommandsAgainstEvolvingTree(t *testing.T) {
	tests := []struct {
		name     string
		commands func(builder.Document) []builder.Command
		wantID   string
	}{
		{
			name: "insert then update",
			commands: func(document builder.Document) []builder.Command {
				node := commandNodeClone(t, document, "hero-main", "hero-inserted")
				return []builder.Command{{Type: builder.CommandInsertNode, ParentID: "home-hero-container", Slot: "default", Index: 1, Node: node}, {Type: builder.CommandUpdateProps, NodeID: "hero-inserted", Patch: map[string]any{"heading": "inserted updated"}}}
			},
			wantID: "hero-inserted",
		},
		{
			name: "duplicate then move",
			commands: func(builder.Document) []builder.Command {
				return []builder.Command{{Type: builder.CommandDuplicateNode, NodeID: "hero-main", NewIDs: map[string]string{"hero-main": "hero-duplicated"}}, {Type: builder.CommandMoveNode, NodeID: "hero-duplicated", ParentID: "home-hero-container", Slot: "default", Index: 0}}
			},
			wantID: "hero-duplicated",
		},
		{
			name: "wrap then update wrapper",
			commands: func(document builder.Document) []builder.Command {
				wrapper := commandNodeClone(t, document, "home-hero-container", "hero-wrapper")
				wrapper.Kind, wrapper.ComponentType = builder.NodeStack, "layout.stack"
				wrapper.Children["default"] = []*builder.Node{}
				return []builder.Command{{Type: builder.CommandWrapNodes, NodeIDs: []string{"hero-main"}, ParentID: "home-hero-container", Slot: "default", Index: 0, Wrapper: wrapper}, {Type: builder.CommandUpdateResponsiveValue, NodeID: "hero-wrapper", Property: "planned", Breakpoint: builder.BreakpointMobile, Value: true}}
			},
			wantID: "hero-wrapper",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			fixture := newCommandServiceFixture(t, 2, 3)
			basePage := uint64(3)
			result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 2, PageID: "home-page", BasePageRevision: &basePage, Commands: test.commands(fixture.store.document.Document)})
			if err != nil {
				t.Fatal(err)
			}
			if commandFindNode(result.Document, test.wantID) == nil || result.Revision != 3 || result.PageRevisions["home-page"] != 4 {
				t.Fatalf("planned result = %+v", result)
			}
		})
	}
}

func TestBatchEvolvingScopeRejectsCrossPageAndRemovedNodeReferences(t *testing.T) {
	fixture := newCommandServiceFixture(t, 2, 3)
	document := twoPageCommandDocument(t)
	document.ID, document.ProjectID, document.Revision = fixture.documentID, fixture.store.project.ID, 2
	fixture.store.document = storedDocumentForTest(document, 2, "actor-1")
	fixture.store.document.PageRevisions["home-page"], fixture.store.document.PageRevisions["second-page"] = 3, 0
	basePage := uint64(3)
	inserted := commandNodeClone(t, document, "hero-main", "hero-new-cross-page")
	_, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 2, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandInsertNode, ParentID: "home-hero-container", Slot: "default", Index: 1, Node: inserted}, {Type: builder.CommandMoveNode, NodeID: "hero-new-cross-page", ParentID: "home-hero-container-p2", Slot: "default", Index: 0}}})
	if !errors.Is(err, ErrCommandScope) || fixture.store.saveCalls != 0 {
		t.Fatalf("new node cross-page error=%v saves=%d", err, fixture.store.saveCalls)
	}
	fixture = newCommandServiceFixture(t, 2, 3)
	_, err = fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 2, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandRemoveNode, NodeID: "hero-main"}, {Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "removed"}}}})
	if !errors.Is(err, ErrValidation) || fixture.store.saveCalls != 0 {
		t.Fatalf("removed node reference error=%v saves=%d", err, fixture.store.saveCalls)
	}
}

func TestArchivedDocumentRejectsOwnerAndAdminBatches(t *testing.T) {
	for name, actor := range map[string]Actor{"owner": NewActor("actor-1", nil), "admin": NewActor("admin", []string{adminPermission})} {
		t.Run(name, func(t *testing.T) {
			fixture := newCommandServiceFixture(t, 1, 1)
			fixture.store.document.Status = DocumentArchived
			basePage := uint64(1)
			_, err := fixture.service.applyCommandBatchOnce(t.Context(), actor, CommandBatch{DocumentID: fixture.documentID, BaseRevision: 1, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "x"}}}})
			if !errors.Is(err, ErrValidation) || fixture.store.saveCalls != 0 {
				t.Fatalf("archived batch error=%v saves=%d", err, fixture.store.saveCalls)
			}
		})
	}
}

func TestSuccessfulBatchIncrementsGlobalAndAffectedPageOnce(t *testing.T) {
	fixture := newCommandServiceFixture(t, 8, 2)
	basePage := uint64(2)
	result, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: fixture.documentID, BaseRevision: 8, PageID: "home-page", BasePageRevision: &basePage, Commands: []builder.Command{
		{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "one"}},
		{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"eyebrow": "two"}},
		{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "three"}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if result.Revision != 9 || result.PageRevisions["home-page"] != 3 || fixture.store.saveCalls != 1 {
		t.Fatalf("successful batch result=%+v saves=%d", result, fixture.store.saveCalls)
	}
	result.Document.Pages[0].Title = "mutated result"
	result.PageRevisions["home-page"] = 99
	if fixture.store.saved.Document.Pages[0].Title == "mutated result" || fixture.store.saved.PageRevisions["home-page"] != 3 {
		t.Fatal("batch result shares saved aggregate")
	}
}

func TestBatchRequiresValidCountAndRevisionShape(t *testing.T) {
	fixture := newCommandServiceFixture(t, 0, 0)
	pageRevision := uint64(0)
	pageCommand := builder.Command{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "x"}}
	for name, batch := range map[string]CommandBatch{
		"empty":                 {DocumentID: fixture.documentID},
		"too many":              {DocumentID: fixture.documentID, PageID: "home-page", BasePageRevision: &pageRevision, Commands: make([]builder.Command, 101)},
		"page missing base":     {DocumentID: fixture.documentID, PageID: "home-page", Commands: []builder.Command{pageCommand}},
		"global with page base": {DocumentID: fixture.documentID, BasePageRevision: &pageRevision, Commands: []builder.Command{{Type: builder.CommandApplyTheme, ThemeID: "x"}}},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := fixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), batch); !errors.Is(err, ErrCommandScope) && !errors.Is(err, ErrLimitExceeded) {
				t.Fatalf("batch error = %v", err)
			}
		})
	}
}

func twoPageCommandDocument(t *testing.T) builder.Document {
	t.Helper()
	document := builder.FixtureDocument()
	owned, err := cloneBuilderDocument(document)
	if err != nil {
		t.Fatal(err)
	}
	page := owned.Pages[0]
	page.ID, page.Key, page.Title, page.RoutePath, page.SortOrder = "second-page", "second", "Second", "/second", 1
	stack := []*builder.Node{page.Root}
	for len(stack) != 0 {
		node := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		node.ID += "-p2"
		for _, children := range node.Children {
			stack = append(stack, children...)
		}
	}
	document.Pages = append(document.Pages, page)
	return document
}

type commandServiceFixture struct {
	service      *Service
	store        *commandStoreFake
	transactions *commandTransactionsFake
	documentID   string
}

func newCommandServiceFixture(t *testing.T, revision, pageRevision uint64) commandServiceFixture {
	t.Helper()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID = "bdoc_commands", "project-commands"
	builderRevision, err := BuilderRevision(revision)
	if err != nil {
		t.Fatal(err)
	}
	document.Revision = builderRevision
	stored := storedDocumentForTest(document, revision, "actor-1")
	stored.PageRevisions[document.Pages[0].ID] = pageRevision
	store := &commandStoreFake{project: StoredProject{ID: document.ProjectID, CreatedBy: "actor-1"}, document: stored}
	read := &commandReadStoreFake{projection: DocumentProjectAccess{DocumentID: document.ID, ProjectID: document.ProjectID, ProjectCreatedBy: "actor-1"}}
	transactions := &commandTransactionsFake{store: store, read: read}
	service := mustService(t, transactions, &recordingIDGenerator{}, DefaultLimits())
	return commandServiceFixture{service: service, store: store, transactions: transactions, documentID: document.ID}
}

type commandStoreFake struct {
	storeFake
	project       StoredProject
	document      StoredDocument
	saved         StoredDocument
	saveSet       SaveSet
	saveCalls     int
	saveErr       error
	documentErr   error
	documentCalls int
	lockOrder     []string
}

func (store *commandStoreFake) GetProject(_ context.Context, id string, lock LockMode) (StoredProject, error) {
	store.lockOrder = append(store.lockOrder, "project")
	if id != store.project.ID || lock != LockUpdate {
		return StoredProject{}, ErrNotFound
	}
	return store.project.Clone(), nil
}

func (store *commandStoreFake) GetDocument(_ context.Context, id string, lock LockMode) (StoredDocument, error) {
	store.documentCalls++
	store.lockOrder = append(store.lockOrder, "document")
	if store.documentErr != nil {
		return StoredDocument{}, store.documentErr
	}
	if id != store.document.Document.ID || lock != LockUpdate {
		return StoredDocument{}, ErrNotFound
	}
	return store.document.Clone()
}

func (store *commandStoreFake) SaveDocument(_ context.Context, document StoredDocument, save SaveSet) error {
	store.saveCalls++
	if store.saveErr != nil {
		return store.saveErr
	}
	owned, err := document.Clone()
	if err != nil {
		return err
	}
	store.saved, store.document, store.saveSet = owned, owned, save.Clone()
	return nil
}

type commandReadStoreFake struct {
	readStoreFake
	projection DocumentProjectAccess
	missing    bool
}

func (read *commandReadStoreFake) GetDocumentProject(_ context.Context, id string) (DocumentProjectAccess, error) {
	if read.missing || id != read.projection.DocumentID {
		return DocumentProjectAccess{}, ErrNotFound
	}
	return read.projection, nil
}

type commandTransactionsFake struct {
	store       *commandStoreFake
	read        *commandReadStoreFake
	withinCalls int
}

func (transactions *commandTransactionsFake) WithinTransaction(ctx context.Context, callback func(Store) error) error {
	transactions.withinCalls++
	return callback(transactions.store)
}

func (transactions *commandTransactionsFake) ReadStore() ReadStore { return transactions.read }

func commandFindNode(document builder.Document, id string) *builder.Node {
	for pageIndex := range document.Pages {
		stack := []*builder.Node{document.Pages[pageIndex].Root}
		for len(stack) != 0 {
			node := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if node == nil {
				continue
			}
			if node.ID == id {
				return node
			}
			for _, children := range node.Children {
				stack = append(stack, children...)
			}
		}
	}
	return nil
}

func commandNodeClone(t *testing.T, document builder.Document, sourceID, targetID string) *builder.Node {
	t.Helper()
	owned, err := cloneBuilderDocument(document)
	if err != nil {
		t.Fatal(err)
	}
	node := commandFindNode(owned, sourceID)
	if node == nil {
		t.Fatalf("source node %s missing", sourceID)
	}
	node.ID = targetID
	return node
}

func TestSaveProjectComponentPersistsDefinitionAndCapturedPage(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	source := commandFindNode(builder.FixtureDocument(), "hero-main")
	definition := builder.ProjectComponent{Name: "标题", Root: source, Fields: []builder.ProjectField{{Key: "headline", Label: "主标题", NodeID: source.ID, Property: "heading"}}}
	command := builder.Command{Type: builder.CommandSaveProjectComponent, DefinitionID: "hero", Definition: &definition, SourceNodeID: source.ID}
	batch := CommandBatch{DocumentID: fixture.documentID, BaseRevision: 1, IdempotencyKey: "capture-hero", Commands: []builder.Command{command}}
	result, err := fixture.apply(t, batch)
	if err != nil || result.Revision != 2 || result.PageRevisions["home-page"] != 2 {
		t.Fatalf("捕获未原子保存: %+v %v", result, err)
	}
	replay, err := fixture.apply(t, batch)
	if err != nil || replay.Revision != 2 {
		t.Fatalf("重放失败: %v", err)
	}
	stored := fixture.transactions.state.document.Document
	if stored.ProjectComponents["hero"].Name != "标题" || commandFindNode(stored, "hero-main").ComponentType != "project.instance" {
		t.Fatal("已存草稿缺少定义或实例")
	}
	definition.Name = "更新标题"
	batch.Commands[0].SourceNodeID = ""
	batch.BaseRevision = 2
	batch.IdempotencyKey = "update-hero"
	editFixture := newCommandServiceFixture(t, 2, 2)
	editFixture.store.document.Document.ProjectComponents = stored.ProjectComponents
	editFixture.store.document.Document.Pages = stored.Pages
	batch.DocumentID = editFixture.documentID
	updated, err := editFixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), batch)
	if err != nil || updated.Revision != 3 || updated.PageRevisions["home-page"] != 2 || !editFixture.store.saveSet.Global || editFixture.store.saveSet.Pages != PageWriteNone {
		t.Fatalf("更新定义不应改写页面: %+v %v", updated, err)
	}
	pageRevision := uint64(2)
	scopeFixture := newCommandServiceFixture(t, 1, 2)
	_, err = scopeFixture.service.applyCommandBatchOnce(t.Context(), NewActor("actor-1", nil), CommandBatch{DocumentID: scopeFixture.documentID, BaseRevision: 1, PageID: "home-page", BasePageRevision: &pageRevision, Commands: []builder.Command{command}})
	if !errors.Is(err, ErrCommandScope) || scopeFixture.store.saveCalls != 0 {
		t.Fatalf("接受了页面级定义写入: %v", err)
	}
}
