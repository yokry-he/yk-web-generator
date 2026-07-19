package generator

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

// themeV2TestDoc 构造一份合法 theme/v2 文档；调用方可逐键覆盖 light 变体。
func themeV2TestDoc(mutators ...func(map[string]any)) string {
	light := map[string]any{
		"bg": "#f6f7f4", "surface": "#ffffff", "ink": "#18211d", "muted": "#647067",
		"line": "#d9dfd8", "accent": "#475569", "accent2": "#334155", "focus": "#1d4ed8",
		"danger": "#b42318", "radius": "8px", "shadow": "0 18px 50px rgb(24 33 29 / 10%)",
		"fontBody": "Inter, ui-sans-serif, system-ui, sans-serif",
	}
	document := map[string]any{
		"schema":     ThemeSchemaV2,
		"color":      map[string]any{"primary": map[string]any{}, "neutral": map[string]any{}, "semantic": map[string]any{}},
		"semantic":   map[string]any{"light": light},
		"typography": map[string]any{"fontBody": "Inter", "fontDisplay": "Inter", "scaleRatio": 1.25},
	}
	for _, mutate := range mutators {
		mutate(document)
	}
	encoded, err := json.Marshal(document)
	if err != nil {
		panic(err)
	}
	return string(encoded)
}

func themeV2TestLight(document map[string]any) map[string]any {
	return document["semantic"].(map[string]any)["light"].(map[string]any)
}

func TestValidateThemeV2DocumentAcceptsValidDocument(t *testing.T) {
	warnings, err := ValidateThemeV2Document([]byte(themeV2TestDoc()))
	if err != nil {
		t.Fatalf("valid document rejected: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("valid document produced warnings: %v", warnings)
	}
}

func TestValidateThemeV2DocumentRejectsStructuralProblems(t *testing.T) {
	for _, test := range []struct {
		name    string
		raw     string
		wantSub string
	}{
		{name: "not_json", raw: `{`, wantSub: "valid JSON"},
		{
			name:    "wrong_schema",
			raw:     themeV2TestDoc(func(document map[string]any) { document["schema"] = "theme/v1" }),
			wantSub: `schema must be "theme/v2"`,
		},
		{
			name:    "missing_light",
			raw:     themeV2TestDoc(func(document map[string]any) { delete(document["semantic"].(map[string]any), "light") }),
			wantSub: "semantic.light is required",
		},
		{
			name:    "missing_v1_key",
			raw:     themeV2TestDoc(func(document map[string]any) { delete(themeV2TestLight(document), "accent") }),
			wantSub: `semantic.light is missing required key "accent"`,
		},
		{
			name:    "empty_v1_key",
			raw:     themeV2TestDoc(func(document map[string]any) { themeV2TestLight(document)["fontBody"] = "  " }),
			wantSub: `semantic.light is missing required key "fontBody"`,
		},
		{
			name:    "bad_hex_color_key",
			raw:     themeV2TestDoc(func(document map[string]any) { themeV2TestLight(document)["ink"] = "not-a-color" }),
			wantSub: "semantic.light.ink must be a valid hex color",
		},
		{
			name: "bad_hex_in_dark_variant",
			raw: themeV2TestDoc(func(document map[string]any) {
				light := themeV2TestLight(document)
				dark := map[string]any{}
				for key, value := range light {
					dark[key] = value
				}
				dark["bg"] = "#xyzxyz"
				document["semantic"].(map[string]any)["dark"] = dark
			}),
			wantSub: "semantic.dark.bg must be a valid hex color",
		},
		{
			name: "unknown_primary_step",
			raw: themeV2TestDoc(func(document map[string]any) {
				document["color"].(map[string]any)["primary"] = map[string]any{"120": "#2563eb"}
			}),
			wantSub: `color.primary has unknown scale step "120"`,
		},
		{
			name: "bad_hex_primary_override",
			raw: themeV2TestDoc(func(document map[string]any) {
				document["color"].(map[string]any)["primary"] = map[string]any{"500": "blue"}
			}),
			wantSub: "color.primary.500 must be a valid hex color",
		},
		{
			name: "bad_hex_semantic_color",
			raw: themeV2TestDoc(func(document map[string]any) {
				document["color"].(map[string]any)["semantic"] = map[string]any{"success": "green"}
			}),
			wantSub: "color.semantic.success must be a valid hex color",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			warnings, err := ValidateThemeV2Document([]byte(test.raw))
			if err == nil {
				t.Fatalf("document unexpectedly accepted, warnings=%v", warnings)
			}
			var validationErr *ThemeV2ValidationError
			if !errors.As(err, &validationErr) {
				t.Fatalf("error type = %T, want ThemeV2ValidationError", err)
			}
			if !strings.Contains(err.Error(), test.wantSub) {
				t.Fatalf("error %q does not contain %q", err.Error(), test.wantSub)
			}
		})
	}
}

func TestValidateThemeV2DocumentContrastThresholds(t *testing.T) {
	setInkOnWhite := func(color string) func(map[string]any) {
		return func(document map[string]any) {
			themeV2TestLight(document)["ink"] = color
			themeV2TestLight(document)["bg"] = "#ffffff"
		}
	}
	t.Run("below_3_rejected", func(t *testing.T) {
		// #999999 / #ffffff ≈ 2.85:1
		warnings, err := ValidateThemeV2Document([]byte(themeV2TestDoc(setInkOnWhite("#999999"))))
		if err == nil || !strings.Contains(err.Error(), "ink/bg contrast 2.85:1 is below the 3.0:1 minimum") {
			t.Fatalf("expected hard rejection, warnings=%v err=%v", warnings, err)
		}
	})
	t.Run("between_3_and_4_5_warns", func(t *testing.T) {
		// #777777 / #ffffff ≈ 4.48:1
		warnings, err := ValidateThemeV2Document([]byte(themeV2TestDoc(setInkOnWhite("#777777"))))
		if err != nil {
			t.Fatalf("warning band must pass validation: %v", err)
		}
		if len(warnings) != 1 || !strings.Contains(warnings[0], "ink/bg contrast 4.48:1") {
			t.Fatalf("expected one ink/bg warning, got %v", warnings)
		}
	})
	t.Run("above_4_5_clean", func(t *testing.T) {
		// #767676 / #ffffff ≈ 4.54:1
		warnings, err := ValidateThemeV2Document([]byte(themeV2TestDoc(setInkOnWhite("#767676"))))
		if err != nil || len(warnings) != 0 {
			t.Fatalf("expected clean pass, warnings=%v err=%v", warnings, err)
		}
	})
	t.Run("accent_surface_pair_checked", func(t *testing.T) {
		// accent #bbbbbb / surface #ffffff ≈ 1.82:1
		raw := themeV2TestDoc(func(document map[string]any) { themeV2TestLight(document)["accent"] = "#bbbbbb" })
		warnings, err := ValidateThemeV2Document([]byte(raw))
		if err == nil || !strings.Contains(err.Error(), "accent/surface contrast") {
			t.Fatalf("expected accent/surface rejection, warnings=%v err=%v", warnings, err)
		}
	})
	t.Run("dark_variant_contrast_checked", func(t *testing.T) {
		raw := themeV2TestDoc(func(document map[string]any) {
			light := themeV2TestLight(document)
			dark := map[string]any{}
			for key, value := range light {
				dark[key] = value
			}
			dark["ink"], dark["bg"] = "#999999", "#ffffff"
			document["semantic"].(map[string]any)["dark"] = dark
		})
		_, err := ValidateThemeV2Document([]byte(raw))
		if err == nil || !strings.Contains(err.Error(), "semantic.dark: ink/bg contrast") {
			t.Fatalf("expected dark variant rejection, got %v", err)
		}
	})
}

func TestFlattenThemeV2TokensFlattensLightKeysAndScale(t *testing.T) {
	raw := themeV2TestDoc(func(document map[string]any) {
		document["color"].(map[string]any)["primary"] = map[string]any{"600": "#123ABC", "950": "#010203"}
		document["color"].(map[string]any)["semantic"] = map[string]any{"success": "#16A34A", "danger": "#ffffff"}
	})
	tokens, err := FlattenThemeV2Tokens([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range themeV2SemanticKeys {
		if tokens[key] == "" {
			t.Fatalf("flattened tokens missing v1 key %q", key)
		}
	}
	if tokens["accent"] != "#475569" || tokens["primary500"] != "#475569" {
		t.Fatalf("accent/primary500 mismatch: accent=%q primary500=%q", tokens["accent"], tokens["primary500"])
	}
	if tokens["primary600"] != "#123abc" {
		t.Fatalf("color.primary override not applied/normalized: primary600=%q", tokens["primary600"])
	}
	if tokens["primary950"] != "#010203" {
		t.Fatalf("explicit 950 override missing: %q", tokens["primary950"])
	}
	if tokens["success"] != "#16a34a" {
		t.Fatalf("color.semantic.success not flattened: %q", tokens["success"])
	}
	if tokens["danger"] != "#b42318" {
		t.Fatalf("danger must come from semantic.light, got %q", tokens["danger"])
	}
	if tokens["focus"] != "#1d4ed8" {
		t.Fatalf("focus mismatch: %q", tokens["focus"])
	}
}

func TestFlattenThemeV2TokensRejectsUndecodableDocument(t *testing.T) {
	if _, err := FlattenThemeV2Tokens([]byte(`{`)); err == nil {
		t.Fatal("undecodable document must fail")
	}
}

func TestThemeV2DocumentFromV1TokensRoundTrips(t *testing.T) {
	catalog := themeCatalog()
	if len(catalog) != 5 {
		t.Fatalf("built-in catalog changed: %d themes", len(catalog))
	}
	for _, theme := range catalog {
		raw, err := ThemeV2DocumentFromV1Tokens(theme.Tokens)
		if err != nil {
			t.Fatalf("theme %s: %v", theme.ID, err)
		}
		warnings, err := ValidateThemeV2Document(raw)
		if err != nil {
			t.Fatalf("built-in theme %s violates theme/v2 contract: %v", theme.ID, err)
		}
		if len(warnings) != 0 {
			t.Fatalf("built-in theme %s produces contrast warnings: %v", theme.ID, warnings)
		}
		flattened, err := FlattenThemeV2Tokens(raw)
		if err != nil {
			t.Fatalf("theme %s: %v", theme.ID, err)
		}
		for _, key := range themeV2SemanticKeys {
			if flattened[key] != theme.Tokens[key] {
				t.Fatalf("theme %s v1 key %s = %q, want catalog %q", theme.ID, key, flattened[key], theme.Tokens[key])
			}
		}
		for step := range derivePrimaryScale(theme.Tokens["accent"]) {
			if flattened["primary"+step] != theme.Tokens["primary"+step] {
				t.Fatalf("theme %s scale %s = %q, want catalog %q", theme.ID, step, flattened["primary"+step], theme.Tokens["primary"+step])
			}
		}
	}
}
