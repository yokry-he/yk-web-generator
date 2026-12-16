package builder

import (
	_ "embed"
	"encoding/json"
	"slices"
	"sync"
)

// Go 和访客渲染器使用同一份基础组件契约，保证草稿校验和静态导出采用相同的属性与插槽。
//
//go:embed personal_site_registry_primitives.json
var personalPrimitiveJSON []byte

var personalPrimitiveDescriptors = sync.OnceValue(func() []ComponentDescriptor {
	var descriptors []ComponentDescriptor
	if err := json.Unmarshal(personalPrimitiveJSON, &descriptors); err != nil {
		panic(err)
	}
	return descriptors
})

// PersonalSiteRegistry returns the current production component contract for
// the provisional personal-site template package. Each call constructs an
// independently owned registry so request-scoped extensions cannot mutate the
// process-wide contract. Phase 4 can replace these descriptors without
// changing builderapp or storage ports.
func PersonalSiteRegistry() *Registry {
	registry := NewRegistry()
	for _, id := range []string{"gallery-map", "gallery-prototype", "hero-editorial", "hero-scene", "hero-split", "profile-portrait", "project-atlas", "project-signal"} {
		if err := registry.RegisterAsset(AssetDescriptor{ID: id, Path: "/personal-site/v1/assets/" + id + ".svg", Kind: "image"}); err != nil {
			panic(err)
		}
	}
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
	coreTypes := []string{"site-header", "site-footer", "profile-summary", "project-list", "case-study", "resume-timeline", "skill-matrix", "note-list", "contact-panel", "media-gallery"}
	showcaseTypes := []string{"editorial-hero", "split-hero", "scene-hero-3d", "project-wall-3d", "horizontal-case-gallery", "bento-project-grid", "interactive-career-timeline", "skill-constellation", "contribution-heatmap", "fluid-photo-gallery"}
	businessTypes := append(append([]string{}, coreTypes...), showcaseTypes...)
	contentTypes := append([]string{"layout.grid", "layout.stack", "layout.slot", "content.hero"}, businessTypes...)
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
		component("layout.container", NodeContainer, []string{"layout.section", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {Accepts: contentTypes, Min: 0}}, map[string]any{}),
		component("layout.grid", NodeGrid, []string{"layout.section", "layout.container", "layout.stack"}, map[string]SlotDescriptor{"default": {Accepts: []string{"layout.container", "layout.stack", "layout.slot"}, Min: 0}}, map[string]any{}),
		component("layout.stack", NodeStack, []string{"layout.section", "layout.container", "layout.grid"}, map[string]SlotDescriptor{"default": {Accepts: append([]string{"layout.container", "layout.grid", "layout.slot", "content.hero"}, businessTypes...), Min: 0}}, map[string]any{}),
		component("layout.slot", NodeSlot, []string{"layout.section", "layout.container", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {Accepts: append([]string{"content.hero"}, businessTypes...), Min: 0}}, map[string]any{}),
	}
	hero := component("content.hero", NodeComponent, []string{"layout.container", "layout.stack", "layout.slot"}, map[string]SlotDescriptor{"default": {Accepts: []string{}, Min: 0, Max: &maxZero}}, map[string]any{"eyebrow": "Personal site", "heading": "Build a memorable personal presence"})
	hero.PropertySchemas = map[string]PropertySchema{
		"eyebrow": {Kind: PropertyText, Required: false, MaxLength: 60},
		"heading": {Kind: PropertyText, Required: true, MaxLength: 120},
	}
	hero.AllowedEffects = []string{"scroll-reveal", "particle-field", "shader-gradient"}
	hero.Accessibility = AccessibilityDescriptor{Label: "Hero"}
	descriptors = append(descriptors, hero)
	text := func(required bool, maxLength int) PropertySchema {
		return PropertySchema{Kind: PropertyText, Required: required, MaxLength: maxLength}
	}
	asset := func() PropertySchema { return PropertySchema{Kind: PropertyAsset, Kinds: []string{"image"}} }
	object := func(fields map[string]PropertySchema) PropertySchema {
		return PropertySchema{Kind: PropertyObject, Fields: fields}
	}
	list := func(maxItems int, item PropertySchema) PropertySchema {
		return PropertySchema{Kind: PropertyList, MaxItems: maxItems, Item: &item}
	}
	number := func(min, max float64) PropertySchema {
		return PropertySchema{Kind: PropertyNumber, Min: min, Max: max}
	}
	core := func(typ, label string, defaults map[string]any, schemas map[string]PropertySchema, effects []string, tier int, alt bool) ComponentDescriptor {
		descriptor := component(typ, NodeComponent, []string{"layout.container", "layout.stack", "layout.slot"}, map[string]SlotDescriptor{}, defaults)
		descriptor.PropertySchemas = schemas
		descriptor.AllowedEffects = effects
		descriptor.Accessibility = AccessibilityDescriptor{Label: label, RequiresAltText: alt, KeyboardOperable: true}
		descriptor.PerformanceTier = tier
		return descriptor
	}
	descriptors = append(descriptors,
		core("site-header", "Site header", map[string]any{"brand": "Lin Chen", "navItems": []any{}}, map[string]PropertySchema{
			"brand": text(false, 60), "navItems": list(8, object(map[string]PropertySchema{"label": text(true, 32), "to": text(true, 120)})),
		}, []string{"scroll-reveal"}, 1, false),
		core("site-footer", "Site footer", map[string]any{"copyright": "© 2026 Lin Chen", "links": []any{}}, map[string]PropertySchema{
			"copyright": text(false, 120), "links": list(6, object(map[string]PropertySchema{"label": text(true, 32), "to": text(true, 120)})),
		}, []string{"scroll-reveal"}, 1, false),
		core("profile-summary", "Profile summary", map[string]any{
			"name": "Lin Chen", "role": "Design engineer", "summary": "I turn complex systems into useful, humane products.", "avatar": "/personal-site/v1/assets/profile-portrait.svg", "avatarAlt": "Portrait of Lin Chen",
		}, map[string]PropertySchema{
			"name": text(false, 80), "role": text(false, 100), "summary": text(false, 500), "avatar": asset(), "avatarAlt": text(true, 160),
		}, []string{"scroll-reveal", "spotlight-surface"}, 1, true),
		core("project-list", "Project list", map[string]any{"heading": "Selected work", "projects": []any{}}, map[string]PropertySchema{
			"heading": text(false, 100), "projects": list(24, object(map[string]PropertySchema{"slug": text(true, 80), "title": text(true, 100), "summary": text(true, 320), "year": text(false, 12)})),
		}, []string{"scroll-reveal", "depth-tilt"}, 1, false),
		core("case-study", "Case study", map[string]any{"title": "Project story", "summary": "Add the context behind the work.", "outcome": "", "sections": []any{}}, map[string]PropertySchema{
			"title": text(false, 120), "summary": text(false, 500), "outcome": text(false, 240), "sections": list(16, object(map[string]PropertySchema{"heading": text(true, 100), "body": text(true, 1200)})),
		}, []string{"scroll-reveal"}, 1, false),
		core("resume-timeline", "Resume timeline", map[string]any{"heading": "Experience", "entries": []any{}}, map[string]PropertySchema{
			"heading": text(false, 100), "entries": list(32, object(map[string]PropertySchema{"id": text(true, 80), "period": text(true, 40), "role": text(true, 100), "company": text(true, 100), "summary": text(true, 500)})),
		}, []string{"scroll-reveal"}, 1, false),
		core("skill-matrix", "Skill matrix", map[string]any{"heading": "Capabilities", "groups": []any{}}, map[string]PropertySchema{
			"heading": text(false, 100), "groups": list(12, object(map[string]PropertySchema{"name": text(true, 80), "skills": list(20, text(true, 80))})),
		}, []string{"scroll-reveal", "spotlight-surface"}, 1, false),
		core("note-list", "Note list", map[string]any{"heading": "Notes", "notes": []any{}}, map[string]PropertySchema{
			"heading": text(false, 100), "notes": list(40, object(map[string]PropertySchema{"slug": text(true, 100), "title": text(true, 140), "excerpt": text(true, 400), "date": text(false, 32)})),
		}, []string{"scroll-reveal"}, 1, false),
		core("contact-panel", "Contact panel", map[string]any{"heading": "Start a conversation", "message": "Tell me what you are working through.", "links": []any{}}, map[string]PropertySchema{
			"heading": text(false, 100), "message": text(false, 500), "links": list(12, object(map[string]PropertySchema{"label": text(true, 40), "href": text(true, 300)})),
		}, []string{"scroll-reveal", "magnetic-pointer"}, 1, false),
		core("media-gallery", "Media gallery", map[string]any{"heading": "Gallery", "items": []any{}}, map[string]PropertySchema{
			"heading": text(false, 100), "items": list(30, object(map[string]PropertySchema{"id": text(true, 80), "src": asset(), "alt": text(true, 180), "caption": text(false, 300)})),
		}, []string{"scroll-reveal", "image-distortion"}, 2, true),
	)
	ctaSchema := object(map[string]PropertySchema{"label": text(false, 48), "to": text(false, 180)})
	projectSchema := object(map[string]PropertySchema{
		"id": text(true, 80), "slug": text(true, 100), "title": text(true, 140), "summary": text(true, 500),
		"image": asset(), "imageAlt": text(true, 180), "year": text(false, 12),
	})
	descriptors = append(descriptors,
		core("editorial-hero", "Editorial hero", map[string]any{
			"heading": "Designing useful systems", "summary": "A focused introduction to a body of work.",
			"cta":   map[string]any{"label": "View projects", "to": "/projects"},
			"image": "/personal-site/v1/assets/hero-editorial.svg", "imageAlt": "Interface prototype arranged on a blue canvas",
		}, map[string]PropertySchema{
			"heading": text(false, 140), "summary": text(false, 420), "cta": ctaSchema,
			"image": asset(), "imageAlt": text(true, 180),
		}, []string{"kinetic-heading", "scroll-reveal"}, 1, true),
		core("split-hero", "Split hero", map[string]any{
			"heading": "Clear thinking, carefully made", "summary": "Introduce the work beside a strong visual.",
			"cta":   map[string]any{"label": "About me", "to": "/about"},
			"image": "/personal-site/v1/assets/hero-split.svg", "imageAlt": "Connected modules forming a systems map",
		}, map[string]PropertySchema{
			"heading": text(false, 140), "summary": text(false, 420), "cta": ctaSchema,
			"image": asset(), "imageAlt": text(true, 180),
		}, []string{"scroll-reveal", "magnetic-pointer"}, 1, true),
		core("scene-hero-3d", "Scene hero 3D", map[string]any{
			"heading": "Spatial work, accessible first", "summary": "A poster remains visible before any optional scene loads.",
			"poster": "/personal-site/v1/assets/hero-scene.svg", "posterAlt": "Layered spatial grid with connected project markers", "hotspots": []any{},
		}, map[string]PropertySchema{
			"heading": text(false, 140), "summary": text(false, 420), "poster": asset(), "posterAlt": text(true, 180),
			"hotspots": list(8, object(map[string]PropertySchema{"id": text(true, 80), "label": text(true, 60), "detail": text(true, 240)})),
		}, []string{"particle-field", "shader-gradient"}, 3, true),
		core("project-wall-3d", "Project wall 3D", map[string]any{"heading": "Project wall", "projects": []any{}}, map[string]PropertySchema{
			"heading": text(false, 120), "projects": list(18, projectSchema),
		}, []string{"project-orbit", "depth-tilt"}, 3, true),
		core("horizontal-case-gallery", "Horizontal case gallery", map[string]any{"heading": "Case studies", "cases": []any{}}, map[string]PropertySchema{
			"heading": text(false, 120), "cases": list(16, projectSchema),
		}, []string{"scroll-reveal"}, 2, true),
		core("bento-project-grid", "Bento project grid", map[string]any{"heading": "Selected projects", "projects": []any{}}, map[string]PropertySchema{
			"heading": text(false, 120), "projects": list(12, projectSchema),
		}, []string{"spotlight-surface", "depth-tilt"}, 2, true),
		core("interactive-career-timeline", "Interactive career timeline", map[string]any{"heading": "Career timeline", "entries": []any{}}, map[string]PropertySchema{
			"heading": text(false, 120),
			"entries": list(32, object(map[string]PropertySchema{"id": text(true, 80), "period": text(true, 40), "role": text(true, 120), "company": text(true, 120), "summary": text(true, 500)})),
		}, []string{"scroll-reveal"}, 1, false),
		core("skill-constellation", "Skill constellation", map[string]any{
			"heading": "Skill constellation", "summary": "A connected view of practical capabilities.", "skills": []any{},
		}, map[string]PropertySchema{
			"heading": text(false, 120), "summary": text(false, 420),
			"skills": list(24, object(map[string]PropertySchema{"id": text(true, 80), "name": text(true, 100), "group": text(true, 80)})),
		}, []string{"spotlight-surface", "magnetic-pointer"}, 2, false),
		core("contribution-heatmap", "Contribution heatmap", map[string]any{
			"heading": "Contribution rhythm", "summary": "A readable summary of work over time.", "weeks": []any{},
		}, map[string]PropertySchema{
			"heading": text(false, 120), "summary": text(false, 420),
			"weeks": list(53, object(map[string]PropertySchema{"id": text(true, 80), "label": text(true, 160), "count": number(0, 999)})),
		}, []string{"scroll-reveal"}, 1, false),
		core("fluid-photo-gallery", "Fluid photo gallery", map[string]any{
			"heading": "Photo gallery", "summary": "Images that keep their natural proportions.", "items": []any{},
		}, map[string]PropertySchema{
			"heading": text(false, 120), "summary": text(false, 420),
			"items": list(30, object(map[string]PropertySchema{"id": text(true, 80), "src": asset(), "alt": text(true, 180), "width": number(1, 10000), "height": number(1, 10000), "caption": text(false, 320)})),
		}, []string{"image-distortion"}, 2, true),
	)
	// 已有布局保留原有插槽规则，并接收新组件声明支持的父级。
	primitives := personalPrimitiveDescriptors()
	for i := range descriptors {
		parent := &descriptors[i]
		if parent.Type == "layout.grid" {
			// 历史网格未保存 flow，渲染器沿用原有纵向排版；新插入的网格默认分栏。
			parent.DefaultProps["flow"] = "columns"
			parent.PropertySchemas["flow"] = PropertySchema{Kind: PropertyEnum, Values: []string{"stack", "columns"}}
			parent.PropertySchemas["gap"] = number(0, 160)
		}
		for _, child := range primitives {
			if slices.Contains(child.AllowedParents, parent.Type) {
				slot := parent.Slots["default"]
				slot.Accepts = append(slot.Accepts, child.Type)
				parent.Slots["default"] = slot
			}
		}
	}
	descriptors = append(descriptors, primitives...)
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
