package builder

// PersonalSiteRegistry returns the current production component contract for
// the provisional personal-site template package. Each call constructs an
// independently owned registry so request-scoped extensions cannot mutate the
// process-wide contract. Phase 4 can replace these descriptors without
// changing builderapp or storage ports.
func PersonalSiteRegistry() *Registry {
	registry := NewRegistry()
	for _, id := range []string{"scroll-reveal", "magnetic-pointer", "spotlight-surface", "kinetic-heading", "depth-tilt", "particle-field", "shader-gradient", "image-distortion", "project-orbit", "terminal-sequence"} {
		conflicts := []string{}
		if id == "particle-field" {
			conflicts = []string{"shader-gradient"}
		}
		if id == "shader-gradient" {
			conflicts = []string{"particle-field"}
		}
		if err := registry.RegisterEffect(ComponentEffectDescriptor{ID: id, Conflicts: conflicts}); err != nil {
			panic(err)
		}
	}
	maxOne := 1
	maxZero := 0
	component := func(typ string, kind NodeKind, parents []string, slots map[string]SlotDescriptor, defaults map[string]any) ComponentDescriptor {
		return ComponentDescriptor{
			Type: typ, Version: 1, NodeKind: kind, AllowedParents: parents,
			Slots: slots, DefaultProps: defaults, PropertySchemas: map[string]PropertySchema{},
			AllowedEffects: []string{}, Accessibility: AccessibilityDescriptor{Label: typ}, PerformanceTier: 1,
		}
	}
	descriptors := []ComponentDescriptor{
		component("layout.page-root", NodePageRoot, []string{}, map[string]SlotDescriptor{"default": {Accepts: []string{"layout.section"}, Min: 1, Max: &maxOne}}, map[string]any{}),
		component("layout.section", NodeSection, []string{"layout.page-root"}, map[string]SlotDescriptor{"default": {Accepts: []string{"layout.container", "layout.grid", "layout.stack", "layout.slot"}, Min: 1}}, map[string]any{}),
		component("layout.container", NodeContainer, []string{"layout.section", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {Accepts: []string{"layout.grid", "layout.stack", "layout.slot", "content.hero"}, Min: 0}}, map[string]any{}),
		component("layout.grid", NodeGrid, []string{"layout.section", "layout.container", "layout.stack"}, map[string]SlotDescriptor{"default": {Accepts: []string{"layout.container", "layout.stack", "layout.slot"}, Min: 0}}, map[string]any{}),
		component("layout.stack", NodeStack, []string{"layout.section", "layout.container", "layout.grid"}, map[string]SlotDescriptor{"default": {Accepts: []string{"layout.container", "layout.grid", "layout.slot", "content.hero"}, Min: 0}}, map[string]any{}),
		component("layout.slot", NodeSlot, []string{"layout.section", "layout.container", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {Accepts: []string{"content.hero"}, Min: 0}}, map[string]any{}),
	}
	hero := component("content.hero", NodeComponent, []string{"layout.container", "layout.stack", "layout.slot"}, map[string]SlotDescriptor{"default": {Accepts: []string{}, Min: 0, Max: &maxZero}}, map[string]any{"eyebrow": "Personal site", "heading": "Build a memorable personal presence"})
	hero.PropertySchemas = map[string]PropertySchema{
		"eyebrow": {Kind: PropertyText, Required: false, MaxLength: 60},
		"heading": {Kind: PropertyText, Required: true, MaxLength: 120},
	}
	hero.AllowedEffects = []string{"scroll-reveal", "particle-field", "shader-gradient"}
	hero.Accessibility = AccessibilityDescriptor{Label: "Hero"}
	descriptors = append(descriptors, hero)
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
