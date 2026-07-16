package builder

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"os"
	"reflect"
	"strings"
	"testing"
)

type interfaceWithMethod interface{ marker() string }
type namedString string

func (v namedString) marker() string { return string(v) }

type namedBool bool

func (v namedBool) marker() string {
	if v {
		return "true"
	}
	return "false"
}

func TestFixtureValidates(t *testing.T) {
	document := FixtureDocument()
	if problems := ValidateDocument(document, FixtureRegistry()); len(problems) != 0 {
		t.Fatalf("expected valid fixture, got %+v", problems)
	}
}

func TestCanonicalV1FixtureIsStableAndMatchesGoFixture(t *testing.T) {
	raw, err := os.ReadFile("testdata/document-v1.json")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasSuffix(raw, []byte("\n")) {
		t.Fatal("canonical fixture must end with a newline")
	}
	var formatted bytes.Buffer
	if err = json.Indent(&formatted, bytes.TrimSpace(raw), "", "  "); err != nil {
		t.Fatalf("canonical fixture is invalid JSON: %v", err)
	}
	formatted.WriteByte('\n')
	if !bytes.Equal(raw, formatted.Bytes()) {
		t.Fatal("canonical fixture must use stable two-space indentation")
	}

	var canonical Document
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&canonical); err != nil {
		t.Fatalf("strictly decode canonical fixture: %v", err)
	}
	if decoder.Decode(&struct{}{}) == nil {
		t.Fatal("canonical fixture contains trailing JSON values")
	}
	if problems := ValidateDocument(canonical, FixtureRegistry()); len(problems) != 0 {
		t.Fatalf("canonical fixture is invalid: %+v", problems)
	}
	if !reflect.DeepEqual(canonical, FixtureDocument()) {
		t.Fatal("FixtureDocument does not match the canonical JSON semantics")
	}
}

func TestFixtureDocumentOwnsCanonicalState(t *testing.T) {
	first := FixtureDocument()
	first.GlobalSettings.Breakpoints[0].MinWidth = 999
	first.Pages[0].Root.Children["default"][0].Children["default"] = nil
	first.Pages[0].Root.Props["injected"] = true

	second := FixtureDocument()
	if second.GlobalSettings.Breakpoints[0].MinWidth != 0 || len(second.Pages[0].Root.Children["default"][0].Children["default"]) != 1 {
		t.Fatal("FixtureDocument leaked caller mutations into a later invocation")
	}
	if _, exists := second.Pages[0].Root.Props["injected"]; exists {
		t.Fatal("FixtureDocument shared a nested props map")
	}
}

func TestDocumentJSONRoundTripPreservesExplicitNullablePresence(t *testing.T) {
	document := FixtureDocument()
	hero, ok := locate(&document, "hero-main")
	if !ok {
		t.Fatal("canonical fixture is missing hero-main")
	}
	value := ResponsiveValue{Base: "auto"}
	if err := value.Set(BreakpointTablet, nil); err != nil {
		t.Fatal(err)
	}
	hero.node.Responsive["width"] = value

	raw, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	var decoded Document
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&decoded); err != nil {
		t.Fatalf("strictly decode marshaled document: %v", err)
	}
	decodedHero, ok := locate(&decoded, "hero-main")
	if !ok || !decodedHero.node.Responsive["width"].HasTablet() || decodedHero.node.Responsive["width"].Tablet != nil {
		t.Fatal("explicit nullable responsive override lost JSON presence")
	}
}

func TestStructuredPersistenceModelsRejectUnknownExactCaseFields(t *testing.T) {
	type mutation func(map[string]any)
	nodeAt := func(document map[string]any) map[string]any {
		page := document["pages"].([]any)[0].(map[string]any)
		root := page["root"].(map[string]any)
		section := root["children"].(map[string]any)["default"].([]any)[0].(map[string]any)
		container := section["children"].(map[string]any)["default"].([]any)[0].(map[string]any)
		return container["children"].(map[string]any)["default"].([]any)[0].(map[string]any)
	}
	cases := []struct {
		name    string
		context string
		field   string
		mutate  mutation
	}{
		{"document top level", "builder document", "rogue", func(d map[string]any) { d["rogue"] = true }},
		{"exact key casing", "builder document", "SchemaVersion", func(d map[string]any) { d["SchemaVersion"] = 1 }},
		{"global settings", "global settings", "rogue", func(d map[string]any) { d["globalSettings"].(map[string]any)["rogue"] = true }},
		{"breakpoint", "breakpoint", "rogue", func(d map[string]any) {
			d["globalSettings"].(map[string]any)["breakpoints"].([]any)[0].(map[string]any)["rogue"] = true
		}},
		{"typography", "typography", "rogue", func(d map[string]any) {
			d["globalSettings"].(map[string]any)["typography"].(map[string]any)["rogue"] = true
		}},
		{"SEO defaults", "SEO defaults", "rogue", func(d map[string]any) {
			d["globalSettings"].(map[string]any)["seoDefaults"].(map[string]any)["rogue"] = true
		}},
		{"page", "page", "rogue", func(d map[string]any) { d["pages"].([]any)[0].(map[string]any)["rogue"] = true }},
		{"page SEO", "page SEO", "rogue", func(d map[string]any) { d["pages"].([]any)[0].(map[string]any)["seo"].(map[string]any)["rogue"] = true }},
		{"node", "builder node", "rogue", func(d map[string]any) { nodeAt(d)["rogue"] = true }},
		{"editor", "editor metadata", "rogue", func(d map[string]any) { nodeAt(d)["editor"].(map[string]any)["rogue"] = true }},
		{"effect", "effect", "rogue", func(d map[string]any) {
			nodeAt(d)["effects"] = []any{map[string]any{"id": "glow", "enabled": true, "intensity": "low", "options": map[string]any{"vendorFlag": true}, "rogue": true}}
		}},
		{"binding", "data binding", "rogue", func(d map[string]any) {
			nodeAt(d)["bindings"].(map[string]any)["heading"] = map[string]any{"sourceId": "profile", "path": "name", "rogue": true}
		}},
		{"responsive value", "responsive value", "rogue", func(d map[string]any) {
			nodeAt(d)["responsive"].(map[string]any)["width"] = map[string]any{"base": "auto", "rogue": true}
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var payload map[string]any
			if err := json.Unmarshal(canonicalDocumentV1, &payload); err != nil {
				t.Fatal(err)
			}
			tc.mutate(payload)
			raw, err := json.Marshal(payload)
			if err != nil {
				t.Fatal(err)
			}
			var document Document
			err = json.Unmarshal(raw, &document)
			if err == nil || !strings.Contains(err.Error(), tc.context) || !strings.Contains(err.Error(), tc.field) {
				t.Fatalf("expected exact unknown-field error containing %q and %q, got %v", tc.context, tc.field, err)
			}
		})
	}
}

func TestDynamicRecordKeysRemainLegalUnderStrictModelDecoding(t *testing.T) {
	var payload map[string]any
	if err := json.Unmarshal(canonicalDocumentV1, &payload); err != nil {
		t.Fatal(err)
	}
	payload["dataSources"].(map[string]any)["custom-source"] = map[string]any{"providerSpecific": map[string]any{"freeForm": true}}
	page := payload["pages"].([]any)[0].(map[string]any)
	root := page["root"].(map[string]any)
	section := root["children"].(map[string]any)["default"].([]any)[0].(map[string]any)
	container := section["children"].(map[string]any)["default"].([]any)[0].(map[string]any)
	hero := container["children"].(map[string]any)["default"].([]any)[0].(map[string]any)
	hero["props"].(map[string]any)["vendor-property"] = map[string]any{"freeForm": true}
	hero["styles"].(map[string]any)["--brand-accent"] = map[string]any{"base": "red"}
	hero["responsive"].(map[string]any)["vendor-width"] = map[string]any{"base": "auto", "tablet": nil}
	hero["bindings"].(map[string]any)["vendor-property"] = map[string]any{"sourceId": "custom-source", "path": "providerSpecific"}
	hero["children"].(map[string]any)["vendor-slot"] = []any{}
	hero["effects"] = []any{map[string]any{"id": "glow", "enabled": true, "intensity": "low", "options": map[string]any{"vendorFlag": true}}}

	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	var document Document
	if err = json.Unmarshal(raw, &document); err != nil {
		t.Fatalf("dynamic record key was treated as a structural field: %v", err)
	}
}

func TestCanonicalFixtureDecoderRejectsTamperedUnknownField(t *testing.T) {
	var payload map[string]any
	if err := json.Unmarshal(canonicalDocumentV1, &payload); err != nil {
		t.Fatal(err)
	}
	payload["rogue"] = true
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	_, err = decodeFixtureDocument(raw)
	if err == nil || !strings.Contains(err.Error(), "builder document") || !strings.Contains(err.Error(), "rogue") {
		t.Fatalf("expected strict canonical decode failure, got %v", err)
	}
}

func heroNode(id string) *Node {
	return node(id, NodeComponent, "content.hero", map[string]any{"heading": id}, map[string][]*Node{"default": {}}, id)
}

func mustRoundTrip(t *testing.T, before Document, command Command) Document {
	t.Helper()
	after, inverse, err := ApplyCommand(before, FixtureRegistry(), command)
	if err != nil {
		t.Fatalf("apply %s: %v", command.Type, err)
	}
	restored, _, err := ApplyCommand(after, FixtureRegistry(), inverse)
	if err != nil {
		t.Fatalf("inverse %s: %v", inverse.Type, err)
	}
	if !reflect.DeepEqual(restored, before) {
		t.Fatalf("%s inverse did not restore input", command.Type)
	}
	return after
}

func notesPage(t *testing.T) Page {
	t.Helper()
	page := FixtureDocument().Pages[0]
	page.ID, page.Key, page.Title, page.RoutePath, page.SortOrder = "page-notes", "notes", "Notebook", "/notebook", 1
	stack := []*Node{page.Root}
	for len(stack) > 0 {
		node := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		node.ID = "notes-" + node.ID
		for _, children := range node.Children {
			stack = append(stack, children...)
		}
	}
	return page
}

func stringPointer(value string) *string { return &value }

func TestPageCommandRoundTripsAndHomeInvariants(t *testing.T) {
	before := FixtureDocument()
	page := notesPage(t)
	added := mustRoundTrip(t, before, Command{Type: CommandAddPage, Page: &page})
	updated := mustRoundTrip(t, added, Command{Type: CommandUpdatePage, PageID: "page-notes", PagePatch: &PagePatch{Title: stringPointer("Notes"), RoutePath: stringPointer("/notes"), SEO: &PageSEO{Title: "Notes SEO", Description: "Notes description"}}})
	moved := mustRoundTrip(t, updated, Command{Type: CommandMovePage, PageID: "page-notes", Index: 0})
	if moved.Pages[0].ID != "page-notes" || moved.Pages[0].SortOrder != 0 || moved.Pages[1].SortOrder != 1 {
		t.Fatalf("moved pages = %+v", moved.Pages)
	}
	removed := mustRoundTrip(t, moved, Command{Type: CommandRemovePage, PageID: "page-notes"})
	if len(removed.Pages) != 1 || removed.Pages[0].ID != "home-page" {
		t.Fatalf("removed pages = %+v", removed.Pages)
	}
	if _, _, err := ApplyCommand(removed, FixtureRegistry(), Command{Type: CommandRemovePage, PageID: "home-page"}); err == nil || !strings.Contains(strings.ToLower(err.Error()), "home page") {
		t.Fatalf("remove home error = %v", err)
	}
	if _, _, err := ApplyCommand(added, FixtureRegistry(), Command{Type: CommandUpdatePage, PageID: "home-page", PagePatch: &PagePatch{RoutePath: stringPointer("/moved")}}); err == nil || !strings.Contains(strings.ToLower(err.Error()), "home page") {
		t.Fatalf("move home route error = %v", err)
	}
	nonCanonical := added
	nonCanonical.Pages[0].SortOrder, nonCanonical.Pages[1].SortOrder = 9, 7
	normalized, inverse, err := ApplyCommand(nonCanonical, FixtureRegistry(), Command{Type: CommandUpdatePage, PageID: "page-notes", PagePatch: &PagePatch{Title: stringPointer("Normalized")}})
	if err != nil {
		t.Fatal(err)
	}
	if normalized.Pages[0].SortOrder != 0 || normalized.Pages[1].SortOrder != 1 {
		t.Fatalf("updated sort orders = %+v", normalized.Pages)
	}
	restored, _, err := ApplyCommand(normalized, FixtureRegistry(), inverse)
	if err != nil || !reflect.DeepEqual(restored, nonCanonical) {
		t.Fatalf("restore non-canonical page order: %v", err)
	}
}

func TestVisibilityAndEffectsCommandRoundTripsAndOwnPayloads(t *testing.T) {
	before := FixtureDocument()
	visibility := ResponsiveValue{Base: false}
	_ = visibility.Set(BreakpointTablet, true)
	visible := mustRoundTrip(t, before, Command{Type: CommandUpdateVisibility, NodeID: "hero-main", Visibility: &visibility})
	effects := []EffectConfig{{ID: "scroll-reveal", Enabled: true, Intensity: "medium", Options: map[string]any{"delay": 120, "once": true}}}
	effected := mustRoundTrip(t, visible, Command{Type: CommandUpdateEffects, NodeID: "hero-main", Effects: effects})
	visibility.Base = true
	effects[0].Options["delay"] = 999
	hero, _ := locate(&effected, "hero-main")
	if hero.node.Visibility.Base != false || hero.node.Effects[0].Options["delay"] != 120 {
		t.Fatalf("command payload leaked: visibility=%+v effects=%+v", hero.node.Visibility, hero.node.Effects)
	}
}

func TestUpdateEffectsRejectsInvalidDirectCommandShapes(t *testing.T) {
	invalid := [][]EffectConfig{
		nil,
		{{ID: "x", Enabled: true, Intensity: "invalid", Options: map[string]any{}}},
		{{ID: "x", Enabled: true, Intensity: "low", Options: nil}},
		{{ID: "x", Enabled: true, Intensity: "low", Options: map[string]any{"nested": map[string]any{}}}},
		{{ID: "x", Enabled: true, Intensity: "low", Options: map[string]any{"n": math.NaN()}}},
	}
	for _, effects := range invalid {
		if _, _, err := ApplyCommand(FixtureDocument(), FixtureRegistry(), Command{Type: CommandUpdateEffects, NodeID: "hero-main", Effects: effects}); err == nil || !strings.Contains(err.Error(), "UpdateEffects effects") {
			t.Fatalf("invalid effects accepted: %#v error=%v", effects, err)
		}
	}
}

func TestNewCommandJSONContract(t *testing.T) {
	page := notesPage(t)
	commands := []Command{
		{Type: CommandAddPage, Page: &page},
		{Type: CommandUpdatePage, PageID: "page-notes", PagePatch: &PagePatch{Title: stringPointer("Notes"), RoutePath: stringPointer("/notes"), SEO: &PageSEO{Title: "Notes", Description: "Description"}}},
		{Type: CommandMovePage, PageID: "page-notes", Index: 0},
		{Type: CommandRemovePage, PageID: "page-notes"},
		{Type: CommandUpdateVisibility, NodeID: "hero-main", Visibility: &ResponsiveValue{Base: false}},
		{Type: CommandUpdateEffects, NodeID: "hero-main", Effects: []EffectConfig{{ID: "scroll-reveal", Enabled: true, Intensity: "medium", Options: map[string]any{"delay": 120, "once": true}}}},
	}
	for _, command := range commands {
		raw, err := json.Marshal(command)
		if err != nil {
			t.Fatal(err)
		}
		var decoded Command
		if err = json.Unmarshal(raw, &decoded); err != nil {
			t.Fatalf("decode %s: %v\n%s", command.Type, err, raw)
		}
		roundTrip, err := json.Marshal(decoded)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(raw, roundTrip) {
			t.Fatalf("%s canonical mismatch:\n%s\n%s", command.Type, raw, roundTrip)
		}
	}
	for _, raw := range []string{
		`{"type":"UpdatePage","pageId":"page-notes","patch":{}}`,
		`{"type":"UpdateVisibility","nodeId":"hero-main","visibility":{"base":"yes"}}`,
		`{"type":"UpdateEffects","nodeId":"hero-main","effects":[{"id":"x","enabled":true,"intensity":"low","options":{"nested":{}}}]}`,
		`{"type":"MovePage","pageId":"page-notes","index":0,"rogue":true}`,
	} {
		var decoded Command
		if err := json.Unmarshal([]byte(raw), &decoded); err == nil {
			t.Fatalf("invalid command accepted: %s", raw)
		}
	}
}

func TestNewCommandJSONStrictPresenceAndShapeMatrix(t *testing.T) {
	decodeFailures := []string{
		`{"type":"AddPage"}`, `{"type":"AddPage","page":null}`,
		`{"type":"UpdatePage","patch":{"title":"x"}}`, `{"type":"UpdatePage","pageId":"page-notes","patch":null}`, `{"type":"UpdatePage","pageId":"page-notes","patch":{}}`, `{"type":"UpdatePage","pageId":"page-notes","patch":{"rogue":true}}`,
		`{"type":"MovePage","pageId":"page-notes"}`, `{"type":"MovePage","pageId":"page-notes","index":null}`, `{"type":"MovePage","pageId":"page-notes","index":1.5}`,
		`{"type":"MovePage","pageId":"page-notes","index":-1}`, `{"type":"MovePage","pageId":"page-notes","index":9007199254740992}`,
		`{"type":"RemovePage"}`, `{"type":"RemovePage","pageId":null}`,
		`{"type":"UpdateVisibility","nodeId":"hero-main"}`, `{"type":"UpdateVisibility","nodeId":"hero-main","visibility":null}`, `{"type":"UpdateVisibility","nodeId":"hero-main","visibility":{}}`, `{"type":"UpdateVisibility","nodeId":"hero-main","visibility":{"base":true,"tablet":1}}`, `{"type":"UpdateVisibility","nodeId":"hero-main","visibility":{"base":true,"rogue":false}}`,
		`{"type":"UpdateEffects","nodeId":"hero-main"}`, `{"type":"UpdateEffects","nodeId":"hero-main","effects":null}`, `{"type":"UpdateEffects","nodeId":"hero-main","effects":[{"id":"x","enabled":true,"intensity":"low"}]}`, `{"type":"UpdateEffects","nodeId":"hero-main","effects":[{"id":"x","enabled":null,"intensity":"low","options":{}}]}`, `{"type":"UpdateEffects","nodeId":"hero-main","effects":[{"id":"x","enabled":true,"intensity":"low","options":{"nested":[]}}]}`,
		`{"type":"UpdateEffects","nodeId":"hero-main","effects":[{"id":"x","enabled":true,"intensity":"invalid","options":{}}]}`, `{"type":"UpdateEffects","nodeId":"hero-main","effects":[{"id":"x","enabled":true,"intensity":"low","options":{"n":1e999}}]}`,
		`{"type":"MovePage","pageId":"page-notes","index":0,"rogue":true}`,
	}
	for _, raw := range decodeFailures {
		var command Command
		if err := json.Unmarshal([]byte(raw), &command); err == nil {
			t.Fatalf("strict command accepted: %s", raw)
		}
	}

	page := notesPage(t)
	validCommands := []Command{
		{Type: CommandAddPage, Page: &page},
		{Type: CommandUpdatePage, PageID: "page-notes", PagePatch: &PagePatch{Title: stringPointer("Notes")}},
		{Type: CommandMovePage, PageID: "page-notes", Index: 0},
		{Type: CommandRemovePage, PageID: "page-notes"},
		{Type: CommandUpdateVisibility, NodeID: "hero-main", Visibility: &ResponsiveValue{Base: false}},
		{Type: CommandUpdateEffects, NodeID: "hero-main", Effects: []EffectConfig{}},
	}
	for _, command := range validCommands {
		raw, err := json.Marshal(command)
		if err != nil {
			t.Fatal(err)
		}
		var payload map[string]any
		if err = json.Unmarshal(raw, &payload); err != nil {
			t.Fatal(err)
		}
		payload["rogue"] = true
		raw, err = json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		var decoded Command
		if err = json.Unmarshal(raw, &decoded); err == nil {
			t.Fatalf("%s accepted unknown key: %s", command.Type, raw)
		}
	}
}

func TestAllCommandsHaveCompactRoundTrips(t *testing.T) {
	t.Run("insert and remove", func(t *testing.T) {
		before := FixtureDocument()
		after := mustRoundTrip(t, before, Command{Type: CommandInsertNode, ParentID: "home-hero-container", Slot: "default", Index: 1, Node: heroNode("hero-second")})
		mustRoundTrip(t, after, Command{Type: CommandRemoveNode, NodeID: "hero-second"})
	})
	t.Run("move same slot", func(t *testing.T) {
		before := FixtureDocument()
		before.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"] = append(before.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"], heroNode("hero-second"))
		mustRoundTrip(t, before, Command{Type: CommandMoveNode, NodeID: "hero-main", ParentID: "home-hero-container", Slot: "default", Index: 1})
	})
	t.Run("move across parents", func(t *testing.T) {
		before := FixtureDocument()
		container := before.Pages[0].Root.Children["default"][0].Children["default"][0]
		target := node("target-stack", NodeStack, "layout.stack", map[string]any{}, map[string][]*Node{"default": {}}, "Target")
		container.Children["default"] = append([]*Node{target}, container.Children["default"]...)
		mustRoundTrip(t, before, Command{Type: CommandMoveNode, NodeID: "hero-main", ParentID: "target-stack", Slot: "default", Index: 0})
	})
	t.Run("duplicate", func(t *testing.T) {
		mustRoundTrip(t, FixtureDocument(), Command{Type: CommandDuplicateNode, NodeID: "hero-main", NewIDs: map[string]string{"hero-main": "hero-copy"}})
	})
	t.Run("wrap and unwrap", func(t *testing.T) {
		wrapper := node("hero-wrap", NodeStack, "layout.stack", map[string]any{}, map[string][]*Node{"default": {}}, "Wrapper")
		mustRoundTrip(t, FixtureDocument(), Command{Type: CommandWrapNodes, NodeIDs: []string{"hero-main"}, ParentID: "home-hero-container", Slot: "default", Index: 0, Wrapper: wrapper})
	})
	t.Run("responsive explicit null", func(t *testing.T) {
		mustRoundTrip(t, FixtureDocument(), Command{Type: CommandUpdateResponsiveValue, NodeID: "hero-main", Property: "width", Breakpoint: BreakpointTablet, Value: nil})
	})
	t.Run("binding", func(t *testing.T) {
		mustRoundTrip(t, FixtureDocument(), Command{Type: CommandBindDataSource, NodeID: "hero-main", Property: "heading", Binding: &DataBinding{SourceID: "profile", Path: "name"}})
	})
	t.Run("theme", func(t *testing.T) {
		mustRoundTrip(t, FixtureDocument(), Command{Type: CommandApplyTheme, ThemeID: "mint-light"})
	})
	t.Run("snapshot", func(t *testing.T) {
		before := FixtureDocument()
		snapshot := FixtureDocument()
		snapshot.GlobalSettings.DefaultThemeID = "cream"
		mustRoundTrip(t, before, Command{Type: CommandRestoreSnapshot, Document: &snapshot})
	})
}

func TestCommandInvalidBoundariesAreAtomic(t *testing.T) {
	cases := []Command{
		{Type: CommandRemoveNode, NodeID: "home-page-root"},
		{Type: CommandInsertNode, ParentID: "missing", Slot: "default", Node: heroNode("x")},
		{Type: CommandMoveNode, NodeID: "hero-main", ParentID: "home-hero-section", Slot: "default", Index: 0},
		{Type: CommandDuplicateNode, NodeID: "hero-main", NewIDs: map[string]string{}},
		{Type: CommandWrapNodes, NodeIDs: []string{}, ParentID: "home-hero-container", Slot: "default"},
		{Type: CommandApplyTheme, ThemeID: "  "},
	}
	for _, c := range cases {
		t.Run(string(c.Type), func(t *testing.T) {
			before := FixtureDocument()
			snapshot, err := cloneDocument(before)
			if err != nil {
				t.Fatal(err)
			}
			if _, _, err = ApplyCommand(before, FixtureRegistry(), c); err == nil {
				t.Fatalf("expected %s failure", c.Type)
			}
			if !reflect.DeepEqual(before, snapshot) {
				t.Fatalf("%s mutated input on failure", c.Type)
			}
		})
	}
}

func TestCommandsOwnMapsAndRejectCycles(t *testing.T) {
	before := FixtureDocument()
	patch := map[string]any{"__proto__": map[string]any{"safe": true}}
	after, _, err := ApplyCommand(before, FixtureRegistry(), Command{Type: CommandUpdateProps, NodeID: "hero-main", Patch: patch})
	if err != nil {
		t.Fatal(err)
	}
	patch["__proto__"].(map[string]any)["safe"] = false
	got, _ := locate(&after, "hero-main")
	if got.node.Props["__proto__"].(map[string]any)["safe"] != true {
		t.Fatal("command leaked caller-owned map")
	}
	cycle := map[string]any{}
	cycle["self"] = cycle
	before.Pages[0].Root.Props = cycle
	if _, _, err = ApplyCommand(before, FixtureRegistry(), Command{Type: CommandApplyTheme, ThemeID: "x"}); err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("expected cycle error, got %v", err)
	}
}

func TestResponsiveValuePreservesExplicitNullPresence(t *testing.T) {
	var value ResponsiveValue
	if err := json.Unmarshal([]byte(`{"base":null,"tablet":null}`), &value); err != nil {
		t.Fatal(err)
	}
	if !value.HasTablet() || value.HasDesktop() {
		t.Fatal("breakpoint presence was not retained")
	}
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var keys map[string]json.RawMessage
	if err = json.Unmarshal(raw, &keys); err != nil {
		t.Fatal(err)
	}
	if _, ok := keys["tablet"]; !ok {
		t.Fatal("explicit tablet null disappeared")
	}
	if _, ok := keys["desktop"]; ok {
		t.Fatal("absent desktop was introduced")
	}
}

func TestResponsiveValueFirstTabletOverrideMarshalsRequiredNullBase(t *testing.T) {
	var value ResponsiveValue
	if err := value.Set(BreakpointTablet, 42); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) != `{"base":null,"tablet":42}` {
		t.Fatalf("unexpected JSON: %s", raw)
	}
	var decoded ResponsiveValue
	if err = json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("strict decode rejected generated value: %v", err)
	}
}

func TestResponsiveValueRepeatedDecodeClearsPresenceAndValues(t *testing.T) {
	var value ResponsiveValue
	if err := json.Unmarshal([]byte(`{"base":"first","tablet":null,"desktop":"wide"}`), &value); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(`{"base":null}`), &value); err != nil {
		t.Fatal(err)
	}
	if value.Base != nil || value.Tablet != nil || value.Desktop != nil || value.HasTablet() || value.HasDesktop() {
		t.Fatalf("reused decode retained stale state: %#v", value)
	}
	raw, _ := json.Marshal(value)
	if string(raw) != `{"base":null}` {
		t.Fatalf("unexpected re-encoding: %s", raw)
	}
}

func TestCommandJSONRequiresEveryUnionFieldIncludingZeroAndNull(t *testing.T) {
	valid := []string{
		`{"type":"MoveNode","nodeId":"n","parentId":"p","slot":"default","index":0}`,
		`{"type":"BindDataSource","nodeId":"n","property":"x","binding":null}`,
		`{"type":"UpdateResponsiveValue","nodeId":"n","property":"x","breakpoint":"mobile","value":null}`,
		`{"type":"UpdateResponsiveValue","nodeId":"n","property":"x","breakpoint":"tablet","clear":true}`,
		`{"type":"RestoreResponsiveProperty","nodeId":"n","property":"x","existed":false}`,
		`{"type":"RestoreBindingProperty","nodeId":"n","property":"x","existed":false}`,
		`{"type":"UnwrapNodes","wrapperId":"w","parentId":"p","slot":"default","wrapperIndex":0,"startIndex":0,"nodeIds":[],"wrapperComponentType":"layout.stack","wrapperComponentVersion":1}`,
	}
	for _, raw := range valid {
		var c Command
		if err := json.Unmarshal([]byte(raw), &c); err != nil {
			t.Fatalf("valid zero/null/false command rejected: %s: %v", raw, err)
		}
	}
	missing := []string{
		`{"type":"InsertNode","parentId":"p","slot":"default","node":null}`,
		`{"type":"MoveNode","nodeId":"n","parentId":"p","slot":"default"}`,
		`{"type":"WrapNodes","nodeIds":[],"parentId":"p","slot":"default","wrapper":null}`,
		`{"type":"BindDataSource","nodeId":"n","property":"x"}`,
		`{"type":"UpdateResponsiveValue","nodeId":"n","property":"x","breakpoint":"mobile"}`,
		`{"type":"RestoreResponsiveProperty","nodeId":"n","property":"x"}`,
		`{"type":"RestoreBindingProperty","nodeId":"n","property":"x"}`,
		`{"type":"UnwrapNodes","wrapperId":"w","parentId":"p","slot":"default","startIndex":0,"nodeIds":[],"wrapperComponentType":"layout.stack","wrapperComponentVersion":1}`,
		`{"type":"UnwrapNodes","wrapperId":"w","parentId":"p","slot":"default","wrapperIndex":0,"nodeIds":[],"wrapperComponentType":"layout.stack","wrapperComponentVersion":1}`,
		`{"type":"UnwrapNodes","wrapperId":"w","parentId":"p","slot":"default","wrapperIndex":0,"startIndex":0,"nodeIds":[],"wrapperComponentType":"layout.stack"}`,
	}
	for _, raw := range missing {
		var c Command
		if err := json.Unmarshal([]byte(raw), &c); err == nil {
			t.Fatalf("missing required union field accepted: %s", raw)
		}
	}
	invalidResponsive := []string{
		`{"type":"UpdateResponsiveValue","nodeId":"n","property":"x","breakpoint":"tablet","clear":false}`,
		`{"type":"UpdateResponsiveValue","nodeId":"n","property":"x","breakpoint":"tablet","clear":true,"value":1}`,
		`{"type":"UpdateResponsiveValue","nodeId":"n","property":"x","breakpoint":"mobile","clear":true}`,
		`{"type":"UpdateResponsiveValue","nodeId":"n","property":"x","breakpoint":"tablet","clear":true,"unknown":1}`,
	}
	for _, raw := range invalidResponsive {
		var c Command
		if err := json.Unmarshal([]byte(raw), &c); err == nil {
			t.Fatalf("invalid responsive clear accepted: %s", raw)
		}
	}
}

func TestCommandJSONRejectsDuplicateTopLevelKeys(t *testing.T) {
	secret := "DUPLICATE_VALUE_SECRET"
	inputs := []string{
		`{"type":"RemoveNode","type":"UpdateProps","nodeId":"hero-main"}`,
		`{"type":"UpdateResponsiveValue","nodeId":"hero-main","property":"gap","breakpoint":"tablet","value":1,"value":2}`,
		`{"type":"UpdateResponsiveValue","nodeId":"hero-main","property":"gap","breakpoint":"tablet","clear":true,"clear":false}`,
		`{"type":"UpdateResponsiveValue","nodeId":"hero-main","property":"gap","breakpoint":"tablet","value":1,"clear":true,"value":"DUPLICATE_VALUE_SECRET"}`,
	}
	for _, input := range inputs {
		var command Command
		err := json.Unmarshal([]byte(input), &command)
		if err == nil {
			t.Fatalf("duplicate command key accepted: %s", input)
		}
		if strings.Contains(err.Error(), secret) {
			t.Fatal("duplicate-key error leaked a command value")
		}
	}
}

func TestUpdateResponsiveValueClearRoundTrip(t *testing.T) {
	before := FixtureDocument()
	hero, _ := locate(&before, "hero-main")
	value := ResponsiveValue{Base: "100%"}
	_ = value.Set(BreakpointTablet, "80%")
	_ = value.Set(BreakpointDesktop, "60%")
	hero.node.Responsive["width"] = value

	command := Command{Type: CommandUpdateResponsiveValue, NodeID: "hero-main", Property: "width", Breakpoint: BreakpointTablet, Clear: true}
	raw, err := json.Marshal(command)
	if err != nil || !bytes.Contains(raw, []byte(`"clear":true`)) || bytes.Contains(raw, []byte(`"value"`)) {
		t.Fatalf("clear wire shape is invalid: %s %v", raw, err)
	}
	var decoded Command
	if err = json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	after, inverse, err := ApplyCommand(before, FixtureRegistry(), decoded)
	if err != nil {
		t.Fatal(err)
	}
	updated, _ := locate(&after, "hero-main")
	if updated.node.Responsive["width"].HasTablet() || !updated.node.Responsive["width"].HasDesktop() {
		t.Fatalf("wrong override cleared: %#v", updated.node.Responsive["width"])
	}
	restored, _, err := ApplyCommand(after, FixtureRegistry(), inverse)
	if err != nil || !reflect.DeepEqual(restored, before) {
		t.Fatal("clear inverse did not restore exact override presence")
	}
	repeated, _, err := ApplyCommand(after, FixtureRegistry(), decoded)
	if err != nil || !reflect.DeepEqual(repeated, after) {
		t.Fatal("repeated clear must be idempotent")
	}
}

func TestJSONModelsRequireZeroAndFalseValuedFields(t *testing.T) {
	cases := []struct {
		label  string
		target any
		raw    string
	}{{"breakpoint minWidth", &BreakpointDefinition{}, `{"id":"mobile"}`}, {"effect enabled", &EffectConfig{}, `{"id":"fade","intensity":"low","options":{}}`}, {"editor locked", &EditorMetadata{}, `{}`}, {"page sortOrder", &Page{}, `{"id":"p","key":"p","title":"P","routePath":"/","seo":{"title":"P","description":""},"root":null}`}, {"node componentVersion", &Node{}, `{"id":"n","kind":"component","componentType":"content.hero","props":{},"styles":{},"responsive":{},"effects":[],"bindings":{},"visibility":{"base":true},"editor":{"locked":false},"children":{"default":[]}}`}}
	for _, tc := range cases {
		t.Run(tc.label, func(t *testing.T) {
			if err := json.Unmarshal([]byte(tc.raw), tc.target); err == nil {
				t.Fatalf("missing required zero/false field accepted: %s", tc.raw)
			}
		})
	}
}

func TestEveryPersistedModelRejectsMissingAndNonNullableNull(t *testing.T) {
	cases := []struct {
		label, raw string
		target     func() any
	}{
		{"binding sourceId", `{"path":"name"}`, func() any { return &DataBinding{} }}, {"binding path", `{"sourceId":"profile"}`, func() any { return &DataBinding{} }},
		{"page seo title", `{"description":"d"}`, func() any { return &PageSEO{} }}, {"typography body", `{"display":"D","mono":"M"}`, func() any { return &Typography{} }}, {"seo defaults suffix", `{"description":"d"}`, func() any { return &SEODefaults{} }},
		{"global breakpoints", `{"defaultThemeId":"t","typography":{"display":"D","body":"B","mono":"M"},"seoDefaults":{"titleSuffix":"","description":"d"}}`, func() any { return &GlobalSettings{} }},
		{"descriptor allowedParents", `{"type":"x","version":1,"nodeKind":"component","slots":{},"defaultProps":{}}`, func() any { return &ComponentDescriptor{} }},
		{"effect options null", `{"id":"e","enabled":false,"intensity":"low","options":null}`, func() any { return &EffectConfig{} }}, {"effect option value", `{"id":"e","enabled":false,"intensity":"low","options":{"delay":null}}`, func() any { return &EffectConfig{} }}, {"breakpoint id null", `{"id":null,"minWidth":0}`, func() any { return &BreakpointDefinition{} }},
		{"node props null", `{"id":"n","kind":"component","componentType":"content.hero","componentVersion":1,"props":null,"styles":{},"responsive":{},"effects":[],"bindings":{},"visibility":{"base":true},"editor":{"locked":false},"children":{"default":[]}}`, func() any { return &Node{} }},
		{"document pages null", `{"id":"d","projectId":"p","templatePackageId":"t","schemaVersion":1,"revision":0,"globalSettings":{},"dataSources":{},"assetIds":[],"pages":null}`, func() any { return &Document{} }},
	}
	for _, tc := range cases {
		t.Run(tc.label, func(t *testing.T) {
			if err := json.Unmarshal([]byte(tc.raw), tc.target()); err == nil {
				t.Fatalf("invalid persisted shape accepted: %s", tc.raw)
			} else if !strings.Contains(strings.ToLower(err.Error()), strings.ToLower(strings.Fields(tc.label)[0])) && !strings.Contains(strings.ToLower(err.Error()), strings.ToLower(strings.Fields(tc.label)[len(strings.Fields(tc.label))-1])) {
				t.Fatalf("error lacks field context: %v", err)
			}
		})
	}
}

func TestValidationMatchesTypeScriptErrorSetAndPlacementOrder(t *testing.T) {
	doc := FixtureDocument()
	doc.ID = ""
	doc.ProjectID = ""
	doc.TemplatePackageID = ""
	doc.Revision = -1
	doc.GlobalSettings.Breakpoints = []BreakpointDefinition{{ID: "bad", MinWidth: -1}}
	doc.Pages[0].ID = ""
	doc.Pages[0].Key = ""
	if errs := ValidateDocument(doc, FixtureRegistry()); len(errs) != 0 {
		t.Fatalf("Go-only validation errors leaked: %+v", errs)
	}
	doc = FixtureDocument()
	hero, _ := locate(&doc, "hero-main")
	hero.node.Children["default"] = []*Node{hero.node}
	errs := ValidateDocument(doc, FixtureRegistry())
	codes := make([]string, len(errs))
	paths := make([]string, len(errs))
	for i, e := range errs {
		codes[i], paths[i] = e.Code, e.Path
	}
	want := []string{"slot_max_violation", "placement_invalid", "node_cycle_detected"}
	if !reflect.DeepEqual(codes, want) {
		t.Fatalf("combined error order=%v paths=%v", codes, paths)
	}
}

func TestValidationCanonicalSlotOrderMatchesTypeScript(t *testing.T) {
	doc := FixtureDocument()
	root := doc.Pages[0].Root
	hero, _ := locate(&doc, "hero-main")
	bad, err := cloneNodeTree(hero.node)
	if err != nil {
		t.Fatal(err)
	}
	bad.ID = ""
	root.Children = map[string][]*Node{"zeta": {nil}, "default": {}, "alpha": {bad}}
	want := []ValidationError{{"slot_min_violation", "pages[0].root.children.default", "Slot default requires at least 1 child nodes; received 0."}, {"slot_unknown", "pages[0].root.children.alpha", "Slot alpha is not declared by layout.page-root@1."}, {"node_id_invalid", "pages[0].root.children.alpha[0].id", "Node ID must be a non-empty string."}, {"slot_unknown", "pages[0].root.children.zeta", "Slot zeta is not declared by layout.page-root@1."}, {"node_invalid", "pages[0].root.children.zeta[0]", "Builder node must be an object."}}
	if got := ValidateDocument(doc, FixtureRegistry()); !reflect.DeepEqual(got, want) {
		t.Fatalf("canonical slot errors\n got: %+v\nwant: %+v", got, want)
	}
}

func TestValidationScalarErrorsShortCircuitRegistryLookup(t *testing.T) {
	doc := FixtureDocument()
	hero, _ := locate(&doc, "hero-main")
	hero.node.ComponentType = "   "
	errs := ValidateDocument(doc, FixtureRegistry())
	codes := []string{}
	for _, e := range errs {
		codes = append(codes, e.Code)
	}
	if !reflect.DeepEqual(codes, []string{"component_type_invalid"}) {
		t.Fatalf("blank type errors = %v", codes)
	}
	doc = FixtureDocument()
	hero, _ = locate(&doc, "hero-main")
	hero.node.ComponentVersion = maxSafeInteger + 1
	errs = ValidateDocument(doc, FixtureRegistry())
	want := []ValidationError{{Code: "component_version_invalid", Path: "pages[0].root.children.default[0].children.default[0].children.default[0].componentVersion", Message: "Component version must be a positive safe integer."}}
	if !reflect.DeepEqual(errs, want) {
		t.Fatalf("unsafe version errors = %+v", errs)
	}
}

func TestRegistryRejectsUnsafeSlotBoundsAndPreservesEmptySlices(t *testing.T) {
	for _, slot := range []SlotDescriptor{{Accepts: []string{}, Min: maxSafeInteger + 1}, {Accepts: []string{}, Min: 0, Max: func() *int { v := maxSafeInteger + 1; return &v }()}} {
		r := NewRegistry()
		err := r.Register(ComponentDescriptor{Type: "x", Version: 1, NodeKind: NodeComponent, AllowedParents: []string{}, Slots: map[string]SlotDescriptor{"default": slot}, DefaultProps: map[string]any{}})
		if err == nil {
			t.Fatalf("unsafe slot bound accepted: %+v", slot)
		}
	}
	r := NewRegistry()
	d := ComponentDescriptor{Type: "x", Version: 1, NodeKind: NodeComponent, AllowedParents: []string{}, Slots: map[string]SlotDescriptor{"default": {Accepts: []string{}, Min: 0}}, DefaultProps: map[string]any{}}
	if err := r.Register(d); err != nil {
		t.Fatal(err)
	}
	listed := r.List()
	raw, _ := json.Marshal(listed[0])
	if !strings.Contains(string(raw), `"allowedParents":[]`) || !strings.Contains(string(raw), `"accepts":[]`) {
		t.Fatalf("non-nil empty arrays collapsed: %s", raw)
	}
	d.AllowedParents = append(d.AllowedParents, "mutated")
	d.Slots["default"] = SlotDescriptor{Accepts: []string{"mutated"}}
	stored, _ := r.Get("x", 1)
	if len(stored.AllowedParents) != 0 || len(stored.Slots["default"].Accepts) != 0 {
		t.Fatal("registry leaked descriptor ownership")
	}
}

func TestDocumentAndNullableCommandsJSONRoundTrip(t *testing.T) {
	before := FixtureDocument()
	raw, err := json.Marshal(before)
	if err != nil {
		t.Fatal(err)
	}
	var after Document
	if err = json.Unmarshal(raw, &after); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(after, before) {
		t.Fatal("v1 document JSON roundtrip lost semantics")
	}
	removeBinding := Command{Type: CommandBindDataSource, NodeID: "hero-main", Property: "heading", Binding: nil}
	raw, err = json.Marshal(removeBinding)
	if err != nil {
		t.Fatal(err)
	}
	var shape map[string]json.RawMessage
	if err = json.Unmarshal(raw, &shape); err != nil {
		t.Fatal(err)
	}
	binding, ok := shape["binding"]
	if !ok || string(binding) != "null" {
		t.Fatalf("binding removal must encode explicit null: %s", raw)
	}
	var decoded Command
	if err = json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.Type != CommandBindDataSource || decoded.Binding != nil {
		t.Fatal("nullable command did not decode")
	}
	var missingRevision Document
	if err = json.Unmarshal([]byte(`{"schemaVersion":1}`), &missingRevision); err == nil {
		t.Fatal("missing revision must not collapse into valid zero")
	}
}

func TestJSONDecodedCompactInversesRestorePresence(t *testing.T) {
	commands := []Command{
		{Type: CommandUpdateResponsiveValue, NodeID: "hero-main", Property: "width", Breakpoint: BreakpointTablet, Value: nil},
		{Type: CommandBindDataSource, NodeID: "hero-main", Property: "heading", Binding: &DataBinding{SourceID: "profile", Path: "name"}},
	}
	for _, command := range commands {
		t.Run(string(command.Type), func(t *testing.T) {
			before := FixtureDocument()
			hero, _ := locate(&before, "hero-main")
			if command.Type == CommandUpdateResponsiveValue {
				initial := ResponsiveValue{Base: "100%"}
				_ = initial.Set(BreakpointTablet, nil)
				hero.node.Responsive["width"] = initial
				command.Breakpoint = BreakpointDesktop
				command.Value = "72rem"
			} else {
				hero.node.Bindings["heading"] = DataBinding{SourceID: "legacy", Path: "title"}
			}
			after, inverse, err := ApplyCommand(before, FixtureRegistry(), command)
			if err != nil {
				t.Fatal(err)
			}
			raw, err := json.Marshal(inverse)
			if err != nil {
				t.Fatal(err)
			}
			var wire Command
			if err = json.Unmarshal(raw, &wire); err != nil {
				t.Fatal(err)
			}
			restored, _, err := ApplyCommand(after, FixtureRegistry(), wire)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(restored, before) {
				t.Fatalf("JSON-decoded %s inverse lost semantics: %s", inverse.Type, raw)
			}
		})
	}
}

func TestValidationDeepTreeAndStructuredErrors(t *testing.T) {
	doc := FixtureDocument()
	container := doc.Pages[0].Root.Children["default"][0].Children["default"][0]
	hero := container.Children["default"][0]
	parent := container
	for i := 0; i < 6000; i++ {
		kind, typ := NodeStack, "layout.stack"
		if i%2 == 1 {
			kind, typ = NodeContainer, "layout.container"
		}
		child := node("deep-"+fmtInt(i), kind, typ, map[string]any{}, map[string][]*Node{"default": {}}, "")
		parent.Children["default"] = []*Node{child}
		parent = child
	}
	parent.Children["default"] = []*Node{hero}
	if errs := ValidateDocument(doc, FixtureRegistry()); len(errs) != 0 {
		t.Fatalf("deep valid tree: %+v", errs[:min(3, len(errs))])
	}
	hero.ID = container.ID
	errs := ValidateDocument(doc, FixtureRegistry())
	found := false
	for _, e := range errs {
		if e.Code == "node_id_duplicate" && strings.HasSuffix(e.Path, ".id") {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected structured duplicate error, got %+v", errs)
	}
}
func fmtInt(i int) string {
	if i == 0 {
		return "0"
	}
	b := make([]byte, 0, 8)
	for i > 0 {
		b = append(b, byte('0'+i%10))
		i /= 10
	}
	for x, y := 0, len(b)-1; x < y; x, y = x+1, y-1 {
		b[x], b[y] = b[y], b[x]
	}
	return string(b)
}

func TestRegistryExactVersionsAndConfiguration(t *testing.T) {
	r := NewRegistry()
	d := ComponentDescriptor{Type: "x", Version: 1, NodeKind: NodeComponent, AllowedParents: []string{}, Slots: map[string]SlotDescriptor{"__proto__": {Accepts: []string{}, Min: 0}}, DefaultProps: map[string]any{}}
	if err := r.Register(d); err != nil {
		t.Fatal(err)
	}
	if _, ok := r.Get("x", 1); !ok {
		t.Fatal("exact version missing")
	}
	if _, ok := r.Get("x", 2); ok {
		t.Fatal("registry fell back across versions")
	}
	if err := r.Register(d); err == nil {
		t.Fatal("expected duplicate error")
	}
	bad := NewRegistry()
	if err := bad.Register(ComponentDescriptor{Type: "bad", Version: 1, NodeKind: NodeKind("widget"), AllowedParents: []string{}, Slots: map[string]SlotDescriptor{}, DefaultProps: map[string]any{}}); err == nil {
		t.Fatal("expected invalid node kind")
	}
}

func TestMigrationContinuityOwnershipAndValidation(t *testing.T) {
	r := NewMigrationRegistry()
	if err := r.Register(1, 3, func(v map[string]any) (map[string]any, error) { return v, nil }); err == nil {
		t.Fatal("expected non-contiguous rejection")
	}
	if err := r.Register(1, 2, func(v map[string]any) (map[string]any, error) {
		v["schemaVersion"] = 2
		v["nested"].(map[string]any)["changed"] = true
		return v, nil
	}); err != nil {
		t.Fatal(err)
	}
	input := map[string]any{"schemaVersion": 1, "nested": map[string]any{"changed": false}}
	out, err := RunMigrations(input, 2, r)
	if err != nil {
		t.Fatal(err)
	}
	if input["nested"].(map[string]any)["changed"] != false || out["nested"].(map[string]any)["changed"] != true {
		t.Fatal("migration ownership broken")
	}
	if err = r.Register(1, 2, func(v map[string]any) (map[string]any, error) { return v, nil }); err == nil {
		t.Fatal("expected duplicate registration error")
	}
	missing := NewMigrationRegistry()
	if _, err = RunMigrations(map[string]any{"schemaVersion": 1}, 2, missing); err == nil {
		t.Fatal("expected missing step")
	}
	bad := NewMigrationRegistry()
	_ = bad.Register(1, 2, func(v map[string]any) (map[string]any, error) { return v, nil })
	if _, err = RunMigrations(map[string]any{"schemaVersion": 1}, 2, bad); err == nil {
		t.Fatal("expected non-advancing migration rejection")
	}
	doc := FixtureDocument()
	migrated, err := MigrateDocument(doc, FixtureRegistry())
	if err != nil {
		t.Fatal(err)
	}
	migrated.GlobalSettings.DefaultThemeID = "changed"
	if doc.GlobalSettings.DefaultThemeID == "changed" {
		t.Fatal("migrate returned aliased document")
	}
}

func TestRawJSONMigrationRunsBeforeTypedDocumentDecode(t *testing.T) {
	metadata, canonical, err := InspectRawDocumentJSON([]byte(`{"id":"legacy-doc","templatePackageId":"personal-site","schemaVersion":1,"revision":0,"legacy":{"kept":true}}`))
	if err != nil || metadata.ID != "legacy-doc" || metadata.TemplatePackageID != "personal-site" || metadata.SchemaVersion != 1 || metadata.Revision != 0 || string(canonical) != `{"id":"legacy-doc","templatePackageId":"personal-site","schemaVersion":1,"revision":0,"legacy":{"kept":true}}` {
		t.Fatalf("raw inspection metadata=%#v canonical=%s err=%v", metadata, canonical, err)
	}
	migrations := NewMigrationRegistry()
	if err := migrations.Register(1, 2, func(value map[string]any) (map[string]any, error) {
		value["schemaVersion"] = json.Number("2")
		value["name"] = value["legacyName"]
		delete(value, "legacyName")
		return value, nil
	}); err != nil {
		t.Fatal(err)
	}
	migrated, err := MigrateRawJSON([]byte(`{"legacyName":"renamed","schemaVersion":1}`), 2, migrations)
	if err != nil || string(migrated) != `{"name":"renamed","schemaVersion":2}` {
		t.Fatalf("raw migration result=%s err=%v", migrated, err)
	}
	if _, err := RunMigrations(map[string]any{"schemaVersion": json.Number("1")}, 2, migrations); err != nil {
		t.Fatalf("json.Number schema version was rejected: %v", err)
	}
	if _, err := RunMigrations(map[string]any{"schemaVersion": json.Number("1.0")}, 2, migrations); err == nil {
		t.Fatal("fractional lexical schema version was accepted")
	}

	current, err := json.Marshal(FixtureDocument())
	if err != nil {
		t.Fatal(err)
	}
	document, err := MigrateRawDocumentJSON(current, nil, FixtureRegistry())
	if err != nil || document.ID != FixtureDocument().ID {
		t.Fatalf("current raw document result=%#v err=%v", document, err)
	}
	var currentMap map[string]any
	decoder := json.NewDecoder(bytes.NewReader(current))
	decoder.UseNumber()
	if err := decoder.Decode(&currentMap); err != nil {
		t.Fatal(err)
	}
	currentMap["legacyUnknown"] = true
	unknown, err := json.Marshal(currentMap)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := MigrateRawDocumentJSON(unknown, nil, FixtureRegistry()); err == nil || !strings.Contains(err.Error(), "decode migrated builder document") || !strings.Contains(err.Error(), "legacyUnknown") {
		t.Fatalf("unknown field reached typed document: %v", err)
	}
}

func TestUpdatePropsRoundTrip(t *testing.T) {
	before := FixtureDocument()
	after, inverse, err := ApplyCommand(before, FixtureRegistry(), Command{
		Type:       CommandUpdateProps,
		NodeID:     "hero-main",
		Patch:      map[string]any{"alignment": "center"},
		RemoveKeys: []string{"subtitle"},
	})
	if err != nil {
		t.Fatal(err)
	}
	restored, _, err := ApplyCommand(after, FixtureRegistry(), inverse)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(restored, before) {
		t.Fatal("inverse did not restore document")
	}
}

func TestUpdatePropsRemoveKeysWireAndValidation(t *testing.T) {
	before := FixtureDocument()
	raw := []byte(`{"type":"UpdateProps","nodeId":"hero-main","patch":{"alignment":"center"},"removeKeys":["subtitle"]}`)
	var command Command
	if err := json.Unmarshal(raw, &command); err != nil {
		t.Fatal(err)
	}
	after, inverse, err := ApplyCommand(before, FixtureRegistry(), command)
	if err != nil {
		t.Fatal(err)
	}
	hero, _ := locate(&after, "hero-main")
	if _, ok := hero.node.Props["subtitle"]; ok {
		t.Fatal("removeKeys did not delete property")
	}
	encoded, err := json.Marshal(command)
	if err != nil || !bytes.Contains(encoded, []byte(`"removeKeys"`)) {
		t.Fatalf("removeKeys missing from wire: %s %v", encoded, err)
	}
	restored, _, err := ApplyCommand(after, FixtureRegistry(), inverse)
	if err != nil || !reflect.DeepEqual(restored, before) {
		t.Fatal("inverse did not restore props")
	}

	bad := []string{
		`{"type":"UpdateProps","nodeId":"hero-main","patch":{"x":null},"removeKeys":["x"]}`,
		`{"type":"UpdateProps","nodeId":"hero-main","patch":{},"removeKeys":["x","x"]}`,
		`{"type":"UpdateProps","nodeId":"hero-main","patch":{},"removeKeys":[""]}`,
	}
	for _, input := range bad {
		var invalid Command
		if err := json.Unmarshal([]byte(input), &invalid); err == nil {
			t.Fatalf("invalid command accepted: %s", input)
		}
	}
}

func TestCommandsHandleNilNodeMapsWithoutPanicking(t *testing.T) {
	commands := []Command{{Type: CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"x": 1}}, {Type: CommandUpdateResponsiveValue, NodeID: "hero-main", Property: "width", Breakpoint: BreakpointMobile, Value: "100%"}, {Type: CommandBindDataSource, NodeID: "hero-main", Property: "heading", Binding: &DataBinding{SourceID: "profile", Path: "name"}}}
	for _, command := range commands {
		t.Run(string(command.Type), func(t *testing.T) {
			before := FixtureDocument()
			hero, _ := locate(&before, "hero-main")
			hero.node.Props = nil
			hero.node.Responsive = nil
			hero.node.Bindings = nil
			snapshot, err := cloneDocument(before)
			if err != nil {
				t.Fatal(err)
			}
			after, inverse, err := ApplyCommand(before, FixtureRegistry(), command)
			if err != nil {
				t.Fatalf("command returned error: %v", err)
			}
			restored, _, err := ApplyCommand(after, FixtureRegistry(), inverse)
			if err != nil {
				t.Fatalf("inverse returned error: %v", err)
			}
			if !reflect.DeepEqual(restored, snapshot) {
				t.Fatalf("nil-map inverse did not restore document")
			}
			if !reflect.DeepEqual(before, snapshot) {
				t.Fatalf("command mutated input")
			}
		})
	}
}

func TestCloneJSONValuePreservesDynamicTypesAndReturnsErrors(t *testing.T) {
	input := map[string]any{"number": json.Number("42"), "named": namedString("hello"), "bool": namedBool(true), "map": map[string]interfaceWithMethod{"value": namedString("mapped")}, "slice": []interfaceWithMethod{namedBool(false)}, "array": [1]interfaceWithMethod{namedString("array")}}
	cloned, err := cloneJSONValue(input)
	if err != nil {
		t.Fatal(err)
	}
	got := cloned.(map[string]any)
	if _, ok := got["number"].(json.Number); !ok {
		t.Fatalf("json.Number became %T", got["number"])
	}
	raw, err := json.Marshal(got["number"])
	if err != nil || string(raw) != "42" {
		t.Fatalf("json.Number JSON semantics lost: %s %v", raw, err)
	}
	if _, ok := got["named"].(namedString); !ok {
		t.Fatalf("named string became %T", got["named"])
	}
	if _, ok := got["bool"].(namedBool); !ok {
		t.Fatalf("named bool became %T", got["bool"])
	}
	if got["map"].(map[string]interfaceWithMethod)["value"].marker() != "mapped" || got["slice"].([]interfaceWithMethod)[0].marker() != "false" {
		t.Fatal("typed interface container lost dynamic value")
	}
	for _, unsupported := range []any{make(chan int), func() {}, struct{ X int }{1}, new(string)} {
		if _, err = cloneJSONValue(unsupported); err == nil {
			t.Fatalf("unsupported %T was accepted", unsupported)
		}
	}
}

func TestRegistriesAreZeroValueSafeAndNilReceiverSafe(t *testing.T) {
	d := ComponentDescriptor{Type: "x", Version: 1, NodeKind: NodeComponent, AllowedParents: []string{}, Slots: map[string]SlotDescriptor{}, DefaultProps: map[string]any{}}
	var zero Registry
	if err := zero.Register(d); err != nil {
		t.Fatal(err)
	}
	if _, ok := zero.Get("x", 1); !ok {
		t.Fatal("zero Registry did not store descriptor")
	}
	var nilRegistry *Registry
	if err := nilRegistry.Register(d); err == nil {
		t.Fatal("nil Register must return error")
	}
	if _, ok := nilRegistry.Get("x", 1); ok {
		t.Fatal("nil Get returned descriptor")
	}
	if nilRegistry.CanPlace("x", "p", "s") {
		t.Fatal("nil CanPlace must be false")
	}
	if err := nilRegistry.ValidateConfiguration(); err == nil {
		t.Fatal("nil ValidateConfiguration must return error")
	}
	if got := nilRegistry.List(); got != nil {
		t.Fatalf("nil List=%v", got)
	}
	var migrations MigrationRegistry
	if err := migrations.Register(1, 2, func(v map[string]any) (map[string]any, error) { v["schemaVersion"] = 2; return v, nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := RunMigrations(map[string]any{"schemaVersion": 1}, 2, &migrations); err != nil {
		t.Fatal(err)
	}
	var nilMigrations *MigrationRegistry
	if err := nilMigrations.Register(1, 2, func(v map[string]any) (map[string]any, error) { return v, nil }); err == nil {
		t.Fatal("nil migration Register must return error")
	}
}

func TestRegistryConfigurationErrorOrderIsStable(t *testing.T) {
	for run := 0; run < 20; run++ {
		r := NewRegistry()
		_ = r.Register(ComponentDescriptor{Type: "x", Version: 1, NodeKind: NodeComponent, AllowedParents: []string{}, Slots: map[string]SlotDescriptor{"zeta": {Accepts: []string{"missing-z"}}, "alpha": {Accepts: []string{"missing-a"}}}, DefaultProps: map[string]any{}})
		err := r.ValidateConfiguration()
		if err == nil || !strings.Contains(err.Error(), "slot alpha accepts unknown type missing-a") {
			t.Fatalf("unstable first error on run %d: %v", run, err)
		}
	}
}

func TestMigrationWrapsStepError(t *testing.T) {
	sentinel := errors.New("sentinel migration failure")
	r := NewMigrationRegistry()
	_ = r.Register(1, 2, func(map[string]any) (map[string]any, error) { return nil, sentinel })
	_, err := RunMigrations(map[string]any{"schemaVersion": 1}, 2, r)
	if !errors.Is(err, sentinel) {
		t.Fatalf("errors.Is failed: %v", err)
	}
	if !strings.Contains(err.Error(), "migrate schema 1 to 2") {
		t.Fatalf("missing migration context: %v", err)
	}
}
