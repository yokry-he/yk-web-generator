package generator

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFixtureFile(t *testing.T, root, rel string, content []byte) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, content, 0o644); err != nil {
		t.Fatal(err)
	}
}

func fixtureTemplateRoot(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	writeFixtureFile(t, root, "fixture-site/manifest.json", []byte(`{
  "id": "fixture-site",
  "type": "fixture-type",
  "name": "Fixture Site",
  "entryDir": "source",
  "requiredVariables": ["brand.name"],
  "optionalVariables": ["brand.headline"],
  "themeInjection": {"tokensPath": "src/theme/generated-tokens.css", "tsPath": "src/theme/generatedThemes.ts"}
}`))
	writeFixtureFile(t, root, "fixture-site/source/index.html", []byte("<title>$M{brand.name}</title>"))
	writeFixtureFile(t, root, "fixture-site/source/src/app.ts", []byte("export const headline = \"$M{brand.headline}\"\n"))
	writeFixtureFile(t, root, "fixture-site/source/src/logo.png", []byte{0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10})
	writeFixtureFile(t, root, "fixture-site/source/node_modules/dep/index.js", []byte("$M{brand.name}"))
	writeFixtureFile(t, root, "fixture-site/source/dist/bundle.js", []byte("$M{brand.name}"))
	writeFixtureFile(t, root, "fixture-site/source/.DS_Store", []byte{0x00, 0x01})
	writeFixtureFile(t, root, "fixture-site/source/debug.log", []byte("$M{brand.name}"))
	writeFixtureFile(t, root, "fixture-site/source/.git/config", []byte("$M{brand.name}"))
	return root
}

func TestDiskTemplatePipelineRendersAndSkips(t *testing.T) {
	root := fixtureTemplateRoot(t)
	t.Setenv("TEMPLATES_DIR", root)

	source, ok := resolveTemplateSource("fixture-site")
	if !ok {
		t.Fatal("expected fixture template source to resolve")
	}
	files, err := filesFromTemplateSource(source, map[string]string{
		"brand.name":     "Fixture Brand",
		"brand.headline": "Fixture headline",
	}, nil)
	if err != nil {
		t.Fatalf("filesFromTemplateSource returned error: %v", err)
	}

	byPath := map[string]FilePlan{}
	for _, file := range files {
		byPath[file.Path] = file
	}
	if got := byPath["index.html"].Content; got != "<title>Fixture Brand</title>" {
		t.Fatalf("expected rendered index.html, got %q", got)
	}
	if got := byPath["src/app.ts"].Content; !strings.Contains(got, "Fixture headline") {
		t.Fatalf("expected rendered app.ts, got %q", got)
	}
	if got := byPath["src/logo.png"].Content; got != string([]byte{0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10}) {
		t.Fatalf("expected binary bytes preserved, got %v", []byte(got))
	}
	for _, skipped := range []string{
		"node_modules/dep/index.js",
		"dist/bundle.js",
		".DS_Store",
		"debug.log",
		".git/config",
	} {
		if _, exists := byPath[skipped]; exists {
			t.Fatalf("expected %s to be skipped", skipped)
		}
	}
	tokens, exists := byPath["src/theme/generated-tokens.css"]
	if !exists || !strings.Contains(tokens.Content, ":root") || !strings.Contains(tokens.Content, "--accent") {
		t.Fatalf("expected injected theme tokens, got %+v", tokens)
	}
	themes, exists := byPath["src/theme/generatedThemes.ts"]
	if !exists || !strings.Contains(themes.Content, "generatedThemes") {
		t.Fatalf("expected injected theme metadata, got %+v", themes)
	}
}

func TestDiskTemplatePipelineReportsMissingVariablesWithFileContext(t *testing.T) {
	root := fixtureTemplateRoot(t)
	t.Setenv("TEMPLATES_DIR", root)

	source, ok := resolveTemplateSource("fixture-site")
	if !ok {
		t.Fatal("expected fixture template source to resolve")
	}
	_, err := filesFromTemplateSource(source, map[string]string{"brand.name": "Only Name"}, nil)
	if err == nil {
		t.Fatal("expected missing variable error")
	}
	if !strings.Contains(err.Error(), "src/app.ts") || !strings.Contains(err.Error(), "brand.headline") {
		t.Fatalf("expected file and variable context, got %v", err)
	}
}

func TestGenerateUsesCatalogSourceDirForDiskTemplate(t *testing.T) {
	root := t.TempDir()
	writeFixtureFile(t, root, "official-site-vue-go/manifest.json", []byte(`{"id":"official-site-vue-go","type":"official-site","frontend":"vue","backend":"go","webRoot":"frontend"}`))
	writeFixtureFile(t, root, "official-site-vue-go/source/index.html", []byte("<title>$M{brand.name}</title>"))
	t.Setenv("TEMPLATES_DIR", root)

	blueprint, err := Generate(ProjectRequest{
		Name:      "disk-app",
		Template:  "official-site",
		Variables: map[string]string{"brand.name": "Disk Brand"},
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	if len(blueprint.Files) != 1 || blueprint.Files[0].Path != "index.html" {
		t.Fatalf("expected disk template files, got %+v", blueprint.Files)
	}
	if blueprint.Files[0].Content != "<title>Disk Brand</title>" {
		t.Fatalf("expected rendered content, got %q", blueprint.Files[0].Content)
	}
}

func TestGenerateFallsBackToSkeletonWithoutDiskTemplate(t *testing.T) {
	t.Setenv("TEMPLATES_DIR", t.TempDir())

	blueprint, err := Generate(ProjectRequest{Name: "skeleton-app", Template: "tool-site"})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	found := false
	for _, file := range blueprint.Files {
		if file.Path == "frontend/src/App.vue" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("expected skeleton pipeline files for metadata-only template")
	}
}

func TestScanTemplateDirectoryReportsCoverage(t *testing.T) {
	root := fixtureTemplateRoot(t)
	t.Setenv("TEMPLATES_DIR", root)

	report, ok := ScanTemplateDirectory("fixture-site")
	if !ok {
		t.Fatal("expected directory scan to resolve")
	}
	if report.Source != "directory" || report.ScannedFiles == 0 {
		t.Fatalf("unexpected scan report: %+v", report)
	}
	if report.Coverage != 100 || len(report.MissingVariables) != 0 {
		t.Fatalf("expected full coverage, got %+v", report)
	}
	if len(report.ExtraVariables) != 0 {
		t.Fatalf("expected no extra variables, got %+v", report.ExtraVariables)
	}

	writeFixtureFile(t, root, "fixture-site/source/src/extra.ts", []byte("$M{unknown.deep}"))
	report, ok = ScanTemplateDirectory("fixture-site")
	if !ok {
		t.Fatal("expected directory scan to resolve")
	}
	if len(report.ExtraVariables) != 1 || report.ExtraVariables[0] != "unknown.deep" {
		t.Fatalf("expected unknown.deep as extra, got %+v", report.ExtraVariables)
	}

	if _, ok := ScanTemplateDirectory("missing-template"); ok {
		t.Fatal("expected missing template to fail directory scan")
	}
}

func TestScanTemplateDirectoryReportsMissingRequired(t *testing.T) {
	root := t.TempDir()
	writeFixtureFile(t, root, "partial/manifest.json", []byte(`{
  "id": "partial",
  "requiredVariables": ["brand.name", "brand.headline"],
  "optionalVariables": []
}`))
	writeFixtureFile(t, root, "partial/source/index.html", []byte("$M{brand.name}"))
	t.Setenv("TEMPLATES_DIR", root)

	report, ok := ScanTemplateDirectory("partial")
	if !ok {
		t.Fatal("expected directory scan to resolve")
	}
	if report.Coverage != 50 {
		t.Fatalf("expected 50 percent coverage, got %d", report.Coverage)
	}
	if len(report.MissingVariables) != 1 || report.MissingVariables[0] != "brand.headline" {
		t.Fatalf("expected brand.headline missing, got %+v", report.MissingVariables)
	}
}

// TestRepositoryDiskTemplatesGenerateCleanly 用仓库里的真实模板端到端验证：
// 变量抽取后的模板在默认变量下能完整渲染，且主题注入文件就位。
func TestRepositoryDiskTemplatesGenerateCleanly(t *testing.T) {
	repoTemplates := filepath.Join("..", "..", "..", "templates")
	if info, err := os.Stat(repoTemplates); err != nil || !info.IsDir() {
		t.Skip("repository templates directory not available")
	}
	t.Setenv("TEMPLATES_DIR", repoTemplates)

	cases := []struct {
		template   string
		entryFile  string
		tokensPath string
	}{
		{template: "official-site", entryFile: "frontend/src/App.vue", tokensPath: "frontend/src/theme/generated-tokens.css"},
		{template: "personal-homepage", entryFile: "src/App.vue", tokensPath: "src/theme/generated-tokens.css"},
	}
	for _, testCase := range cases {
		blueprint, err := Generate(ProjectRequest{Name: "real-" + testCase.template, Template: testCase.template})
		if err != nil {
			t.Fatalf("Generate(%s) returned error: %v", testCase.template, err)
		}
		paths := map[string]bool{}
		for _, file := range blueprint.Files {
			paths[file.Path] = true
			if strings.Contains(file.Path, "node_modules/") || strings.Contains(file.Path, "dist/") {
				t.Fatalf("expected %s to exclude %s", testCase.template, file.Path)
			}
			if strings.Contains(file.Content, "$M{") {
				t.Fatalf("expected all macros rendered in %s (%s)", testCase.template, file.Path)
			}
		}
		if !paths[testCase.entryFile] {
			t.Fatalf("expected %s in generated files for %s", testCase.entryFile, testCase.template)
		}
		if !paths[testCase.tokensPath] {
			t.Fatalf("expected injected theme tokens at %s for %s", testCase.tokensPath, testCase.template)
		}
	}
}

func TestSourceProjectStackAndBrandData(t *testing.T) {
	for _, id := range []string{"official-site", "personal-homepage", "admin-system"} {
		if _, err := Generate(ProjectRequest{Name: "wrong-stack", Template: id, Frontend: "react"}); err == nil {
			t.Fatalf("%s accepted an incompatible stack", id)
		}
	}
	const label = "O'Connor & 星"
	bp, err := Generate(ProjectRequest{Name: "portfolio", Template: "personal-homepage", Variables: map[string]string{"profile.name": label, "profile.bio": "Line one\n第二行"}})
	if err != nil {
		t.Fatal(err)
	}
	if bp.Stack.Backend != "none" || len(bp.Routes) != 4 {
		t.Fatalf("unexpected portfolio contract: %+v, %+v", bp.Stack, bp.Routes)
	}
	var config struct{ Values map[string]string }
	for _, file := range bp.Files {
		if file.Path == "public/site-settings.js" {
			raw := strings.TrimSuffix(strings.TrimSpace(strings.TrimPrefix(file.Content, "window.siteSettings = ")), ";")
			if err := json.Unmarshal([]byte(raw), &config); err != nil {
				t.Fatal(err)
			}
		}
		if file.Path == "index.html" && !strings.Contains(file.Content, "O&#39;Connor &amp; 星") {
			t.Fatalf("incorrect HTML title: %s", file.Content)
		}
	}
	if config.Values["profile.name"] != label || config.Values["profile.bio"] != "Line one\n第二行" {
		t.Fatal("portfolio copy did not round-trip")
	}
	t.Setenv("TEMPLATES_DIR", t.TempDir())
	if _, err := Generate(ProjectRequest{Name: "missing", Template: "official-site"}); err == nil {
		t.Fatal("missing source should fail generation")
	}
}
