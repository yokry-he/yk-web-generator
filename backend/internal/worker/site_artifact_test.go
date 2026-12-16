package worker

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/generator"
)

func TestSiteArtifactUsesSavedProjectAndCompiledRuntime(t *testing.T) {
	root := t.TempDir()
	t.Setenv("SITE_RUNTIMES_DIR", root)
	bp, err := generator.Generate(generator.ProjectRequest{Name: "studio", Template: "official-site", Variables: map[string]string{"brand.name": "North & South"}})
	if err != nil {
		t.Fatal(err)
	}
	release := filepath.Join(root, bp.Template.SourceDir, bp.Template.Version)
	if err := os.MkdirAll(release, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(release, "index.html"), []byte(`<head><title>$M{brand.name}</title></head><script src="/built.js"></script>`), 0644); err != nil {
		t.Fatal(err)
	}
	if err := writePreviewFile(release, "cases/index.html", `<head><title>Case · $M{brand.name}</title></head>`); err != nil {
		t.Fatal(err)
	}
	dest := t.TempDir()
	if err := writeSiteArtifact(dest, bp); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"index.html", "solutions/index.html", "docs/index.html"} {
		body, err := os.ReadFile(filepath.Join(dest, path))
		if err != nil || !strings.Contains(string(body), "North &amp; South") || !strings.Contains(string(body), "/built.js") || !strings.Contains(string(body), "/site-theme.css") {
			t.Fatalf("invalid release entry %s: %v", path, err)
		}
	}
	article, err := os.ReadFile(filepath.Join(dest, "cases/index.html"))
	if err != nil || !strings.Contains(string(article), "Case · North &amp; South") || !strings.Contains(string(article), "/site-theme.css") {
		t.Fatalf("case metadata missing: %v", err)
	}
	for _, name := range []string{"site-theme.css", "site-settings.js"} {
		if _, err := os.Stat(filepath.Join(dest, name)); err != nil {
			t.Fatal(err)
		}
	}
}
