package builder

import (
	_ "embed"
	"encoding/json"
	"reflect"
	"testing"
)

//go:embed testdata/personal-site-component-cases.json
var personalSiteComponentCasesJSON []byte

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
