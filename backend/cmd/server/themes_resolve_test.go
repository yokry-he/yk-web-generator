package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/storage"
)

// Theme Studio P0-2 解析层测试：ThemeIDs 在 API 边界解析为完整 ThemeOption，
// 查不到/不可见的 id 静默回退，不泄露他人 private 主题的存在性。

func themeResolveFixtureStore() *fakeThemeStore {
	return newFakeThemeStore(
		storage.Theme{
			ID: "theme-db-custom", OwnerID: "user-1", Name: "DB Custom", Description: "from db",
			Mode: "dual", Visibility: "private", Type: "custom", Tags: []string{"db"},
			Tokens:             themeHTTPValidTokens,
			ComponentLibraries: []string{"naive-ui"}, SeedColor: "#2563eb", Version: 3,
		},
		storage.Theme{
			ID: "theme-db-public", OwnerID: "user-2", Name: "DB Public", Mode: "light",
			Visibility: "public", Type: "custom", Tokens: themeHTTPValidTokens, Version: 1,
		},
		storage.Theme{
			ID: "theme-other-secret", OwnerID: "user-2", Name: "Secret", Mode: "light",
			Visibility: "private", Type: "custom", Tokens: themeHTTPValidTokens, Version: 1,
		},
	)
}

func TestResolveProjectThemes(t *testing.T) {
	ctx := context.Background()

	t.Run("resolves DB theme with flattened tokens and v2 metadata", func(t *testing.T) {
		resolved := resolveProjectThemes(ctx, themeResolveFixtureStore(), "user-1", []string{"theme-db-custom"})
		if len(resolved) != 1 {
			t.Fatalf("resolved=%d want 1", len(resolved))
		}
		theme := resolved[0]
		if theme.ID != "theme-db-custom" || theme.Label != "DB Custom" || theme.Mode != "dual" || theme.Type != "custom" {
			t.Fatalf("metadata mismatch: %+v", theme)
		}
		// tokens 已拍平为 v1 键：12 语义键 + primary 色阶 + color.semantic 展开。
		if theme.Tokens["accent"] != "#2563eb" || theme.Tokens["fontBody"] == "" || theme.Tokens["primary500"] == "" || theme.Tokens["success"] != "#16a34a" {
			t.Fatalf("tokens not flattened to v1 keys: %v", theme.Tokens)
		}
		if _, ok := theme.Tokens["semantic"]; ok {
			t.Fatal("tokens must be flat v1 keys, not the v2 document")
		}
		// TokensV2 保留原文供 writer 输出增量键。
		if !strings.Contains(string(theme.TokensV2), `"theme/v2"`) {
			t.Fatalf("TokensV2 must carry the raw v2 document, got %q", theme.TokensV2)
		}
		if len(theme.ComponentLibraries) != 1 || theme.ComponentLibraries[0] != "naive-ui" {
			t.Fatalf("component libraries mismatch: %v", theme.ComponentLibraries)
		}
	})

	t.Run("public theme of another user resolves", func(t *testing.T) {
		resolved := resolveProjectThemes(ctx, themeResolveFixtureStore(), "user-1", []string{"theme-db-public"})
		if len(resolved) != 1 || resolved[0].ID != "theme-db-public" {
			t.Fatalf("resolved=%+v", resolved)
		}
	})

	t.Run("other private theme falls back without leaking", func(t *testing.T) {
		resolved := resolveProjectThemes(ctx, themeResolveFixtureStore(), "user-1", []string{"theme-other-secret"})
		if len(resolved) != 0 {
			t.Fatalf("other private theme must be skipped, got %+v", resolved)
		}
	})

	t.Run("unknown id falls back", func(t *testing.T) {
		resolved := resolveProjectThemes(ctx, themeResolveFixtureStore(), "user-1", []string{"theme-absent"})
		if len(resolved) != 0 {
			t.Fatalf("unknown id must be skipped, got %+v", resolved)
		}
	})

	t.Run("nil store and empty ids resolve nothing", func(t *testing.T) {
		if resolved := resolveProjectThemes(ctx, nil, "user-1", []string{"theme-db-custom"}); resolved != nil {
			t.Fatalf("nil store must resolve nil, got %+v", resolved)
		}
		if resolved := resolveProjectThemes(ctx, themeResolveFixtureStore(), "user-1", nil); resolved != nil {
			t.Fatalf("empty ids must resolve nil, got %+v", resolved)
		}
	})

	t.Run("order preserved and duplicates collapsed", func(t *testing.T) {
		resolved := resolveProjectThemes(ctx, themeResolveFixtureStore(), "user-1", []string{"theme-db-custom", "theme-db-public", "theme-db-custom", "  "})
		if len(resolved) != 2 || resolved[0].ID != "theme-db-custom" || resolved[1].ID != "theme-db-public" {
			t.Fatalf("order/dedupe mismatch: %+v", resolved)
		}
	})
}

func TestGenerateWithResolvedThemesPrefersDBOverCatalog(t *testing.T) {
	// DB 里的 sky 是改名换 accent 的变体：同 id 时 DB 版本必须赢过代码 catalog
	// （P0 双读的 DB 优先语义），未命中 id 才回退 catalog。
	dbSky := generator.ThemeOption{
		ID: "sky", Label: "Sky DB Override", Mode: "light", Type: "built-in",
		Tokens: map[string]string{
			"bg": "#f4f8fc", "surface": "#ffffff", "ink": "#172233", "muted": "#637184",
			"line": "#d5dfec", "accent": "#123456", "accent2": "#1d4ed8", "focus": "#1d4ed8",
			"danger": "#b42318", "radius": "8px", "shadow": "0 18px 50px rgb(24 33 29 / 10%)",
			"fontBody": "Inter, ui-sans-serif, system-ui, sans-serif",
		},
	}
	blueprint, err := generator.GenerateWithResolvedThemes(generator.ProjectRequest{
		Name:     "db-first",
		ThemeIDs: []string{"sky"},
	}, []generator.ThemeOption{dbSky})
	if err != nil {
		t.Fatalf("GenerateWithResolvedThemes: %v", err)
	}
	if len(blueprint.Themes) != 1 || blueprint.Themes[0].Label != "Sky DB Override" || blueprint.Themes[0].Tokens["accent"] != "#123456" {
		t.Fatalf("DB theme must win over code catalog: %+v", blueprint.Themes)
	}

	// 未解析（nil）时维持 catalog 回退。
	blueprint, err = generator.GenerateWithResolvedThemes(generator.ProjectRequest{Name: "db-first", ThemeIDs: []string{"sky"}}, nil)
	if err != nil {
		t.Fatalf("Generate: %v", err)
	}
	if len(blueprint.Themes) != 1 || blueprint.Themes[0].Tokens["accent"] != "#2563eb" {
		t.Fatalf("catalog fallback broken: %+v", blueprint.Themes)
	}
}

func TestHandleGenerateResolvesDBThemeIDs(t *testing.T) {
	store := themeResolveFixtureStore()
	defer setThemeStoreForGenerate(store)()

	body := `{"name":"resolved-app","template":"tool-site","themeIds":["theme-db-custom","theme-absent"]}`
	request := httptest.NewRequest(http.MethodPost, "/api/projects/generate", strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request = requestWithApplicationActor(request, "user-1", "theme.read")
	response := httptest.NewRecorder()
	handleGenerate(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("status=%d (%s)", response.Code, response.Body.String())
	}
	var blueprint generator.Blueprint
	if err := json.Unmarshal(response.Body.Bytes(), &blueprint); err != nil {
		t.Fatalf("decode blueprint: %v", err)
	}
	if len(blueprint.Themes) != 1 || blueprint.Themes[0].ID != "theme-db-custom" {
		t.Fatalf("resolved themes mismatch: %+v", blueprint.Themes)
	}
	// 产物内 tokens.css 使用 DB 主题（内联骨架为 v1 契约：老键有新 accent，无增量键）。
	var tokensFile *generator.FilePlan
	for index := range blueprint.Files {
		if blueprint.Files[index].Path == "frontend/src/theme/tokens.css" {
			tokensFile = &blueprint.Files[index]
			break
		}
	}
	if tokensFile == nil {
		t.Fatal("expected frontend/src/theme/tokens.css in skeleton output")
	}
	if !strings.Contains(tokensFile.Content, "--accent: #2563eb;") {
		t.Fatalf("tokens.css must carry DB theme accent:\n%s", tokensFile.Content)
	}
	if strings.Contains(tokensFile.Content, "--radius-pill") || strings.Contains(tokensFile.Content, `[data-theme="dark"]`) {
		t.Fatalf("skeleton (v1 contract) must not emit v2 keys:\n%s", tokensFile.Content)
	}
}

func TestHandleGenerateUnknownThemeIDFallsBackToDefault(t *testing.T) {
	defer setThemeStoreForGenerate(themeResolveFixtureStore())()

	body := `{"name":"fallback-app","template":"tool-site","themeIds":["theme-absent"]}`
	request := httptest.NewRequest(http.MethodPost, "/api/projects/generate", strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request = requestWithApplicationActor(request, "user-1", "theme.read")
	response := httptest.NewRecorder()
	handleGenerate(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("status=%d (%s)", response.Code, response.Body.String())
	}
	var blueprint generator.Blueprint
	if err := json.Unmarshal(response.Body.Bytes(), &blueprint); err != nil {
		t.Fatalf("decode blueprint: %v", err)
	}
	if len(blueprint.Themes) != 1 || blueprint.Themes[0].ID != "sky" {
		t.Fatalf("unknown id must fall back to default sky, got %+v", blueprint.Themes)
	}
}
