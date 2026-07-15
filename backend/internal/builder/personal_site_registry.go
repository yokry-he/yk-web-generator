package builder

// PersonalSiteRegistry returns the current production component contract for
// the provisional personal-site template package. Each call constructs an
// independently owned registry so request-scoped extensions cannot mutate the
// process-wide contract. Phase 4 can replace these descriptors without
// changing builderapp or storage ports.
func PersonalSiteRegistry() *Registry {
	registry := NewRegistry()
	maxOne := 1
	maxZero := 0
	descriptors := []ComponentDescriptor{
		{"layout.page-root", 1, NodePageRoot, []string{}, map[string]SlotDescriptor{"default": {[]string{"layout.section"}, 1, &maxOne}}, map[string]any{}},
		{"layout.section", 1, NodeSection, []string{"layout.page-root"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.grid", "layout.stack", "layout.slot"}, 1, nil}}, map[string]any{}},
		{"layout.container", 1, NodeContainer, []string{"layout.section", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"layout.grid", "layout.stack", "layout.slot", "content.hero"}, 0, nil}}, map[string]any{}},
		{"layout.grid", 1, NodeGrid, []string{"layout.section", "layout.container", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.stack", "layout.slot"}, 0, nil}}, map[string]any{}},
		{"layout.stack", 1, NodeStack, []string{"layout.section", "layout.container", "layout.grid"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.grid", "layout.slot", "content.hero"}, 0, nil}}, map[string]any{}},
		{"layout.slot", 1, NodeSlot, []string{"layout.section", "layout.container", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"content.hero"}, 0, nil}}, map[string]any{}},
		{"content.hero", 1, NodeComponent, []string{"layout.container", "layout.stack", "layout.slot"}, map[string]SlotDescriptor{"default": {[]string{}, 0, &maxZero}}, map[string]any{"eyebrow": "Personal site", "heading": "Build a memorable personal presence"}},
	}
	for _, descriptor := range descriptors {
		if err := registry.Register(descriptor); err != nil {
			panic(err)
		}
	}
	if err := registry.ValidateConfiguration(); err != nil {
		panic(err)
	}
	return registry
}
