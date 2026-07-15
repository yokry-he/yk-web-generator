package builder

import (
	"encoding/json"
	"math"
	"reflect"
	"strings"
	"testing"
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

func TestCloneCommandFieldInventoryGuardsMutableFieldDrift(t *testing.T) {
	typeOfCommand := reflect.TypeOf(Command{})
	got := make([]string, typeOfCommand.NumField())
	for index := range got {
		got[index] = typeOfCommand.Field(index).Name
	}
	want := []string{
		"Type", "ParentID", "Slot", "Index", "Node", "NodeID", "NewIDs", "NodeIDs", "Wrapper",
		"Patch", "RemoveKeys", "Property", "Breakpoint", "Value", "Binding", "ThemeID", "Document",
		"Props", "Existed", "WrapperID", "WrapperIndex", "StartIndex", "WrapperComponentType",
		"WrapperComponentVersion", "containerWasNil",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Command fields changed; update canonical clone and this coverage lock: got %v want %v", got, want)
	}
}
