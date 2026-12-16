package builder

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"reflect"
	"testing"
)

//go:embed testdata/personal-site-component-cases.json
var personalSiteComponentCasesJSON []byte

//go:embed testdata/personal-site-business-descriptors.json
var personalSiteBusinessDescriptorsJSON []byte

//go:embed testdata/asset-kind-cases.json
var assetKindCasesJSON []byte

type assetKindContractFixture struct {
	Assets     []AssetDescriptor `json:"assets"`
	Collisions []struct {
		Name  string          `json:"name"`
		Asset AssetDescriptor `json:"asset"`
	} `json:"collisions"`
	Cases []struct {
		Name        string   `json:"name"`
		Value       string   `json:"value"`
		SchemaKinds []string `json:"schemaKinds"`
		Valid       bool     `json:"valid"`
	} `json:"cases"`
}

type personalSiteComponentCase struct {
	Name      string         `json:"name"`
	Valid     bool           `json:"valid"`
	ErrorCode string         `json:"errorCode"`
	Props     map[string]any `json:"props"`
	Effects   []EffectConfig `json:"effects"`
}

type personalSiteDescriptorCase struct {
	Name       string          `json:"name"`
	Valid      bool            `json:"valid"`
	Descriptor json.RawMessage `json:"descriptor"`
}

type personalSiteSharedCases struct {
	ComponentCases  []personalSiteComponentCase  `json:"componentCases"`
	DescriptorCases []personalSiteDescriptorCase `json:"descriptorCases"`
}

func loadPersonalSiteSharedCases(t *testing.T) personalSiteSharedCases {
	t.Helper()
	var fixture personalSiteSharedCases
	if err := json.Unmarshal(personalSiteComponentCasesJSON, &fixture); err != nil {
		t.Fatal(err)
	}
	return fixture
}

func TestPersonalSiteRegistryReturnsIndependentProductionRegistries(t *testing.T) {
	first := PersonalSiteRegistry()
	second := PersonalSiteRegistry()
	if first == second || len(first.List()) == 0 || len(first.List()) != len(second.List()) {
		t.Fatalf("production registries are not independent: first=%p second=%p", first, second)
	}
	if err := first.Register(testComponentDescriptor("test.extra")); err != nil {
		t.Fatal(err)
	}
	if _, ok := second.Get("test.extra", 1); ok {
		t.Fatal("production registry instances share mutable descriptors")
	}
	if len(FixtureRegistry().List()) != len(second.List()) {
		t.Fatal("fixture registry no longer aliases the production personal-site contract")
	}
}

func TestRegistryMatchesCrossLanguageCanonicalAssetKindCasesAndOwnsAliases(t *testing.T) {
	var fixture assetKindContractFixture
	if err := json.Unmarshal(assetKindCasesJSON, &fixture); err != nil {
		t.Fatal(err)
	}
	registry := NewRegistry()
	for _, asset := range fixture.Assets {
		if err := registry.RegisterAsset(asset); err != nil {
			t.Fatal(err)
		}
	}
	for _, testCase := range fixture.Cases {
		t.Run(testCase.Name, func(t *testing.T) {
			if got := registry.AssetValueMatches(PropertySchema{Kind: PropertyAsset, Kinds: testCase.SchemaKinds}, testCase.Value); got != testCase.Valid {
				t.Fatalf("AssetValueMatches=%v want=%v", got, testCase.Valid)
			}
		})
	}
	for _, collision := range fixture.Collisions {
		t.Run(collision.Name, func(t *testing.T) {
			if err := registry.RegisterAsset(collision.Asset); err == nil {
				t.Fatalf("cross-namespace collision accepted: %+v", collision.Asset)
			}
		})
	}
	resolved, ok := registry.ResolveAsset("profile-portrait")
	if !ok || resolved.Path != "/personal-site/v1/assets/profile-portrait.svg" || resolved.Kind != "image" {
		t.Fatalf("resolver=%+v ok=%v", resolved, ok)
	}
	if err := registry.RegisterAsset(AssetDescriptor{ID: "profile-portrait", Path: "/other.svg", Kind: "image"}); err == nil {
		t.Fatal("duplicate asset ID was accepted")
	}
	if err := registry.RegisterAsset(AssetDescriptor{ID: "other", Path: "/personal-site/v1/assets/profile-portrait.svg", Kind: "image"}); err == nil {
		t.Fatal("duplicate asset path was accepted")
	}
}

func TestPersonalSiteUpdatePropsUsesTrustedCanonicalAssetKind(t *testing.T) {
	before := FixtureDocument()
	hero, ok := locate(&before, "hero-main")
	if !ok {
		t.Fatal("fixture hero is missing")
	}
	hero.node.ComponentType = "profile-summary"
	hero.node.Children = map[string][]*Node{}
	hero.node.Effects = nil
	descriptor, ok := PersonalSiteRegistry().Get("profile-summary", 1)
	if !ok {
		t.Fatal("profile-summary descriptor is missing")
	}
	hero.node.Props = descriptor.DefaultProps
	registry := PersonalSiteRegistry()
	if _, _, err := ApplyCommand(before, registry, Command{Type: CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"avatar": "/personal-site/v1/assets/profile-portrait.svg"}}); err != nil {
		t.Fatalf("trusted SVG image rejected: %v", err)
	}
	for _, value := range []string{"/personal-site/v1/assets/unknown.svg", "profile-portrait.svg"} {
		if _, _, err := ApplyCommand(before, registry, Command{Type: CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"avatar": value}}); err == nil {
			t.Fatalf("untrusted asset %q accepted", value)
		}
	}
}

func TestPersonalSiteRegistryMatchesCrossLanguageComponentCases(t *testing.T) {
	for _, testCase := range loadPersonalSiteSharedCases(t).ComponentCases {
		t.Run(testCase.Name, func(t *testing.T) {
			document := FixtureDocument()
			hero, ok := locate(&document, "hero-main")
			if !ok {
				t.Fatal("hero fixture is missing")
			}
			hero.node.Props = testCase.Props
			hero.node.Effects = testCase.Effects
			errors := ValidateDocument(document, PersonalSiteRegistry())
			if testCase.Valid {
				if len(errors) != 0 {
					t.Fatalf("valid fixture rejected: %+v", errors)
				}
				return
			}
			for _, validationError := range errors {
				if validationError.Code == testCase.ErrorCode {
					return
				}
			}
			t.Fatalf("missing error %s: %+v", testCase.ErrorCode, errors)
		})
	}
}

func TestComponentRegistryMatchesCrossLanguageDescriptorPayloads(t *testing.T) {
	for _, testCase := range loadPersonalSiteSharedCases(t).DescriptorCases {
		t.Run(testCase.Name, func(t *testing.T) {
			registry := NewRegistry()
			if err := registry.RegisterEffect(ComponentEffectDescriptor{ID: "scroll-reveal", Conflicts: []string{}}); err != nil {
				t.Fatal(err)
			}
			var descriptor ComponentDescriptor
			err := json.Unmarshal(testCase.Descriptor, &descriptor)
			if err == nil {
				err = registry.Register(descriptor)
			}
			if err == nil {
				err = registry.ValidateConfiguration()
			}
			if testCase.Valid && err != nil {
				t.Fatalf("valid descriptor rejected: %v", err)
			}
			if !testCase.Valid && err == nil {
				t.Fatal("invalid descriptor accepted")
			}
			if testCase.Name == "dynamic business keys named like prototype fields" && err == nil {
				for _, key := range []string{"__proto__", "constructor", "prototype"} {
					if _, ok := descriptor.Slots[key]; !ok {
						t.Fatalf("slot business key %q was not preserved", key)
					}
					if _, ok := descriptor.DefaultProps[key]; !ok {
						t.Fatalf("default property business key %q was not preserved", key)
					}
					if _, ok := descriptor.PropertySchemas[key]; !ok {
						t.Fatalf("property schema business key %q was not preserved", key)
					}
				}
			}
		})
	}
}

func TestPersonalSiteHeroDescriptorHasExactPackageMetadata(t *testing.T) {
	descriptor, ok := PersonalSiteRegistry().Get("content.hero", 1)
	if !ok {
		t.Fatal("hero descriptor is missing")
	}
	wantSchemas := map[string]PropertySchema{
		"eyebrow": {Kind: PropertyText, Required: false, MaxLength: 60},
		"heading": {Kind: PropertyText, Required: true, MaxLength: 120},
	}
	if !reflect.DeepEqual(descriptor.PropertySchemas, wantSchemas) {
		t.Fatalf("property schemas = %#v", descriptor.PropertySchemas)
	}
	if !reflect.DeepEqual(descriptor.AllowedEffects, []string{"scroll-reveal", "particle-field", "shader-gradient"}) {
		t.Fatalf("allowed effects = %#v", descriptor.AllowedEffects)
	}
	if descriptor.Accessibility.Label != "Hero" || descriptor.PerformanceTier != 1 {
		t.Fatalf("descriptor metadata = %#v tier=%d", descriptor.Accessibility, descriptor.PerformanceTier)
	}
}

func TestPersonalSiteRegistryIncludesCoreContentContracts(t *testing.T) {
	registry := PersonalSiteRegistry()
	ids := []string{"site-header", "site-footer", "profile-summary", "project-list", "case-study", "resume-timeline", "skill-matrix", "note-list", "contact-panel", "media-gallery"}
	for _, id := range ids {
		descriptor, ok := registry.Get(id, 1)
		if !ok {
			t.Fatalf("core descriptor %s@1 is missing", id)
		}
		if descriptor.NodeKind != NodeComponent || len(descriptor.AllowedParents) == 0 || len(descriptor.PropertySchemas) == 0 || len(descriptor.AllowedEffects) == 0 {
			t.Fatalf("core descriptor %s has incomplete contract: %#v", id, descriptor)
		}
		if descriptor.Accessibility.Label == "" || !descriptor.Accessibility.KeyboardOperable || descriptor.PerformanceTier < 1 || descriptor.PerformanceTier > 3 {
			t.Fatalf("core descriptor %s has invalid metadata: %#v", id, descriptor)
		}
	}
	projects, _ := registry.Get("project-list", 1)
	projectSchema := projects.PropertySchemas["projects"]
	if projectSchema.Kind != PropertyList || projectSchema.MaxItems != 24 || projectSchema.Item == nil || projectSchema.Item.Kind != PropertyObject {
		t.Fatalf("project list schema is not structured: %#v", projectSchema)
	}
	if !registry.CanPlace("project-list", "layout.container", "default") || !registry.CanPlace("site-header", "layout.slot", "default") {
		t.Fatal("core component placement contract is incomplete")
	}
}

func TestPersonalSiteRegistryIncludesExactBusinessComponentCatalog(t *testing.T) {
	var expected []ComponentDescriptor
	if err := json.Unmarshal(personalSiteBusinessDescriptorsJSON, &expected); err != nil {
		t.Fatal(err)
	}
	if len(expected) != 20 {
		t.Fatalf("business component catalog has %d descriptors", len(expected))
	}
	registry := PersonalSiteRegistry()
	for _, want := range expected {
		descriptor, ok := registry.Get(want.Type, want.Version)
		if !ok {
			t.Fatalf("business component %s@%d is missing", want.Type, want.Version)
		}
		if !reflect.DeepEqual(descriptor, want) {
			t.Fatalf("business component %s parity mismatch\n got: %#v\nwant: %#v", want.Type, descriptor, want)
		}
	}
}

func TestPersonalSiteRegistryValidatesStructuredCoreProps(t *testing.T) {
	document := FixtureDocument()
	hero, ok := locate(&document, "hero-main")
	if !ok {
		t.Fatal("hero fixture is missing")
	}
	hero.node.ComponentType = "project-list"
	hero.node.Props = map[string]any{
		"heading": "Selected work",
		"projects": []any{map[string]any{
			"slug": "atlas", "title": "Atlas", "summary": "A valid project.", "year": "2026",
		}},
	}
	hero.node.Effects = nil
	hero.node.Children = map[string][]*Node{}
	if errors := ValidateDocument(document, PersonalSiteRegistry()); len(errors) != 0 {
		t.Fatalf("valid structured core props rejected: %+v", errors)
	}
	hero.node.Props["projects"] = []any{map[string]any{
		"slug": "atlas", "title": "Atlas", "summary": "A valid project.", "year": "2026", "rawHtml": "<script>",
	}}
	errors := ValidateDocument(document, PersonalSiteRegistry())
	for _, validationError := range errors {
		if validationError.Code == "component_property_invalid" {
			return
		}
	}
	t.Fatalf("structured unknown property was not rejected: %+v", errors)
}

func TestComponentRegistryAcceptsCompletePropertySchemaUnion(t *testing.T) {
	cases := []struct {
		name   string
		schema PropertySchema
		value  any
	}{
		{"text", PropertySchema{Kind: PropertyText, Required: true, MaxLength: 20}, "Hello"},
		{"number", PropertySchema{Kind: PropertyNumber, Min: 0, Max: 10}, 5},
		{"boolean", PropertySchema{Kind: PropertyBoolean}, true},
		{"enum", PropertySchema{Kind: PropertyEnum, Values: []string{"a", "b"}}, "a"},
		{"asset", PropertySchema{Kind: PropertyAsset, Kinds: []string{"image", "svg"}}, "asset_hero"},
		{"object", PropertySchema{Kind: PropertyObject, Fields: map[string]PropertySchema{
			"title":    {Kind: PropertyText, Required: true, MaxLength: 40},
			"featured": {Kind: PropertyBoolean},
		}}, map[string]any{"title": "Typed object", "featured": true}},
		{"list", PropertySchema{Kind: PropertyList, MaxItems: 3, Item: &PropertySchema{
			Kind:   PropertyObject,
			Fields: map[string]PropertySchema{"title": {Kind: PropertyText, Required: true, MaxLength: 40}},
		}}, []any{map[string]any{"title": "Typed list item"}}},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			descriptor := testComponentDescriptor("content.value")
			descriptor.DefaultProps = map[string]any{"value": testCase.value}
			descriptor.PropertySchemas = map[string]PropertySchema{"value": testCase.schema}
			if err := NewRegistry().Register(descriptor); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestComponentRegistryRejectsInvalidStructuredPropertyValues(t *testing.T) {
	schema := PropertySchema{Kind: PropertyList, MaxItems: 2, Item: &PropertySchema{
		Kind: PropertyObject,
		Fields: map[string]PropertySchema{
			"title":    {Kind: PropertyText, Required: true, MaxLength: 40},
			"featured": {Kind: PropertyBoolean},
		},
	}}
	cases := map[string]any{
		"unknown object field":          []any{map[string]any{"title": "Known", "extra": true}},
		"missing required object field": []any{map[string]any{"featured": true}},
		"list over its maximum":         []any{map[string]any{"title": "One"}, map[string]any{"title": "Two"}, map[string]any{"title": "Three"}},
	}
	for name, value := range cases {
		t.Run(name, func(t *testing.T) {
			descriptor := testComponentDescriptor("content.structured")
			descriptor.DefaultProps = map[string]any{"value": value}
			descriptor.PropertySchemas = map[string]PropertySchema{"value": schema}
			if err := NewRegistry().Register(descriptor); err == nil {
				t.Fatal("invalid structured property value was accepted")
			}
		})
	}
}

func TestComponentRegistryRejectsPropertySchemaBeyondMaximumDepth(t *testing.T) {
	schema := PropertySchema{Kind: PropertyText, MaxLength: 10}
	for range 9 {
		child := schema
		schema = PropertySchema{Kind: PropertyList, MaxItems: 1, Item: &child}
	}
	descriptor := testComponentDescriptor("content.deep")
	descriptor.DefaultProps = map[string]any{"value": []any{}}
	descriptor.PropertySchemas = map[string]PropertySchema{"value": schema}
	if err := NewRegistry().Register(descriptor); err == nil {
		t.Fatal("over-deep property schema was accepted")
	}
}

func TestComponentRegistryOwnsStructuredPropertySchemas(t *testing.T) {
	item := PropertySchema{Kind: PropertyObject, Fields: map[string]PropertySchema{
		"title": {Kind: PropertyText, Required: true, MaxLength: 40},
	}}
	descriptor := testComponentDescriptor("content.structured-owned")
	descriptor.DefaultProps = map[string]any{"items": []any{}}
	descriptor.PropertySchemas = map[string]PropertySchema{
		"items": {Kind: PropertyList, MaxItems: 3, Item: &item},
	}
	registry := NewRegistry()
	if err := registry.Register(descriptor); err != nil {
		t.Fatal(err)
	}
	item.Fields["title"] = PropertySchema{Kind: PropertyBoolean}
	stored, ok := registry.Get("content.structured-owned", 1)
	if !ok || stored.PropertySchemas["items"].Item.Fields["title"].Kind != PropertyText {
		t.Fatalf("registry leaked structured schema mutation: %#v", stored.PropertySchemas)
	}
}

func TestComponentRegistryEnforcesExactStructuredObjectFieldLimit(t *testing.T) {
	fields := make(map[string]PropertySchema, 101)
	value := make(map[string]any, 101)
	for index := range 100 {
		name := fmt.Sprintf("field%d", index)
		fields[name] = PropertySchema{Kind: PropertyBoolean}
		value[name] = true
	}
	descriptor := testComponentDescriptor("content.object-100")
	descriptor.DefaultProps = map[string]any{"value": value}
	descriptor.PropertySchemas = map[string]PropertySchema{"value": {Kind: PropertyObject, Fields: fields}}
	if err := NewRegistry().Register(descriptor); err != nil {
		t.Fatalf("100 object fields rejected: %v", err)
	}
	fields["field100"] = PropertySchema{Kind: PropertyBoolean}
	value["field100"] = true
	descriptor.Type = "content.object-101"
	if err := NewRegistry().Register(descriptor); err == nil {
		t.Fatal("101 object fields accepted")
	}
}

func TestComponentPropertyValuesUseECMAScriptWhitespaceSemantics(t *testing.T) {
	cases := []struct {
		name  string
		value string
		valid bool
	}{
		{"FEFF-only", "\uFEFF", false},
		{"U+0085", "\u0085", true},
		{"astral", "😀", true},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			textValid := propertyValueMatches(PropertySchema{Kind: PropertyText, Required: true, MaxLength: 4}, testCase.value)
			assetValid := propertyValueMatches(PropertySchema{Kind: PropertyAsset, Kinds: []string{"image"}}, testCase.value)
			if textValid != testCase.valid || assetValid != testCase.valid {
				t.Fatalf("text=%t asset=%t want=%t", textValid, assetValid, testCase.valid)
			}
		})
	}
}

func TestComponentPropertyValuesRequireOwnBusinessKeys(t *testing.T) {
	fields := map[string]PropertySchema{
		"constructor": {Kind: PropertyText, Required: true, MaxLength: 20},
		"__proto__":   {Kind: PropertyText, Required: true, MaxLength: 20},
		"prototype":   {Kind: PropertyText, Required: true, MaxLength: 20},
	}
	schema := PropertySchema{Kind: PropertyObject, Fields: fields}
	for _, missingKey := range []string{"constructor", "__proto__", "prototype"} {
		t.Run(missingKey, func(t *testing.T) {
			value := map[string]any{"constructor": "owned", "__proto__": "owned", "prototype": "owned"}
			delete(value, missingKey)
			if propertyValueMatches(schema, value) {
				t.Fatal("missing required own business key was accepted")
			}
			value[missingKey] = "owned"
			if !propertyValueMatches(schema, value) {
				t.Fatal("present required own business key was rejected")
			}
			value[missingKey] = 42
			if propertyValueMatches(schema, value) {
				t.Fatal("invalid nested business-key value was accepted")
			}
		})
	}
}

func TestPersonalSiteComposableCardPlacementAndProps(t *testing.T) {
	registry := PersonalSiteRegistry()
	card, ok := registry.Get("layout.card", 1)
	if !ok || card.NodeKind != NodeContainer || card.DefaultProps["tone"] != "surface" {
		t.Fatal("缺少卡片容器描述符")
	}
	for _, child := range []string{"content.image", "content.heading", "content.text", "content.button", "project.instance"} {
		for _, parent := range []string{"layout.container", "layout.grid", "layout.stack", "layout.slot", "layout.card"} {
			if !registry.CanPlace(child, parent, "default") {
				t.Errorf("%s 不能插入 %s", child, parent)
			}
		}
	}
	instance, _ := registry.Get("project.instance", 1)
	if !registry.CanPlace("project.instance", "layout.section", "default") || len(instance.Slots) != 0 || instance.PropertySchemas["values"].MaxLength != 262144 {
		t.Fatal("项目组件引用的容器或属性契约错误")
	}
	if registry.CanPlace("layout.card", "layout.card", "default") {
		t.Fatal("卡片不允许直接包含卡片")
	}
}

func TestPersonalSiteGridDefaultsAllowExistingPages(t *testing.T) {
	registry := PersonalSiteRegistry()
	grid, _ := registry.Get("layout.grid", 1)
	if grid.DefaultProps["flow"] != "columns" || grid.PropertySchemas["gap"].Kind != PropertyNumber {
		t.Fatal("新网格缺少分栏或间距契约")
	}
}
