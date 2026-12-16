package builder

import (
	"encoding"
	"encoding/json"
	"errors"
	"math"
	"reflect"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
)

type namedCloneString string
type namedCloneMap map[string]any
type namedCloneSlice []any

type rejectingJSONMarshaler string

var cloneMarshalerCalls atomic.Int64

func (rejectingJSONMarshaler) MarshalJSON() ([]byte, error) {
	cloneMarshalerCalls.Add(1)
	return nil, errors.New("must not run")
}

type invalidJSONMarshaler string

func (*invalidJSONMarshaler) MarshalJSON() ([]byte, error) {
	cloneMarshalerCalls.Add(1)
	return []byte("{"), nil
}

type changingJSONMarshaler string

func (changingJSONMarshaler) MarshalJSON() ([]byte, error) {
	cloneMarshalerCalls.Add(1)
	return []byte(`"changed"`), nil
}

type cloneTextMarshaler string

func (*cloneTextMarshaler) MarshalText() ([]byte, error) {
	cloneMarshalerCalls.Add(1)
	return []byte("changed"), nil
}

type nilCloneMarshalerMap map[string]any

func (*nilCloneMarshalerMap) MarshalJSON() ([]byte, error) {
	cloneMarshalerCalls.Add(1)
	return []byte("null"), nil
}

var (
	_ json.Marshaler         = rejectingJSONMarshaler("")
	_ json.Marshaler         = (*invalidJSONMarshaler)(nil)
	_ json.Marshaler         = changingJSONMarshaler("")
	_ json.Marshaler         = (*nilCloneMarshalerMap)(nil)
	_ encoding.TextMarshaler = (*cloneTextMarshaler)(nil)
)

func TestCloneDocumentHandlesDeepNodeTreeIteratively(t *testing.T) {
	document := FixtureDocument()
	root := document.Pages[0].Root
	for depth := 0; depth < 6000; depth++ {
		child := &Node{ID: "deep-" + strings.Repeat("x", 1), Props: map[string]any{}, Styles: map[string]ResponsiveValue{}, Responsive: map[string]ResponsiveValue{}, Effects: []EffectConfig{}, Bindings: map[string]DataBinding{}, Children: map[string][]*Node{}}
		root.Children = map[string][]*Node{"default": {child}}
		root = child
	}

	clone, err := CloneDocument(document)
	if err != nil {
		t.Fatal(err)
	}
	clone.Pages[0].Root.Props["owned"] = true
	if _, shared := document.Pages[0].Root.Props["owned"]; shared {
		t.Fatal("clone shares root props with input")
	}
}

func TestCloneDocumentEnforcesNodeBudget(t *testing.T) {
	document := FixtureDocument()
	children := make([]*Node, MaxCloneNodes+1)
	for index := range children {
		children[index] = &Node{ID: "budget", Children: map[string][]*Node{}}
	}
	document.Pages[0].Root.Children = map[string][]*Node{"default": children}
	if _, err := CloneDocument(document); err == nil || !strings.Contains(err.Error(), "node budget") {
		t.Fatalf("node budget error = %v", err)
	}
}

func TestCloneNodeBudgetAcceptsExactLimitAndRejectsOneMore(t *testing.T) {
	makeTree := func(count int) *Node {
		root := &Node{}
		current := root
		for index := 1; index < count; index++ {
			child := &Node{}
			current.Children = map[string][]*Node{"slot": {child}}
			current = child
		}
		return root
	}

	if _, err := cloneNodeTree(makeTree(MaxCloneNodes)); err != nil {
		t.Fatalf("exact node budget failed: %v", err)
	}
	if _, err := cloneNodeTree(makeTree(MaxCloneNodes + 1)); err == nil || !strings.Contains(err.Error(), "node budget") {
		t.Fatalf("node budget +1 error = %v", err)
	}
}

func TestCloneDynamicValuesEnforceDepthAndValueBudgets(t *testing.T) {
	deep := any("leaf")
	for depth := 0; depth <= MaxCloneDynamicDepth; depth++ {
		deep = []any{deep}
	}
	if _, err := cloneJSONValue(deep); err == nil || !strings.Contains(err.Error(), "depth budget") {
		t.Fatalf("dynamic depth error = %v", err)
	}

	values := make([]any, MaxCloneDynamicValues+1)
	for index := range values {
		values[index] = index
	}
	if _, err := cloneJSONValue(values); err == nil || !strings.Contains(err.Error(), "value budget") {
		t.Fatalf("dynamic value budget error = %v", err)
	}
}

func TestCloneDynamicBudgetsAcceptExactLimitsAndRejectOneMore(t *testing.T) {
	exactValues := make([]any, MaxCloneDynamicValues-1)
	for index := range exactValues {
		exactValues[index] = index
	}
	if _, err := cloneJSONValue(exactValues); err != nil {
		t.Fatalf("exact dynamic value budget failed: %v", err)
	}
	oneTooMany := append(exactValues, MaxCloneDynamicValues)
	if _, err := cloneJSONValue(oneTooMany); err == nil || !strings.Contains(err.Error(), "value budget") {
		t.Fatalf("dynamic value budget +1 error = %v", err)
	}

	exactDepth := any("leaf")
	for depth := 0; depth < MaxCloneDynamicDepth; depth++ {
		exactDepth = [1]any{exactDepth}
	}
	if _, err := cloneJSONValue(exactDepth); err != nil {
		t.Fatalf("exact dynamic depth budget failed: %v", err)
	}
	oneTooDeep := [1]any{exactDepth}
	if _, err := cloneJSONValue(oneTooDeep); err == nil || !strings.Contains(err.Error(), "depth budget") {
		t.Fatalf("dynamic depth budget +1 error = %v", err)
	}
}

func TestCloneDynamicValuesAcceptArraysAndRejectInvalidNumbers(t *testing.T) {
	input := map[string]any{"array": [2]any{"ok", json.Number("42")}}
	clone, err := cloneJSONValue(input)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(clone, input) {
		t.Fatalf("array clone = %#v, want %#v", clone, input)
	}

	for _, invalid := range []any{math.NaN(), math.Inf(1), math.Inf(-1), json.Number("not-a-number")} {
		if _, err := cloneJSONValue(invalid); err == nil {
			t.Fatalf("invalid JSON number %v was accepted", invalid)
		}
	}
}

func TestCloneDynamicValuesRejectCustomMarshalersWithoutExecutingThem(t *testing.T) {
	cloneMarshalerCalls.Store(0)
	invalidPointerJSON := invalidJSONMarshaler("invalid")
	invalidPointerText := cloneTextMarshaler("text")
	var nilMarshalerMap nilCloneMarshalerMap
	tests := []any{
		rejectingJSONMarshaler("error"),
		invalidPointerJSON,
		changingJSONMarshaler("literal"),
		invalidPointerText,
		nilMarshalerMap,
	}
	for _, input := range tests {
		if _, err := cloneJSONValue(input); err == nil || !strings.Contains(err.Error(), "marshaler") {
			t.Fatalf("custom marshaler %T error = %v", input, err)
		}
	}
	if calls := cloneMarshalerCalls.Load(); calls != 0 {
		t.Fatalf("custom marshaler methods executed %d times", calls)
	}
}

func TestCloneDynamicValuesPreserveNamedJSONKindsAndExactJSONNumber(t *testing.T) {
	input := namedCloneMap{
		"string": namedCloneString("ok"),
		"slice":  namedCloneSlice{json.Number("42.5")},
	}
	clone, err := cloneJSONValue(input)
	if err != nil {
		t.Fatal(err)
	}
	if reflect.TypeOf(clone) != reflect.TypeOf(input) || !reflect.DeepEqual(clone, input) {
		t.Fatalf("named clone = (%T) %#v, want (%T) %#v", clone, clone, input, input)
	}
}

func TestCloneCommandsRejectsOverlappingSubsliceBackingRanges(t *testing.T) {
	backing := []any{"zero", "one", "two", "three"}
	commands := []Command{
		{Patch: map[string]any{"left": backing[:2]}},
		{Props: map[string]any{"right": backing[1:3]}},
	}
	if _, err := CloneCommands(commands); err == nil || !strings.Contains(err.Error(), "overlap") {
		t.Fatalf("overlapping slice error = %v", err)
	}
}

func TestCloneCommandsRejectsNestedAndExactSliceRangesWithDistinctPaths(t *testing.T) {
	backing := []string{"zero", "one", "two", "three"}
	for name, commands := range map[string][]Command{
		"nested": {
			{NodeIDs: backing[:4]},
			{RemoveKeys: backing[1:2:2]},
		},
		"exact": {
			{NodeIDs: backing[:2:2]},
			{RemoveKeys: backing[:2:2]},
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := CloneCommands(commands)
			if err == nil || !strings.Contains(err.Error(), "commands[0]") || !strings.Contains(err.Error(), "commands[1]") {
				t.Fatalf("slice identity error = %v", err)
			}
		})
	}
}

func TestCloneCommandsAcceptsIndependentAdjacentSliceBackingRanges(t *testing.T) {
	backing := []string{"zero", "one"}
	commands := []Command{
		{NodeIDs: backing[:1:1]},
		{RemoveKeys: backing[1:2:2]},
	}
	if _, err := CloneCommands(commands); err != nil {
		t.Fatalf("adjacent independent ranges rejected: %v", err)
	}
}

func TestCloneCommandsDoesNotConfuseGarbageCollectedWalkerStorageWithInput(t *testing.T) {
	commands := make([]Command, 2_000)
	for index := range commands {
		commands[index].Node = &Node{}
		commands[index].Wrapper = &Node{}
	}
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
				runtime.GC()
			}
		}
	}()
	_, err := CloneCommands(commands)
	close(stop)
	<-done
	if err != nil {
		t.Fatalf("independent node/wrapper commands rejected: %v", err)
	}
}

func TestCloneCommandsRejectsSharedNodesWithDistinctSlotPaths(t *testing.T) {
	shared := &Node{}
	_, err := CloneCommands([]Command{{Node: shared}, {Wrapper: shared}})
	if err == nil || !strings.Contains(err.Error(), "commands[0].node") || !strings.Contains(err.Error(), "commands[1].wrapper") {
		t.Fatalf("shared node error = %v", err)
	}
}

func TestCloneDocumentSharedNodeErrorMaterializesDistinctChildIndexes(t *testing.T) {
	shared := &Node{}
	root := &Node{Children: map[string][]*Node{"default": {shared, shared}}}
	_, err := CloneDocument(Document{Pages: []Page{{Root: root}}})
	if err == nil || !strings.Contains(err.Error(), `.children["default"][0]`) || !strings.Contains(err.Error(), `.children["default"][1]`) {
		t.Fatalf("shared child error = %v", err)
	}
}

func TestCloneCommandsHandlesFiftyThousandIndependentSliceRanges(t *testing.T) {
	commands := make([]Command, 50_000)
	for index := range commands {
		commands[index].RemoveKeys = []string{"key"}
	}
	if _, err := CloneCommands(commands); err != nil {
		t.Fatalf("50k independent slices failed: %v", err)
	}
}

func TestCloneCommandFieldInventoryGuardsMutableFieldDrift(t *testing.T) {
	typeOfCommand := reflect.TypeOf(Command{})
	got := make([]string, typeOfCommand.NumField())
	for index := range got {
		got[index] = typeOfCommand.Field(index).Name
	}
	want := []string{
		"Type", "DefinitionID", "Definition", "SourceNodeID", "Page", "PageID", "PagePatch", "Visibility", "Effects", "ParentID", "Slot", "Index", "Node", "NodeID", "NewIDs", "NodeIDs", "Wrapper",
		"Patch", "RemoveKeys", "Property", "Breakpoint", "Value", "Clear", "Binding", "ThemeID", "Document",
		"Props", "Existed", "WrapperID", "WrapperIndex", "StartIndex", "WrapperComponentType",
		"WrapperComponentVersion", "containerWasNil",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Command fields changed; update canonical clone and this coverage lock: got %v want %v", got, want)
	}
}

func TestCloneCommandsOwnsNewEditorCommandPayloads(t *testing.T) {
	page := FixtureDocument().Pages[0]
	title, routePath := "Notes", "/notes"
	visibility := ResponsiveValue{Base: false}
	_ = visibility.Set(BreakpointTablet, true)
	commands := []Command{
		{Type: CommandAddPage, Page: &page},
		{Type: CommandUpdatePage, PageID: page.ID, PagePatch: &PagePatch{Title: &title, RoutePath: &routePath, SEO: &PageSEO{Title: "SEO", Description: "Description"}}},
		{Type: CommandUpdateVisibility, NodeID: "hero-main", Visibility: &visibility},
		{Type: CommandUpdateEffects, NodeID: "hero-main", Effects: []EffectConfig{{ID: "reveal", Enabled: true, Intensity: "low", Options: map[string]any{"delay": 100}}}},
	}
	cloned, err := CloneCommands(commands)
	if err != nil {
		t.Fatal(err)
	}
	commands[0].Page.Title = "mutated"
	commands[0].Page.Root.ID = "mutated"
	*commands[1].PagePatch.Title = "mutated"
	commands[1].PagePatch.SEO.Title = "mutated"
	commands[2].Visibility.Base = true
	commands[3].Effects[0].Options["delay"] = 999
	if cloned[0].Page.Title == "mutated" || cloned[0].Page.Root.ID == "mutated" || *cloned[1].PagePatch.Title != "Notes" || cloned[1].PagePatch.SEO.Title != "SEO" || cloned[2].Visibility.Base != false || cloned[3].Effects[0].Options["delay"] != 100 {
		t.Fatalf("new command payload shares caller state: %+v", cloned)
	}
}

func TestCloneCommandsPreservesUpdateEffectsNilAndEmptyPresence(t *testing.T) {
	input := []Command{
		{Type: CommandUpdateEffects, NodeID: "nil", Effects: nil},
		{Type: CommandUpdateEffects, NodeID: "empty", Effects: []EffectConfig{}},
	}
	cloned, err := CloneCommands(input)
	if err != nil {
		t.Fatal(err)
	}
	if cloned[0].Effects != nil {
		t.Fatalf("nil effects became %#v", cloned[0].Effects)
	}
	if cloned[1].Effects == nil || len(cloned[1].Effects) != 0 {
		t.Fatalf("empty effects lost presence: %#v", cloned[1].Effects)
	}
}
