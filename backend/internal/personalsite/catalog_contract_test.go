package personalsite

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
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
	compositionFingerprints := map[string]bool{}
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
		assertMeaningfulRouteContent(t, template)
		_, _, usageByPage, err := collectDocumentUsageByPage(template.Document)
		if err != nil {
			t.Fatal(err)
		}
		composition := make([][]string, 0, len(template.Document.Pages))
		for _, page := range template.Document.Pages {
			composition = append(composition, usageByPage[page.RoutePath])
		}
		compositionJSON, err := json.Marshal(composition)
		if err != nil {
			t.Fatal(err)
		}
		compositionFingerprints[string(compositionJSON)] = true
		if errs := builder.ValidateDocument(template.Document, registry); len(errs) != 0 {
			t.Fatalf("template %s failed builder validation: %#v", template.Slug, errs)
		}
		fingerprints[documentStructuralFingerprint(template.Document)] = true
	}
	if len(fingerprints) != 6 {
		t.Fatalf("structural fingerprints = %d, want 6", len(fingerprints))
	}
	if len(compositionFingerprints) != 6 {
		t.Fatalf("composition fingerprints = %d, want 6", len(compositionFingerprints))
	}
}

func TestCatalogContractRejectsCasingDuplicatesAndTrailingMetadata(t *testing.T) {
	validManifest := []byte(`{"packageId":"personal-site","packageVersion":"1.0.0","templates":[]}`)
	for name, raw := range map[string][]byte{
		"casing":    bytes.Replace(validManifest, []byte(`"packageId"`), []byte(`"PackageId"`), 1),
		"duplicate": []byte(`{"packageId":"personal-site","packageId":"personal-site","packageVersion":"1.0.0","templates":[]}`),
		"trailing":  append(append([]byte{}, validManifest...), []byte(` true`)...),
	} {
		t.Run(name, func(t *testing.T) {
			var manifest catalogManifest
			if err := decodeManifestExact(raw, &manifest); err == nil {
				t.Fatal("invalid exact metadata was accepted")
			}
		})
	}
}

func TestCatalogContractRejectsDuplicateTemplateAndStructuralIdentitiesAndEffects(t *testing.T) {
	catalog, err := LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	duplicate := catalog.Templates
	duplicate[1].ID = duplicate[0].ID
	if err := validateCatalogIdentities(duplicate); err == nil {
		t.Fatal("duplicate template ID accepted")
	}

	document := duplicate[0].Document
	document.Pages[0].ID = document.ID
	if err := validateDocumentStructuralIdentities(document); err == nil {
		t.Fatal("cross-kind structural ID collision accepted")
	}

	node := firstComponentNode(document.Pages[0].Root)
	node.Effects = append(node.Effects, node.Effects[0])
	if _, _, err := collectDocumentUsage(document); err == nil {
		t.Fatal("duplicate node effect accepted")
	}
}

func TestCatalogContractPreorderUsageAndIdentityRemapRoundTrip(t *testing.T) {
	catalog, err := LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	components, _, err := collectDocumentUsage(catalog.Templates[0].Document)
	if err != nil {
		t.Fatal(err)
	}
	if got := components[:3]; !sameStrings(got, []string{"editorial-hero", "profile-summary", "project-list"}) {
		t.Fatalf("preorder components = %v", got)
	}
	fixture := builder.Document{Pages: []builder.Page{{RoutePath: "/", Root: &builder.Node{Children: map[string][]*builder.Node{
		"z": {{ComponentType: "project-list", Effects: []builder.EffectConfig{{ID: "depth-tilt"}}}},
		"a": {{ComponentType: "note-list", Effects: []builder.EffectConfig{{ID: "scroll-reveal"}}}, {ComponentType: "case-study", Effects: []builder.EffectConfig{{ID: "kinetic-heading"}}}},
	}}}}}
	fixtureComponents, fixtureEffects, err := collectDocumentUsage(fixture)
	if err != nil {
		t.Fatal(err)
	}
	if !sameStrings(fixtureComponents, []string{"note-list", "case-study", "project-list"}) || !sameStrings(fixtureEffects, []string{"scroll-reveal", "kinetic-heading", "depth-tilt"}) {
		t.Fatalf("branch preorder = %v / %v", fixtureComponents, fixtureEffects)
	}

	counter := 0
	remapped, identities, err := builder.RemapDocumentStructuralIdentities(catalog.Templates[0].Document, "cloned-document", "cloned-project", func(kind builder.StructuralIdentityKind, source string) (string, error) {
		counter++
		return fmt.Sprintf("clone-%s-%03d", kind, counter), nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := validateDocumentStructuralIdentities(remapped); err != nil {
		t.Fatalf("remapped document invalid: %v", err)
	}
	if len(identities.PageIDs) != 8 || len(identities.NodeIDs) == 0 {
		t.Fatalf("incomplete identity map: %#v", identities)
	}
	if catalog.Templates[0].Document.ID == remapped.ID || catalog.Templates[0].Document.Pages[0].ID == remapped.Pages[0].ID {
		t.Fatal("structural identity was not remapped")
	}
}

func assertMeaningfulRouteContent(t *testing.T, template Template) {
	t.Helper()
	_, _, pages, err := collectDocumentUsageByPage(template.Document)
	if err != nil {
		t.Fatalf("template %s usage: %v", template.Slug, err)
	}
	requirements := map[string][][]string{
		"/":               {{"editorial-hero", "split-hero", "scene-hero-3d"}, {"profile-summary"}, {"project-list", "bento-project-grid", "project-wall-3d", "horizontal-case-gallery"}},
		"/resume":         {{"resume-timeline", "interactive-career-timeline"}, {"skill-matrix", "skill-constellation"}},
		"/projects":       {{"project-list", "bento-project-grid", "project-wall-3d", "horizontal-case-gallery"}},
		"/projects/:slug": {{"case-study"}},
		"/gallery":        {{"media-gallery", "fluid-photo-gallery", "horizontal-case-gallery"}},
		"/notes":          {{"note-list"}},
		"/about":          {{"profile-summary"}, {"skill-matrix", "skill-constellation", "resume-timeline", "interactive-career-timeline"}},
		"/contact":        {{"contact-panel"}},
	}
	for route, groups := range requirements {
		components := pages[route]
		if len(components) == 0 {
			t.Fatalf("template %s route %s has no main content", template.Slug, route)
		}
		for _, group := range groups {
			matched := false
			for _, component := range components {
				if containsString(group, component) {
					matched = true
				}
			}
			if !matched {
				t.Fatalf("template %s route %s missing one of %v; got %v", template.Slug, route, group, components)
			}
		}
	}
}

func firstComponentNode(node *builder.Node) *builder.Node {
	if node.Kind == builder.NodeComponent {
		return node
	}
	for _, child := range node.Children["default"] {
		if found := firstComponentNode(child); found != nil {
			return found
		}
	}
	return nil
}

func TestCatalogContractLocksCanonicalHashesAndBudgets(t *testing.T) {
	catalog, err := LoadCatalog()
	if err != nil {
		t.Fatalf("LoadCatalog() error = %v", err)
	}
	for _, template := range catalog.Templates {
		if bytes.Contains(template.CanonicalJSON, []byte("personal-site-placeholder")) {
			t.Fatalf("template %s contains a deferred package asset placeholder", template.Slug)
		}
		if template.NodeCount > MaxTemplateNodes || template.MaxDepth > MaxTemplateDepth || template.ByteSize > MaxTemplateBytes {
			t.Fatalf("template %s exceeds budget: bytes=%d nodes=%d depth=%d", template.Slug, template.ByteSize, template.NodeCount, template.MaxDepth)
		}
	}
}

func TestCatalogContractLoadsVerifiedPackageAssets(t *testing.T) {
	catalog, err := LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Assets) != 8 {
		t.Fatalf("asset count = %d, want 8", len(catalog.Assets))
	}
	known := map[string]bool{}
	referenced := map[string]bool{}
	for _, asset := range catalog.Assets {
		if known[asset.ID] || asset.Path != "/personal-site/v1/assets/"+asset.ID+".svg" || asset.StorageKey != "personal-site/v1/assets/"+asset.ID+".svg" {
			t.Fatalf("invalid or duplicate asset: %#v", asset)
		}
		if asset.MIMEType != "image/svg+xml" || asset.ByteSize < 1 || asset.ByteSize > MaxAssetBytes || asset.Width < 1 || asset.Height < 1 || asset.Alt == "" || asset.License == "" || asset.LicenseSource == "" {
			t.Fatalf("incomplete asset metadata: %#v", asset)
		}
		if len(asset.CanonicalBytes) != asset.ByteSize {
			t.Fatalf("asset %s canonical byte count = %d", asset.ID, len(asset.CanonicalBytes))
		}
		known[asset.ID] = true
	}
	for _, template := range catalog.Templates {
		for _, id := range template.Document.AssetIDs {
			if !known[id] {
				t.Fatalf("template %s references unknown asset %s", template.Slug, id)
			}
			referenced[id] = true
		}
	}
	if len(referenced) != len(known) {
		t.Fatalf("referenced assets = %v, known = %v", referenced, known)
	}
}

func TestCatalogContractRejectsAssetManifestUnknownFieldsAndTraversal(t *testing.T) {
	valid := []byte(`{"assets":[],"packageId":"personal-site","packageVersion":"1.0.0","rogue":true}`)
	var manifest assetManifest
	if err := decodeAssetManifestExact(valid, &manifest); err == nil {
		t.Fatal("unknown asset manifest field was accepted")
	}
	asset := PackageAsset{ID: "safe", Path: "/personal-site/v1/assets/../escape.svg", StorageKey: "personal-site/v1/assets/safe.svg", SHA256: strings.Repeat("a", 64), MIMEType: "image/svg+xml", Width: 1, Height: 1, ByteSize: 1, License: "Project-authored; test", LicenseSource: "yk-web-generator; no third-party media", Alt: "Safe", PerformanceTier: 1}
	if err := validatePackageAssets([]PackageAsset{asset}, "1.0.0"); err == nil {
		t.Fatal("traversing package asset path was accepted")
	}
}

func TestCatalogContractRejectsUnknownMetadata(t *testing.T) {
	valid := []byte(`{"componentTypes":[],"cover":{"alt":"Preview","componentType":"site-header","kind":"component"},"defaultPresetId":"technical-leader","description":"Description","document":{},"effects":[],"id":"official-template-test","name":"Test","packageId":"personal-site","packageVersion":"1.0.0","recommendedThemeIds":["editorial-minimal"],"rogue":true,"slug":"test","templateVersion":1}`)
	var template Template
	if err := decodeTemplateExact(valid, &template); err == nil {
		t.Fatal("unknown template metadata field was accepted")
	}
	withoutRogue := bytes.Replace(valid, []byte(`,"rogue":true`), nil, 1)
	wrongCoverCase := bytes.Replace(withoutRogue, []byte(`"componentType"`), []byte(`"ComponentType"`), 1)
	if err := decodeTemplateExact(wrongCoverCase, &template); err == nil {
		t.Fatal("incorrectly-cased cover field was accepted")
	}
}

func TestCatalogContractRejectsEscapedRawHTML(t *testing.T) {
	if err := rejectUnsafeJSON([]byte(`{"content":"\u003cstrong\u003eunsafe\u003c/strong\u003e"}`)); err == nil {
		t.Fatal("Unicode-escaped raw HTML was accepted")
	}
}

func TestCatalogContractAllowsAssetPathsOnlyAtSchemaDeclaredProperties(t *testing.T) {
	catalog, err := LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	_, paths := packageAssetSets(catalog.Assets)
	registry := builder.PersonalSiteRegistry()
	document := catalog.Templates[0].Document
	used, err := collectDocumentAssetIDs(document, registry, paths)
	if err != nil || !sameStrings(used, document.AssetIDs) {
		t.Fatalf("baseline asset usage = %v, %v", used, err)
	}

	hidden := document
	hidden.DataSources = map[string]any{"hidden": "/personal-site/v1/assets/profile-portrait.svg"}
	if _, err := collectDocumentAssetIDs(hidden, registry, paths); err == nil || !strings.Contains(err.Error(), "outside an asset schema") {
		t.Fatalf("hidden data-source asset error = %v", err)
	}

	text := document
	text.Pages = append([]builder.Page(nil), document.Pages...)
	text.Pages[0].Root = cloneNodeForAssetTest(document.Pages[0].Root)
	leaf := firstComponentNode(text.Pages[0].Root)
	leaf.Props["heading"] = "/personal-site/v1/assets/profile-portrait.svg"
	if _, err := collectDocumentAssetIDs(text, registry, paths); err == nil || !strings.Contains(err.Error(), "outside an asset schema") {
		t.Fatalf("text-property asset error = %v", err)
	}
}

func cloneNodeForAssetTest(node *builder.Node) *builder.Node {
	raw, err := json.Marshal(node)
	if err != nil {
		panic(err)
	}
	var clone builder.Node
	if err := json.Unmarshal(raw, &clone); err != nil {
		panic(err)
	}
	return &clone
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
