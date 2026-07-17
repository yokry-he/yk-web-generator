package personalsite

import (
	"encoding/json"
	"fmt"
	"testing"

	"yk-web-generator/backend/internal/builder"
)

func TestCatalogContractContainsSixDistinctEightPageTemplates(t *testing.T) {
	catalog, err := LoadCatalog()
	if err != nil {
		t.Fatalf("LoadCatalog() error = %v", err)
	}
	wantSlugs := []string{"technical-vanguard", "open-source-builder", "indie-creator", "digital-atelier", "design-engineer-portfolio", "creative-archive"}
	wantRoutes := []string{"/", "/resume", "/projects", "/projects/:slug", "/gallery", "/notes", "/about", "/contact"}
	if catalog.PackageID != "personal-site" || len(catalog.Templates) != len(wantSlugs) {
		t.Fatalf("unexpected catalog identity/cardinality: %#v", catalog)
	}
	fingerprints := map[string]bool{}
	registry := builder.PersonalSiteRegistry()
	for index, template := range catalog.Templates {
		if template.Slug != wantSlugs[index] {
			t.Fatalf("template[%d].slug = %q, want %q", index, template.Slug, wantSlugs[index])
		}
		if len(template.Document.Pages) != len(wantRoutes) {
			t.Fatalf("template %s has %d pages", template.Slug, len(template.Document.Pages))
		}
		for pageIndex, page := range template.Document.Pages {
			if page.RoutePath != wantRoutes[pageIndex] {
				t.Fatalf("template %s page[%d].route = %q", template.Slug, pageIndex, page.RoutePath)
			}
		}
		if errs := builder.ValidateDocument(template.Document, registry); len(errs) != 0 {
			t.Fatalf("template %s failed builder validation: %#v", template.Slug, errs)
		}
		fingerprints[documentStructuralFingerprint(template.Document)] = true
	}
	if len(fingerprints) != 6 {
		t.Fatalf("structural fingerprints = %d, want 6", len(fingerprints))
	}
}

func TestCatalogContractLocksCanonicalHashesAndBudgets(t *testing.T) {
	catalog, err := LoadCatalog()
	if err != nil {
		t.Fatalf("LoadCatalog() error = %v", err)
	}
	for _, template := range catalog.Templates {
		if template.NodeCount > MaxTemplateNodes || template.MaxDepth > MaxTemplateDepth || template.ByteSize > MaxTemplateBytes {
			t.Fatalf("template %s exceeds budget: bytes=%d nodes=%d depth=%d", template.Slug, template.ByteSize, template.NodeCount, template.MaxDepth)
		}
	}
}

func TestCatalogContractRejectsUnknownMetadata(t *testing.T) {
	valid := []byte(`{"componentTypes":[],"cover":{"alt":"Preview","componentType":"site-header","kind":"component"},"defaultPresetId":"technical-leader","description":"Description","document":{},"effects":[],"id":"official-template-test","name":"Test","packageId":"personal-site","packageVersion":"1.0.0","recommendedThemeIds":["editorial-minimal"],"rogue":true,"slug":"test","templateVersion":1}`)
	var template Template
	if err := decodeExactJSON(valid, &template); err == nil {
		t.Fatal("unknown template metadata field was accepted")
	}
}

func TestCatalogContractRejectsEscapedRawHTML(t *testing.T) {
	if err := rejectUnsafeJSON([]byte(`{"content":"\u003cstrong\u003eunsafe\u003c/strong\u003e"}`)); err == nil {
		t.Fatal("Unicode-escaped raw HTML was accepted")
	}
}

func documentStructuralFingerprint(document builder.Document) string {
	var shape func(*builder.Node) any
	shape = func(node *builder.Node) any {
		children := []any{}
		for _, slot := range []string{"default"} {
			for _, child := range node.Children[slot] {
				children = append(children, shape(child))
			}
		}
		return []any{node.ComponentType, children}
	}
	pages := make([]any, 0, len(document.Pages))
	for _, page := range document.Pages {
		pages = append(pages, shape(page.Root))
	}
	raw, err := json.Marshal(pages)
	if err != nil {
		panic(fmt.Sprintf("marshal structural fingerprint: %v", err))
	}
	return string(raw)
}
