package generator

import (
	"strings"
	"testing"
)

// Theme Studio P0-2 模板契约矩阵测试：themeContract 决定磁盘模板主题注入的
// 输出契约。v1（缺省）模板即使遇到 theme/v2 主题也只收老键；v2 模板遇到
// 纯 v1 主题同样只收老键；只有 v2 模板 + v2 主题才输出增量键与 dark 块。

func fixtureV2TemplateRoot(t *testing.T, contract string) string {
	t.Helper()
	root := t.TempDir()
	manifest := `{
  "id": "fixture-v2-site",
  "type": "fixture-v2-type",
  "name": "Fixture V2 Site",
  "entryDir": "source",
  "requiredVariables": ["brand.name"],
  "themeInjection": {"tokensPath": "src/theme/generated-tokens.css", "tsPath": "src/theme/generatedThemes.ts"}
}`
	if contract != "" {
		manifest = strings.Replace(manifest, `"themeInjection"`, `"themeContract": "`+contract+`",
  "themeInjection"`, 1)
	}
	writeFixtureFile(t, root, "fixture-v2-site/manifest.json", []byte(manifest))
	writeFixtureFile(t, root, "fixture-v2-site/source/index.html", []byte("<title>$M{brand.name}</title>"))
	return root
}

func injectedThemeFiles(t *testing.T, root string, themes []ThemeOption) (tokens string, metadata string) {
	t.Helper()
	t.Setenv("TEMPLATES_DIR", root)
	source, ok := resolveTemplateSource("fixture-v2-site")
	if !ok {
		t.Fatal("expected fixture template source to resolve")
	}
	files, err := filesFromTemplateSource(source, map[string]string{"brand.name": "Fixture"}, themes)
	if err != nil {
		t.Fatalf("filesFromTemplateSource: %v", err)
	}
	for _, file := range files {
		switch file.Path {
		case "src/theme/generated-tokens.css":
			tokens = file.Content
		case "src/theme/generatedThemes.ts":
			metadata = file.Content
		}
	}
	if tokens == "" || metadata == "" {
		t.Fatalf("expected injected theme files, got %+v", files)
	}
	return tokens, metadata
}

func TestThemeContractMatrix(t *testing.T) {
	v2Anchors := []string{"--radius-pill: 333px;", "--font-display:", "--elevation-2: 0 12px 32px rgb(37 99 235 / 18%);", "--primary-950: #172554;", `[data-theme="dark"] {`}

	t.Run("v1 manifest with v2 theme keeps old keys only", func(t *testing.T) {
		tokens, metadata := injectedThemeFiles(t, fixtureV2TemplateRoot(t, ""), []ThemeOption{themeV2WriterSample})
		for _, banned := range v2Anchors {
			if strings.Contains(tokens, banned) {
				t.Fatalf("v1 manifest must not receive %q:\n%s", banned, tokens)
			}
		}
		if strings.Contains(metadata, "variants") {
			t.Fatalf("v1 manifest must not receive variants:\n%s", metadata)
		}
		if !strings.Contains(tokens, "--accent: #2563eb;") {
			t.Fatal("v1 manifest still receives old keys")
		}
	})

	t.Run("unknown contract value degrades to v1", func(t *testing.T) {
		tokens, _ := injectedThemeFiles(t, fixtureV2TemplateRoot(t, "v3"), []ThemeOption{themeV2WriterSample})
		if strings.Contains(tokens, "--radius-pill") {
			t.Fatalf("unknown contract must degrade to v1:\n%s", tokens)
		}
	})

	t.Run("v2 manifest with v1 theme keeps old keys only", func(t *testing.T) {
		tokens, metadata := injectedThemeFiles(t, fixtureV2TemplateRoot(t, "v2"), []ThemeOption{themeCatalog()[2]})
		for _, banned := range v2Anchors {
			if strings.Contains(tokens, banned) {
				t.Fatalf("v2 manifest with v1 theme must not receive %q:\n%s", banned, tokens)
			}
		}
		if strings.Contains(metadata, "variants") {
			t.Fatalf("v2 manifest with v1 theme must not receive variants:\n%s", metadata)
		}
	})

	t.Run("v2 manifest with v2 theme receives incremental keys and dark block", func(t *testing.T) {
		tokens, metadata := injectedThemeFiles(t, fixtureV2TemplateRoot(t, "v2"), []ThemeOption{themeV2WriterSample})
		for _, anchor := range v2Anchors {
			if !strings.Contains(tokens, anchor) {
				t.Fatalf("v2 manifest missing %q:\n%s", anchor, tokens)
			}
		}
		if !strings.Contains(metadata, `variants: ["light", "dark"]`) {
			t.Fatalf("v2 manifest must receive variants:\n%s", metadata)
		}
	})

	t.Run("second theme gets scoped dark selector", func(t *testing.T) {
		other := themeV2WriterSample
		other.ID = "studio-two"
		tokens, _ := injectedThemeFiles(t, fixtureV2TemplateRoot(t, "v2"), []ThemeOption{themeV2WriterSample, other})
		if !strings.Contains(tokens, `[data-theme="dark"] {`) || !strings.Contains(tokens, `.theme-studio-two-dark {`) {
			t.Fatalf("dark selectors mismatch:\n%s", tokens)
		}
	})
}
