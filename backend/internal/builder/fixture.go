package builder

func node(id string, kind NodeKind, typ string, props map[string]any, children map[string][]*Node, label string) *Node {
	return &Node{ID: id, Kind: kind, ComponentType: typ, ComponentVersion: 1, Props: props, Styles: map[string]ResponsiveValue{}, Responsive: map[string]ResponsiveValue{}, Effects: []EffectConfig{}, Bindings: map[string]DataBinding{}, Visibility: ResponsiveValue{Base: true}, Editor: EditorMetadata{Label: label}, Children: children}
}

// FixtureDocument builds a fresh deterministic v1 document. No returned map,
// slice, or node pointer is shared with another invocation.
func FixtureDocument() Document {
	hero := node("hero-main", NodeComponent, "content.hero", map[string]any{"eyebrow": "Personal site", "heading": "Build a memorable personal presence"}, map[string][]*Node{"default": {}}, "Main hero")
	container := node("home-hero-container", NodeContainer, "layout.container", map[string]any{}, map[string][]*Node{"default": {hero}}, "Hero container")
	section := node("home-hero-section", NodeSection, "layout.section", map[string]any{}, map[string][]*Node{"default": {container}}, "Hero section")
	root := node("home-page-root", NodePageRoot, "layout.page-root", map[string]any{}, map[string][]*Node{"default": {section}}, "Home page")
	return Document{ID: "builder-fixture-v1", ProjectID: "fixture-project", TemplatePackageID: "personal-site", SchemaVersion: 1, Revision: 0, GlobalSettings: GlobalSettings{DefaultThemeID: "personal-light", Breakpoints: []BreakpointDefinition{{BreakpointMobile, 0}, {BreakpointTablet, 768}, {BreakpointDesktop, 1200}}, Typography: Typography{"Inter", "Inter", "JetBrains Mono"}, SEODefaults: SEODefaults{" | Personal Site", "A personal site built with the visual builder."}}, DataSources: map[string]any{}, AssetIDs: []string{}, Pages: []Page{{ID: "home-page", Key: "home", Title: "Home", RoutePath: "/", SEO: PageSEO{"Home", "A personal site home page."}, Root: root}}}
}

// FixtureRegistry returns a fresh registry matching FixtureDocument.
func FixtureRegistry() *Registry {
	r := NewRegistry()
	max1 := 1
	max0 := 0
	ds := []ComponentDescriptor{
		{"layout.page-root", 1, NodePageRoot, []string{}, map[string]SlotDescriptor{"default": {[]string{"layout.section"}, 1, &max1}}, map[string]any{}},
		{"layout.section", 1, NodeSection, []string{"layout.page-root"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.grid", "layout.stack", "layout.slot"}, 1, nil}}, map[string]any{}},
		{"layout.container", 1, NodeContainer, []string{"layout.section", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"layout.grid", "layout.stack", "layout.slot", "content.hero"}, 0, nil}}, map[string]any{}},
		{"layout.grid", 1, NodeGrid, []string{"layout.section", "layout.container", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.stack", "layout.slot"}, 0, nil}}, map[string]any{}},
		{"layout.stack", 1, NodeStack, []string{"layout.section", "layout.container", "layout.grid"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.grid", "layout.slot", "content.hero"}, 0, nil}}, map[string]any{}},
		{"layout.slot", 1, NodeSlot, []string{"layout.section", "layout.container", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"content.hero"}, 0, nil}}, map[string]any{}},
		{"content.hero", 1, NodeComponent, []string{"layout.container", "layout.stack", "layout.slot"}, map[string]SlotDescriptor{"default": {[]string{}, 0, &max0}}, map[string]any{"eyebrow": "Personal site", "heading": "Build a memorable personal presence"}}}
	for _, d := range ds {
		if err := r.Register(d); err != nil {
			panic(err)
		}
	}
	if err := r.ValidateConfiguration(); err != nil {
		panic(err)
	}
	return r
}
