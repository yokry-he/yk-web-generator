package builder

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestFixtureValidates(t *testing.T) {
	document := FixtureDocument()
	if problems := ValidateDocument(document, FixtureRegistry()); len(problems) != 0 {
		t.Fatalf("expected valid fixture, got %+v", problems)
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

func TestUpdatePropsRoundTrip(t *testing.T) {
	before := FixtureDocument()
	after, inverse, err := ApplyCommand(before, FixtureRegistry(), Command{
		Type:   CommandUpdateProps,
		NodeID: "hero-main",
		Patch:  map[string]any{"alignment": "center"},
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
