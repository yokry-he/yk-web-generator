package generator

import (
	"strings"
	"testing"
)

func TestParseHexColor(t *testing.T) {
	cases := []struct {
		input string
		want  rgbColor
		ok    bool
	}{
		{input: "#2563eb", want: rgbColor{r: 0x25, g: 0x63, b: 0xeb}, ok: true},
		{input: "2563EB", want: rgbColor{r: 0x25, g: 0x63, b: 0xeb}, ok: true},
		{input: "#abc", want: rgbColor{r: 0xaa, g: 0xbb, b: 0xcc}, ok: true},
		{input: "#abcd", ok: false},
		{input: "not-a-color", ok: false},
		{input: "", ok: false},
	}
	for _, testCase := range cases {
		got, ok := parseHexColor(testCase.input)
		if ok != testCase.ok {
			t.Fatalf("parseHexColor(%q) ok = %v, want %v", testCase.input, ok, testCase.ok)
		}
		if ok && got != testCase.want {
			t.Fatalf("parseHexColor(%q) = %+v, want %+v", testCase.input, got, testCase.want)
		}
	}
}

func TestDerivePrimaryScaleMixingRatios(t *testing.T) {
	scale := derivePrimaryScale("#2563eb")
	want := map[string]string{
		"50":  "#f0f4fe", // 93% white
		"100": "#dee8fc", // 85% white
		"200": "#bed0f9", // 70% white
		"300": "#92b1f5", // 50% white
		"400": "#5c8af0", // 25% white
		"500": "#2563eb", // accent itself
		"600": "#1f54c8", // 15% black
		"700": "#1a45a5", // 30% black
		"800": "#143681", // 45% black
		"900": "#0f285e", // 60% black
	}
	for step, expected := range want {
		if scale[step] != expected {
			t.Fatalf("scale[%s] = %q, want %q", step, scale[step], expected)
		}
	}
	if len(scale) != 10 {
		t.Fatalf("expected 10 scale steps, got %d", len(scale))
	}
}

func TestDerivePrimaryScaleFallsBackForInvalidAccent(t *testing.T) {
	scale := derivePrimaryScale("not-a-color")
	for step, value := range scale {
		if value != "not-a-color" {
			t.Fatalf("expected fallback accent for step %s, got %q", step, value)
		}
	}
}

func TestThemeTokensDeriveFocusAndScale(t *testing.T) {
	tokens := themeTokens("#f4f8fc", "#ffffff", "#172233", "#637184", "#d5dfec", "#2563eb", "#1d4ed8")
	if tokens["focus"] != "#1f54c8" {
		t.Fatalf("expected focus derived from accent 600 step, got %q", tokens["focus"])
	}
	if tokens["focus"] == "#2563eb" {
		t.Fatal("focus must not be the hardcoded accent blue")
	}
	for _, step := range []string{"50", "100", "200", "300", "400", "500", "600", "700", "800", "900"} {
		if tokens["primary"+step] == "" {
			t.Fatalf("expected primary%s token", step)
		}
	}
	if tokens["primary500"] != "#2563eb" {
		t.Fatalf("expected primary500 to equal accent, got %q", tokens["primary500"])
	}
	// 旧 key 保持兼容
	for _, key := range []string{"bg", "surface", "ink", "muted", "line", "accent", "accent2", "radius", "shadow", "danger", "fontBody"} {
		if tokens[key] == "" {
			t.Fatalf("expected legacy token %q to remain", key)
		}
	}
}

func TestThemeCSSContentEmitsPrimaryScale(t *testing.T) {
	content := themeCSSContent([]ThemeOption{themeCatalog()[2]})
	if !strings.Contains(content, "--primary-50: #f0f4fe;") || !strings.Contains(content, "--primary-900: #0f285e;") {
		t.Fatalf("expected primary scale in tokens.css, got:\n%s", content)
	}
}

func TestComponentThemeUsesDerivedScaleInsteadOfCollapse(t *testing.T) {
	theme := ThemeOption{
		ID:   "scale-check",
		Mode: "light",
		Tokens: map[string]string{
			"bg": "#f4f8fc", "surface": "#ffffff", "ink": "#172233",
			"muted": "#637184", "line": "#d5dfec", "accent": "#2563eb", "accent2": "#1d4ed8",
		},
	}
	content := componentThemeContent(theme, "mantine")
	if !strings.Contains(content, `"#f0f4fe"`) || !strings.Contains(content, `"#0f285e"`) {
		t.Fatalf("expected derived scale values in mantine theme, got:\n%s", content)
	}
	// 色阶不得全部塌缩成 accent 本身
	if strings.Count(content, `"#2563eb"`) > 1 {
		t.Fatalf("expected accent to appear at most once in scale, got:\n%s", content)
	}

	chakra := componentThemeContent(theme, "chakra-ui")
	if !strings.Contains(chakra, `"50": { value: "#f0f4fe" }`) {
		t.Fatalf("expected derived 50 step in chakra theme, got:\n%s", chakra)
	}
}

func TestPackageContentPinsDependencyVersions(t *testing.T) {
	vueManifest := packageContent("demo-app", "vue")
	if strings.Contains(vueManifest, "latest") {
		t.Fatalf("expected pinned versions, got %s", vueManifest)
	}
	for _, pinned := range []string{
		`"vue":"^3.5.25"`,
		`"vite":"^7.2.4"`,
		`"vue-router":"^5.1.0"`,
		`"typescript":"^5.9.3"`,
		`"@vitejs/plugin-vue":"^6.0.1"`,
		`"vue-tsc":"^3.1.5"`,
	} {
		if !strings.Contains(vueManifest, pinned) {
			t.Fatalf("expected %s in vue manifest, got %s", pinned, vueManifest)
		}
	}

	reactManifest := packageContent("demo-app", "react")
	if strings.Contains(reactManifest, "latest") {
		t.Fatalf("expected pinned versions, got %s", reactManifest)
	}
	for _, pinned := range []string{`"react":"^19.2.7"`, `"react-dom":"^19.2.7"`, `"@vitejs/plugin-react":"^6.0.3"`} {
		if !strings.Contains(reactManifest, pinned) {
			t.Fatalf("expected %s in react manifest, got %s", pinned, reactManifest)
		}
	}
}
