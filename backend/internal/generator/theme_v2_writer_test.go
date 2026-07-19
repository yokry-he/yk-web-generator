package generator

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 本文件锁死 Theme Studio P0-2 的 v1 兼容红线与 v2 writer 行为。
//
// 红线：纯 v1 主题 + v1 契约的产物与 P0-2 改动前逐字节一致。
// golden 文件抓取自改动前的 writer 输出（2026-07-20，main 分支行为），
// 任何 drift 都会在这里显式失败。

func readGoldenFile(t *testing.T, name string) string {
	t.Helper()
	payload, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatalf("read golden %s: %v", name, err)
	}
	return string(payload)
}

func TestThemeWritersV1ByteLevelSnapshot(t *testing.T) {
	if got := themeCSSContent(themeCatalog()); got != readGoldenFile(t, "theme_tokens_v1.golden.css") {
		t.Fatal("v1 themeCSSContent output drifted from golden snapshot (byte-level red line)")
	}
	if got := themeTSContent(themeCatalog()); got != readGoldenFile(t, "themes_v1.golden.ts") {
		t.Fatal("v1 themeTSContent output drifted from golden snapshot (byte-level red line)")
	}
	custom := ThemeOption{ID: "brand", Label: "Brand", Mode: "light", Type: "custom", Tokens: themeTokens("#f8f7ff", "#ffffff", "#1c1b2e", "#5d5a75", "#dcd9ec", "#6d28d9", "#4c1d95")}
	if got := themeCSSContent(append(themeCatalog(), custom)); got != readGoldenFile(t, "theme_tokens_v1_custom.golden.css") {
		t.Fatal("v1 themeCSSContent with custom theme drifted from golden snapshot (byte-level red line)")
	}
}

// v2 主题样例：显式覆盖 radius.pill / elevation.2 / primary.950 与一个 dark 键，
// 用来同时验证显式值透传与派生值兜底。
var themeV2WriterSample = ThemeOption{
	ID: "studio", Label: "Studio", Mode: "dual", Type: "custom",
	Tokens: map[string]string{
		"bg": "#f4f8fc", "surface": "#ffffff", "ink": "#172233", "muted": "#637184",
		"line": "#d5dfec", "accent": "#2563eb", "accent2": "#1d4ed8", "focus": "#1d4ed8",
		"danger": "#b42318", "radius": "8px", "shadow": "0 18px 50px rgb(24 33 29 / 10%)",
		"fontBody": "Inter, ui-sans-serif, system-ui, sans-serif",
	},
	TokensV2: []byte(`{
	  "schema": "theme/v2",
	  "color": {"primary": {"950": "#172554"}, "neutral": {}, "semantic": {}},
	  "semantic": {
	    "light": {
	      "bg": "#f4f8fc", "surface": "#ffffff", "ink": "#172233", "muted": "#637184",
	      "line": "#d5dfec", "accent": "#2563eb", "accent2": "#1d4ed8", "focus": "#1d4ed8",
	      "danger": "#b42318", "radius": "8px", "shadow": "0 18px 50px rgb(24 33 29 / 10%)",
	      "fontBody": "Inter, ui-sans-serif, system-ui, sans-serif"
	    },
	    "dark": {"bg": "#0b1220"}
	  },
	  "typography": {"fontBody": "Inter", "fontDisplay": "Sora, Inter, sans-serif", "scaleRatio": 1.25},
	  "space": {"unit": 4},
	  "radius": {"sm": "6px", "md": "8px", "lg": "12px", "pill": "333px"},
	  "elevation": {"2": "0 12px 32px rgb(37 99 235 / 18%)"},
	  "motion": {"durationFast": "100ms", "durationBase": "180ms", "easing": "cubic-bezier(.2,.6,.2,1)"}
	}`),
}

func TestThemeCSSV2ContractEmitsIncrementalKeysAndDarkBlock(t *testing.T) {
	css := themeCSSContentForContract([]ThemeOption{themeV2WriterSample}, ThemeContractV2)

	for _, anchor := range []string{
		":root {",
		"--accent: #2563eb;",
		"--font-display: Sora, Inter, sans-serif;",
		"--space-1: 4px;", "--space-12: 48px;",
		"--radius-sm: 6px;", "--radius-lg: 12px;", "--radius-pill: 333px;",
		"--elevation-2: 0 12px 32px rgb(37 99 235 / 18%);",
		"--motion-fast: 100ms;", "--motion-base: 180ms;",
		"--primary-950: #172554;",
		`[data-theme="dark"] {`,
		"--bg: #0b1220;", // 显式 dark 值优先
	} {
		if !strings.Contains(css, anchor) {
			t.Fatalf("v2 css missing %q:\n%s", anchor, css)
		}
	}
	// 派生 dark 值：surface 压暗、ink 提亮、accent 提亮 25%。
	for _, derived := range []string{"--surface: #292929", "--ink: #ecedef", "--accent: #5c8af0"} {
		if !strings.Contains(css, derived+";") {
			t.Fatalf("v2 css missing derived dark value %q:\n%s", derived, css)
		}
	}
	// dark 块不含 light 的显式 pill 覆盖之外的漂移：dark 块也输出增量键。
	darkIndex := strings.Index(css, `[data-theme="dark"]`)
	if !strings.Contains(css[darkIndex:], "--radius-pill: 333px;") {
		t.Fatal("dark block must carry incremental keys as well")
	}
}

func TestThemeCSSV1ContractKeepsV2ThemeOnOldKeys(t *testing.T) {
	css := themeCSSContentForContract([]ThemeOption{themeV2WriterSample}, ThemeContractV1)
	for _, banned := range []string{"--font-display", "--space-1", "--radius-pill", "--elevation-2", "--motion-fast", "--primary-950", `[data-theme="dark"]`} {
		if strings.Contains(css, banned) {
			t.Fatalf("v1 contract must not emit %q:\n%s", banned, css)
		}
	}
	if !strings.Contains(css, "--accent: #2563eb;") {
		t.Fatal("v1 contract still emits old keys")
	}
}

func TestThemeCSSV2ContractKeepsV1ThemeOnOldKeys(t *testing.T) {
	v1 := themeCatalog()[2] // sky，纯 v1
	css := themeCSSContentForContract([]ThemeOption{v1}, ThemeContractV2)
	for _, banned := range []string{"--font-display", "--space-1", "--radius-pill", "--elevation-1", "--motion-fast", "--primary-950", `[data-theme="dark"]`} {
		if strings.Contains(css, banned) {
			t.Fatalf("v2 contract with v1 theme must not emit %q:\n%s", banned, css)
		}
	}
	// 与 v1 入口输出完全一致（同一主题在两种契约下的纯 v1 行为等价）。
	if css != themeCSSContent([]ThemeOption{v1}) {
		t.Fatal("v2 contract with v1 theme must equal v1 writer output byte-for-byte")
	}
}

func TestThemeTSV2ContractAppendsVariantsOnlyForV2Themes(t *testing.T) {
	themes := []ThemeOption{themeV2WriterSample, themeCatalog()[2]}
	ts := themeTSContentForContract(themes, ThemeContractV2)
	lines := strings.Split(strings.TrimSpace(ts), "\n")
	if len(lines) != 4 { // 头行 + 两个主题行 + 尾行
		t.Fatalf("unexpected ts shape:\n%s", ts)
	}
	if !strings.Contains(lines[1], `variants: ["light", "dark"]`) {
		t.Fatalf("v2 theme line must carry variants: %s", lines[1])
	}
	if strings.Contains(lines[2], "variants") {
		t.Fatalf("v1 theme line must stay on old shape: %s", lines[2])
	}
	// v1 契约下即使 v2 主题也不追加 variants。
	if ts := themeTSContentForContract(themes, ThemeContractV1); strings.Contains(ts, "variants") {
		t.Fatalf("v1 contract must not emit variants:\n%s", ts)
	}
}

func TestNormalizeThemeContract(t *testing.T) {
	if got := normalizeThemeContract(" V2 "); got != ThemeContractV2 {
		t.Fatalf("normalizeThemeContract( V2 )=%q", got)
	}
	for _, raw := range []string{"", "v1", "v3", "v2-beta"} {
		if got := normalizeThemeContract(raw); got != ThemeContractV1 {
			t.Fatalf("normalizeThemeContract(%q)=%q want v1", raw, got)
		}
	}
}

func TestDeriveDarkSemanticTokensRespectsExplicitOverrides(t *testing.T) {
	extras, ok := decodeThemeV2Extras(themeV2WriterSample.TokensV2)
	if !ok {
		t.Fatal("sample tokens should decode as theme/v2")
	}
	dark := deriveDarkSemanticTokens(themeV2WriterSample, extras)
	if dark["bg"] != "#0b1220" {
		t.Fatalf("explicit dark.bg must win, got %q", dark["bg"])
	}
	if dark["radius"] != "8px" || dark["fontBody"] != themeV2WriterSample.Tokens["fontBody"] {
		t.Fatalf("radius/fontBody must inherit light values: %q %q", dark["radius"], dark["fontBody"])
	}
	if dark["shadow"] != darkThemeShadow {
		t.Fatalf("dark shadow must use fixed dark default, got %q", dark["shadow"])
	}
}

func TestDecodeThemeV2ExtrasRejectsNonV2(t *testing.T) {
	if _, ok := decodeThemeV2Extras(nil); ok {
		t.Fatal("nil tokens must not decode as v2")
	}
	if _, ok := decodeThemeV2Extras([]byte(`{"schema":"theme/v1"}`)); ok {
		t.Fatal("theme/v1 schema must be rejected")
	}
	if _, ok := decodeThemeV2Extras([]byte(`not json`)); ok {
		t.Fatal("invalid JSON must be rejected")
	}
}
