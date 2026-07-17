package personalsite

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"regexp"
	"sort"
	"strings"

	"yk-web-generator/backend/internal/builder"
)

const (
	MaxTemplateBytes  = 128 * 1024
	MaxTemplateNodes  = 128
	MaxTemplateDepth  = 16
	MaxAssetBytes     = 24 * 1024
	MaxAssetTotal     = 128 * 1024
	MaxAssetDimension = 4096
)

var (
	officialSlugs  = []string{"technical-vanguard", "open-source-builder", "indie-creator", "digital-atelier", "design-engineer-portfolio", "creative-archive"}
	requiredRoutes = []string{"/", "/resume", "/projects", "/projects/:slug", "/gallery", "/notes", "/about", "/contact"}
	safeID         = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	semver         = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)
	sha256Hex      = regexp.MustCompile(`^[a-f0-9]{64}$`)
	unsafeContent  = regexp.MustCompile(`(?i)</?[a-z][^>]*>|javascript\s*:|data\s*:\s*text/html`)
)

//go:embed catalog/manifest.json catalog/assets.json catalog/assets/*.svg catalog/templates/*.json
var catalogFiles embed.FS

type Catalog struct {
	PackageID      string
	PackageVersion string
	Assets         []PackageAsset
	Templates      []Template
}

type PackageAsset struct {
	Alt             string `json:"alt"`
	ByteSize        int    `json:"byteSize"`
	Height          int    `json:"height"`
	ID              string `json:"id"`
	License         string `json:"license"`
	LicenseSource   string `json:"licenseSource"`
	MIMEType        string `json:"mimeType"`
	Path            string `json:"path"`
	PerformanceTier int    `json:"performanceTier"`
	SHA256          string `json:"sha256"`
	StorageKey      string `json:"storageKey"`
	Width           int    `json:"width"`

	CanonicalBytes []byte `json:"-"`
}

type TemplateCover struct {
	Alt           string `json:"alt"`
	ComponentType string `json:"componentType"`
	Kind          string `json:"kind"`
}

type Template struct {
	ComponentTypes      []string         `json:"componentTypes"`
	Cover               TemplateCover    `json:"cover"`
	DefaultPresetID     string           `json:"defaultPresetId"`
	Description         string           `json:"description"`
	Document            builder.Document `json:"document"`
	Effects             []string         `json:"effects"`
	ID                  string           `json:"id"`
	Name                string           `json:"name"`
	PackageID           string           `json:"packageId"`
	PackageVersion      string           `json:"packageVersion"`
	RecommendedThemeIDs []string         `json:"recommendedThemeIds"`
	Slug                string           `json:"slug"`
	TemplateVersion     int              `json:"templateVersion"`

	SHA256        string          `json:"-"`
	CanonicalJSON json.RawMessage `json:"-"`
	ByteSize      int             `json:"-"`
	NodeCount     int             `json:"-"`
	MaxDepth      int             `json:"-"`
}

type catalogManifest struct {
	AssetsFile     string          `json:"assetsFile"`
	AssetsSHA256   string          `json:"assetsSha256"`
	PackageID      string          `json:"packageId"`
	PackageVersion string          `json:"packageVersion"`
	Templates      []manifestEntry `json:"templates"`
}

type assetManifest struct {
	Assets         []PackageAsset `json:"assets"`
	PackageID      string         `json:"packageId"`
	PackageVersion string         `json:"packageVersion"`
}

type manifestEntry struct {
	File   string `json:"file"`
	ID     string `json:"id"`
	SHA256 string `json:"sha256"`
	Slug   string `json:"slug"`
}

// LoadCatalog reads the immutable embedded package, verifies its canonical
// bytes and hashes, and validates every document before returning owned data.
func LoadCatalog() (Catalog, error) {
	manifestRaw, err := catalogFiles.ReadFile("catalog/manifest.json")
	if err != nil {
		return Catalog{}, fmt.Errorf("read personal-site manifest: %w", err)
	}
	if err := requireCanonicalJSON(manifestRaw); err != nil {
		return Catalog{}, fmt.Errorf("personal-site manifest: %w", err)
	}
	var manifest catalogManifest
	if err := decodeManifestExact(manifestRaw, &manifest); err != nil {
		return Catalog{}, fmt.Errorf("decode personal-site manifest: %w", err)
	}
	if manifest.PackageID != "personal-site" || !semver.MatchString(manifest.PackageVersion) {
		return Catalog{}, fmt.Errorf("invalid personal-site manifest identity")
	}
	if manifest.AssetsFile != "assets.json" || !sha256Hex.MatchString(manifest.AssetsSHA256) {
		return Catalog{}, fmt.Errorf("invalid personal-site asset manifest reference")
	}
	if len(manifest.Templates) != len(officialSlugs) {
		return Catalog{}, fmt.Errorf("personal-site manifest must contain %d templates", len(officialSlugs))
	}

	assetsRaw, err := catalogFiles.ReadFile("catalog/" + manifest.AssetsFile)
	if err != nil {
		return Catalog{}, fmt.Errorf("read personal-site asset manifest: %w", err)
	}
	if err := requireCanonicalJSON(assetsRaw); err != nil {
		return Catalog{}, fmt.Errorf("personal-site asset manifest: %w", err)
	}
	assetHash := sha256.Sum256(assetsRaw)
	if hex.EncodeToString(assetHash[:]) != manifest.AssetsSHA256 {
		return Catalog{}, fmt.Errorf("personal-site asset manifest SHA-256 mismatch")
	}
	var assets assetManifest
	if err := decodeAssetManifestExact(assetsRaw, &assets); err != nil {
		return Catalog{}, fmt.Errorf("decode personal-site asset manifest: %w", err)
	}
	if assets.PackageID != manifest.PackageID || assets.PackageVersion != manifest.PackageVersion {
		return Catalog{}, fmt.Errorf("personal-site asset manifest identity mismatch")
	}
	if err := validatePackageAssets(assets.Assets, manifest.PackageVersion); err != nil {
		return Catalog{}, err
	}
	if err := loadPackageAssetBytes(assets.Assets); err != nil {
		return Catalog{}, err
	}

	registry := builder.PersonalSiteRegistry()
	result := Catalog{PackageID: manifest.PackageID, PackageVersion: manifest.PackageVersion, Assets: append([]PackageAsset(nil), assets.Assets...), Templates: make([]Template, 0, len(manifest.Templates))}
	assetByID, assetIDByPath := packageAssetSets(result.Assets)
	for index, entry := range manifest.Templates {
		if entry.Slug != officialSlugs[index] || entry.File != "templates/"+entry.Slug+".json" || !safeID.MatchString(entry.ID) || !sha256Hex.MatchString(entry.SHA256) {
			return Catalog{}, fmt.Errorf("invalid personal-site manifest entry %d", index)
		}
		raw, err := catalogFiles.ReadFile("catalog/" + entry.File)
		if err != nil {
			return Catalog{}, fmt.Errorf("read template %s: %w", entry.Slug, err)
		}
		if len(raw) > MaxTemplateBytes {
			return Catalog{}, fmt.Errorf("template %s exceeds byte budget", entry.Slug)
		}
		if err := requireCanonicalJSON(raw); err != nil {
			return Catalog{}, fmt.Errorf("template %s: %w", entry.Slug, err)
		}
		hash := sha256.Sum256(raw)
		if hex.EncodeToString(hash[:]) != entry.SHA256 {
			return Catalog{}, fmt.Errorf("template %s SHA-256 mismatch", entry.Slug)
		}
		var template Template
		if err := decodeTemplateExact(raw, &template); err != nil {
			return Catalog{}, fmt.Errorf("decode template %s: %w", entry.Slug, err)
		}
		template.SHA256 = entry.SHA256
		template.CanonicalJSON = append(json.RawMessage(nil), raw...)
		template.ByteSize = len(raw)
		if err := validateTemplate(&template, entry, manifest.PackageVersion, registry, assetByID, assetIDByPath); err != nil {
			return Catalog{}, fmt.Errorf("validate template %s: %w", entry.Slug, err)
		}
		result.Templates = append(result.Templates, template)
	}
	if err := validateCatalogIdentities(result.Templates); err != nil {
		return Catalog{}, err
	}
	return result, nil
}

func loadPackageAssetBytes(assets []PackageAsset) error {
	files, err := fs.Glob(catalogFiles, "catalog/assets/*.svg")
	if err != nil {
		return fmt.Errorf("list embedded package assets: %w", err)
	}
	expected := make(map[string]int, len(assets))
	for index, asset := range assets {
		expected["catalog/assets/"+asset.ID+".svg"] = index
	}
	if len(files) != len(expected) {
		return fmt.Errorf("embedded package asset set does not match manifest")
	}
	for _, file := range files {
		index, ok := expected[file]
		if !ok {
			return fmt.Errorf("embedded package asset %s is not declared", file)
		}
		raw, err := catalogFiles.ReadFile(file)
		if err != nil {
			return fmt.Errorf("read embedded package asset %s: %w", file, err)
		}
		asset := &assets[index]
		if len(raw) != asset.ByteSize {
			return fmt.Errorf("package asset %s byte size mismatch", asset.ID)
		}
		hash := sha256.Sum256(raw)
		if hex.EncodeToString(hash[:]) != asset.SHA256 {
			return fmt.Errorf("package asset %s SHA-256 mismatch", asset.ID)
		}
		if err := validateSVGAsset(raw, *asset); err != nil {
			return err
		}
		asset.CanonicalBytes = append([]byte(nil), raw...)
	}
	return nil
}

func decodeManifestExact(raw []byte, target *catalogManifest) error {
	fields, err := exactRawObject(raw, "manifest", []string{"assetsFile", "assetsSha256", "packageId", "packageVersion", "templates"})
	if err != nil {
		return err
	}
	var entries []json.RawMessage
	if err := decodeExactJSON(fields["templates"], &entries); err != nil {
		return fmt.Errorf("decode manifest templates: %w", err)
	}
	for index, entry := range entries {
		if _, err := exactRawObject(entry, fmt.Sprintf("manifest.templates[%d]", index), []string{"file", "id", "sha256", "slug"}); err != nil {
			return err
		}
	}
	return decodeExactJSON(raw, target)
}

func decodeAssetManifestExact(raw []byte, target *assetManifest) error {
	fields, err := exactRawObject(raw, "asset manifest", []string{"assets", "packageId", "packageVersion"})
	if err != nil {
		return err
	}
	var entries []json.RawMessage
	if err := decodeExactJSON(fields["assets"], &entries); err != nil {
		return fmt.Errorf("decode asset manifest assets: %w", err)
	}
	assetFields := []string{"alt", "byteSize", "height", "id", "license", "licenseSource", "mimeType", "path", "performanceTier", "sha256", "storageKey", "width"}
	for index, entry := range entries {
		if _, err := exactRawObject(entry, fmt.Sprintf("asset manifest.assets[%d]", index), assetFields); err != nil {
			return err
		}
	}
	return decodeExactJSON(raw, target)
}

func validatePackageAssets(assets []PackageAsset, packageVersion string) error {
	if !semver.MatchString(packageVersion) || len(assets) == 0 {
		return fmt.Errorf("personal-site package assets require a valid package version and non-empty catalog")
	}
	ids, paths, storageKeys, hashes := map[string]bool{}, map[string]bool{}, map[string]bool{}, map[string]bool{}
	total := 0
	for index, asset := range assets {
		expectedStorageKey := "personal-site/v1/assets/" + asset.ID + ".svg"
		if !safeID.MatchString(asset.ID) || len(asset.ID) > 80 || asset.Path != "/"+expectedStorageKey || asset.StorageKey != expectedStorageKey || strings.Contains(asset.Path, "..") || strings.Contains(asset.Path, `\`) {
			return fmt.Errorf("package asset %d has an invalid path or stable ID", index)
		}
		if ids[asset.ID] || paths[asset.Path] || storageKeys[asset.StorageKey] || hashes[asset.SHA256] {
			return fmt.Errorf("package asset identity, path, storage key, and hash values must be unique")
		}
		if asset.MIMEType != "image/svg+xml" || !sha256Hex.MatchString(asset.SHA256) || asset.ByteSize < 1 || asset.ByteSize > MaxAssetBytes || asset.Width < 1 || asset.Width > MaxAssetDimension || asset.Height < 1 || asset.Height > MaxAssetDimension || asset.PerformanceTier < 1 || asset.PerformanceTier > 3 {
			return fmt.Errorf("package asset %s has invalid media metadata or exceeds its budget", asset.ID)
		}
		if strings.TrimSpace(asset.Alt) == "" || asset.Alt != strings.TrimSpace(asset.Alt) || !strings.HasPrefix(asset.License, "Project-authored;") || !strings.Contains(asset.LicenseSource, "yk-web-generator") || !strings.Contains(asset.LicenseSource, "no third-party") {
			return fmt.Errorf("package asset %s must disclose project-authored license, source, and alt text", asset.ID)
		}
		ids[asset.ID], paths[asset.Path], storageKeys[asset.StorageKey], hashes[asset.SHA256] = true, true, true, true
		total += asset.ByteSize
	}
	if total > MaxAssetTotal {
		return fmt.Errorf("personal-site package assets exceed the total byte budget")
	}
	return nil
}

func packageAssetSets(assets []PackageAsset) (map[string]bool, map[string]string) {
	ids := make(map[string]bool, len(assets))
	pathToID := make(map[string]string, len(assets))
	for _, asset := range assets {
		ids[asset.ID] = true
		pathToID[asset.Path] = asset.ID
	}
	return ids, pathToID
}

func decodeTemplateExact(raw []byte, target *Template) error {
	fields, err := exactRawObject(raw, "template", []string{"componentTypes", "cover", "defaultPresetId", "description", "document", "effects", "id", "name", "packageId", "packageVersion", "recommendedThemeIds", "slug", "templateVersion"})
	if err != nil {
		return err
	}
	if _, err := exactRawObject(fields["cover"], "template.cover", []string{"alt", "componentType", "kind"}); err != nil {
		return err
	}
	return decodeExactJSON(raw, target)
}

func exactRawObject(raw []byte, context string, required []string) (map[string]json.RawMessage, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	start, err := decoder.Token()
	if err != nil {
		return nil, fmt.Errorf("decode %s: %w", context, err)
	}
	if delimiter, ok := start.(json.Delim); !ok || delimiter != '{' {
		return nil, fmt.Errorf("%s must be an object", context)
	}
	allowed := map[string]bool{}
	for _, field := range required {
		allowed[field] = true
	}
	fields := make(map[string]json.RawMessage, len(required))
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return nil, fmt.Errorf("decode %s key: %w", context, err)
		}
		key, ok := token.(string)
		if !ok || !allowed[key] {
			return nil, fmt.Errorf("%s has unknown or incorrectly-cased field %v", context, token)
		}
		if _, duplicate := fields[key]; duplicate {
			return nil, fmt.Errorf("%s has duplicate field %s", context, key)
		}
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return nil, fmt.Errorf("decode %s.%s: %w", context, key, err)
		}
		fields[key] = append(json.RawMessage(nil), value...)
	}
	if _, err := decoder.Token(); err != nil {
		return nil, fmt.Errorf("close %s: %w", context, err)
	}
	for _, field := range required {
		if _, ok := fields[field]; !ok {
			return nil, fmt.Errorf("%s is missing field %s", context, field)
		}
	}
	if token, err := decoder.Token(); err != io.EOF {
		if err == nil {
			return nil, fmt.Errorf("%s contains trailing value %v", context, token)
		}
		return nil, err
	}
	return fields, nil
}

func decodeExactJSON(raw []byte, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		if err == nil {
			return fmt.Errorf("JSON contains multiple values")
		}
		return err
	}
	return nil
}

func requireCanonicalJSON(raw []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return fmt.Errorf("decode canonical JSON: %w", err)
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		return fmt.Errorf("canonical JSON must contain exactly one value")
	}
	formatted, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return fmt.Errorf("format canonical JSON: %w", err)
	}
	formatted = append(formatted, '\n')
	if !bytes.Equal(raw, formatted) {
		return fmt.Errorf("JSON is not canonical UTF-8 with sorted keys and trailing LF")
	}
	return nil
}

func validateTemplate(template *Template, entry manifestEntry, packageVersion string, registry *builder.Registry, assetByID map[string]bool, assetIDByPath map[string]string) error {
	if template.ID != entry.ID || template.Slug != entry.Slug || template.PackageID != "personal-site" || template.PackageVersion != packageVersion || template.TemplateVersion < 1 {
		return fmt.Errorf("template identity does not match manifest")
	}
	if !safeID.MatchString(template.ID) || len(template.ID) > 128 || !safeID.MatchString(template.Slug) || len(template.Slug) > 128 || strings.TrimSpace(template.Name) == "" || strings.TrimSpace(template.Description) == "" {
		return fmt.Errorf("template has invalid stable metadata")
	}
	presets := map[string]bool{"technical-leader": true, "indie-maker": true, "design-engineer": true}
	themes := map[string]bool{"editorial-minimal": true, "digital-studio": true, "creative-gallery": true, "dark-terminal": true, "mist-blue-porcelain": true, "citrus-grid": true, "botanical-calm": true, "lavender-glass": true}
	components := map[string]bool{}
	for _, id := range []string{"site-header", "site-footer", "profile-summary", "project-list", "case-study", "resume-timeline", "skill-matrix", "note-list", "contact-panel", "media-gallery", "editorial-hero", "split-hero", "scene-hero-3d", "project-wall-3d", "horizontal-case-gallery", "bento-project-grid", "interactive-career-timeline", "skill-constellation", "contribution-heatmap", "fluid-photo-gallery"} {
		components[id] = true
	}
	effects := map[string]bool{}
	for _, id := range []string{"scroll-reveal", "magnetic-pointer", "spotlight-surface", "kinetic-heading", "depth-tilt", "particle-field", "shader-gradient", "image-distortion", "project-orbit", "terminal-sequence"} {
		effects[id] = true
	}
	if !presets[template.DefaultPresetID] || len(template.RecommendedThemeIDs) == 0 || template.Cover.Kind != "component" || strings.TrimSpace(template.Cover.Alt) == "" || !components[template.Cover.ComponentType] {
		return fmt.Errorf("template references invalid preset, theme, or cover")
	}
	if err := validateUniqueKnown(template.RecommendedThemeIDs, themes, "theme"); err != nil {
		return err
	}
	if err := validateUniqueKnown(template.ComponentTypes, components, "component"); err != nil {
		return err
	}
	if err := validateUniqueKnown(template.Effects, effects, "effect"); err != nil {
		return err
	}
	if len(template.Document.Pages) != len(requiredRoutes) || template.Document.TemplatePackageID != "personal-site" || template.Document.GlobalSettings.DefaultThemeID != template.RecommendedThemeIDs[0] {
		return fmt.Errorf("document package, theme, or page cardinality is inconsistent")
	}
	for index, page := range template.Document.Pages {
		if page.RoutePath != requiredRoutes[index] {
			return fmt.Errorf("page %d route %q is invalid", index, page.RoutePath)
		}
	}
	for _, id := range template.Document.AssetIDs {
		if !assetByID[id] {
			return fmt.Errorf("document references unknown package asset %s", id)
		}
	}
	if err := rejectUnsafeJSON(template.CanonicalJSON, assetIDByPath); err != nil {
		return err
	}
	if validationErrors := builder.ValidateDocument(template.Document, registry); len(validationErrors) != 0 {
		return fmt.Errorf("builder document invalid at %s: %s", validationErrors[0].Path, validationErrors[0].Message)
	}
	if err := validateDocumentStructuralIdentities(template.Document); err != nil {
		return err
	}
	usedComponents, usedEffects, pages, err := collectDocumentUsageByPage(template.Document)
	if err != nil {
		return err
	}
	if err := validateRouteSemantics(pages); err != nil {
		return err
	}
	if err := applyTemplateMetrics(template); err != nil {
		return err
	}
	if !sameStrings(usedComponents, template.ComponentTypes) {
		return fmt.Errorf("componentTypes must list used business components in first-use order")
	}
	if !sameStrings(usedEffects, template.Effects) {
		return fmt.Errorf("effects must list used effects in first-use order")
	}
	usedAssets, err := collectDocumentAssetIDs(template.Document, registry, assetIDByPath)
	if err != nil {
		return err
	}
	if !sameStrings(usedAssets, template.Document.AssetIDs) {
		return fmt.Errorf("assetIds must match referenced package assets in first-use order")
	}
	if !containsString(template.ComponentTypes, template.Cover.ComponentType) {
		return fmt.Errorf("cover component must be used by the template")
	}
	return nil
}

func validateCatalogIdentities(templates []Template) error {
	ids := map[string]bool{}
	for _, template := range templates {
		if ids[template.ID] {
			return fmt.Errorf("official template IDs must be unique")
		}
		ids[template.ID] = true
	}
	return nil
}

func validateDocumentStructuralIdentities(document builder.Document) error {
	seen := map[string]bool{}
	add := func(id string) error {
		if !safeID.MatchString(id) || len(id) > 128 || seen[id] {
			return fmt.Errorf("document structural IDs must be format-valid and globally unique")
		}
		seen[id] = true
		return nil
	}
	if err := add(document.ID); err != nil {
		return err
	}
	if err := add(document.ProjectID); err != nil {
		return err
	}
	for index := range document.Pages {
		page := &document.Pages[index]
		if err := add(page.ID); err != nil {
			return err
		}
		stack := []*builder.Node{page.Root}
		for len(stack) > 0 {
			node := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if node == nil {
				return fmt.Errorf("document structural node is missing")
			}
			if err := add(node.ID); err != nil {
				return err
			}
			slots := sortedSlots(node.Children)
			for slotIndex := len(slots) - 1; slotIndex >= 0; slotIndex-- {
				children := node.Children[slots[slotIndex]]
				for childIndex := len(children) - 1; childIndex >= 0; childIndex-- {
					stack = append(stack, children[childIndex])
				}
			}
		}
	}
	return nil
}

func rejectUnsafeJSON(raw []byte, allowedPaths ...map[string]string) error {
	knownPaths := map[string]string{}
	if len(allowedPaths) > 0 {
		knownPaths = allowedPaths[0]
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var root any
	if err := decoder.Decode(&root); err != nil {
		return fmt.Errorf("inspect template content: %w", err)
	}
	work := []any{root}
	for len(work) > 0 {
		value := work[len(work)-1]
		work = work[:len(work)-1]
		switch current := value.(type) {
		case string:
			if unsafeContent.MatchString(current) {
				return fmt.Errorf("template contains unsafe content")
			}
			if strings.HasPrefix(current, "/personal-site/") {
				if _, ok := knownPaths[current]; !ok {
					return fmt.Errorf("package asset reference is unavailable in the asset manifest")
				}
			}
		case []any:
			work = append(work, current...)
		case map[string]any:
			for _, child := range current {
				work = append(work, child)
			}
		}
	}
	return nil
}

func rejectAssetPathOutsideSchema(value any) error {
	switch current := value.(type) {
	case string:
		if strings.HasPrefix(current, "/personal-site/") {
			return fmt.Errorf("package asset path appears outside an asset schema")
		}
	case []any:
		for _, item := range current {
			if err := rejectAssetPathOutsideSchema(item); err != nil {
				return err
			}
		}
	case map[string]any:
		for _, item := range current {
			if err := rejectAssetPathOutsideSchema(item); err != nil {
				return err
			}
		}
	}
	return nil
}

func rejectAssetPathsInJSON(value any) error {
	raw, err := json.Marshal(value)
	if err != nil {
		return fmt.Errorf("inspect non-asset document content: %w", err)
	}
	var generic any
	if err := json.Unmarshal(raw, &generic); err != nil {
		return fmt.Errorf("inspect non-asset document content: %w", err)
	}
	return rejectAssetPathOutsideSchema(generic)
}

func collectSchemaAssetValue(value any, schema builder.PropertySchema, output *[]string, seen map[string]bool, assetIDByPath map[string]string) error {
	switch schema.Kind {
	case builder.PropertyAsset:
		path, ok := value.(string)
		if !ok {
			return fmt.Errorf("asset schema value must be a manifest path")
		}
		if path == "" {
			return nil
		}
		if strings.HasPrefix(path, "http:") || strings.HasPrefix(path, "https:") || strings.HasPrefix(path, "//") {
			return fmt.Errorf("asset schema cannot reference a remote package asset")
		}
		id, ok := assetIDByPath[path]
		if !ok {
			return fmt.Errorf("asset schema value is unavailable in the asset manifest")
		}
		if !seen[id] {
			seen[id] = true
			*output = append(*output, id)
		}
		return nil
	case builder.PropertyObject:
		record, ok := value.(map[string]any)
		if !ok {
			return nil
		}
		keys := make([]string, 0, len(record))
		for key := range record {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			field, exists := schema.Fields[key]
			if !exists {
				if err := rejectAssetPathOutsideSchema(record[key]); err != nil {
					return err
				}
			} else if err := collectSchemaAssetValue(record[key], field, output, seen, assetIDByPath); err != nil {
				return err
			}
		}
		return nil
	case builder.PropertyList:
		items, ok := value.([]any)
		if !ok || schema.Item == nil {
			return nil
		}
		for _, item := range items {
			if err := collectSchemaAssetValue(item, *schema.Item, output, seen, assetIDByPath); err != nil {
				return err
			}
		}
		return nil
	default:
		return rejectAssetPathOutsideSchema(value)
	}
}

func collectDocumentAssetIDs(document builder.Document, registry *builder.Registry, assetIDByPath map[string]string) ([]string, error) {
	result := []string{}
	seen := map[string]bool{}
	if err := rejectAssetPathsInJSON(document.DataSources); err != nil {
		return nil, err
	}
	if err := rejectAssetPathsInJSON(document.GlobalSettings); err != nil {
		return nil, err
	}
	for pageIndex := range document.Pages {
		page := &document.Pages[pageIndex]
		if err := rejectAssetPathsInJSON(map[string]any{"id": page.ID, "key": page.Key, "routePath": page.RoutePath, "seo": page.SEO, "title": page.Title}); err != nil {
			return nil, err
		}
		stack := []*builder.Node{page.Root}
		for len(stack) > 0 {
			node := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if node == nil {
				return nil, fmt.Errorf("document asset usage contains a missing node")
			}
			descriptor, ok := registry.Get(node.ComponentType, node.ComponentVersion)
			if !ok {
				return nil, fmt.Errorf("node %s has no component schema", node.ID)
			}
			keys := make([]string, 0, len(node.Props))
			for key := range node.Props {
				keys = append(keys, key)
			}
			sort.Strings(keys)
			for _, key := range keys {
				if schema, exists := descriptor.PropertySchemas[key]; !exists {
					if err := rejectAssetPathOutsideSchema(node.Props[key]); err != nil {
						return nil, err
					}
				} else if err := collectSchemaAssetValue(node.Props[key], schema, &result, seen, assetIDByPath); err != nil {
					return nil, err
				}
			}
			if err := rejectAssetPathsInJSON(map[string]any{"bindings": node.Bindings, "editor": node.Editor, "effects": node.Effects, "responsive": node.Responsive, "styles": node.Styles}); err != nil {
				return nil, err
			}
			slots := sortedSlots(node.Children)
			for slotIndex := len(slots) - 1; slotIndex >= 0; slotIndex-- {
				children := node.Children[slots[slotIndex]]
				for childIndex := len(children) - 1; childIndex >= 0; childIndex-- {
					stack = append(stack, children[childIndex])
				}
			}
		}
	}
	return result, nil
}

func businessComponentSet() map[string]bool {
	result := map[string]bool{}
	for _, id := range []string{"site-header", "site-footer", "profile-summary", "project-list", "case-study", "resume-timeline", "skill-matrix", "note-list", "contact-panel", "media-gallery", "editorial-hero", "split-hero", "scene-hero-3d", "project-wall-3d", "horizontal-case-gallery", "bento-project-grid", "interactive-career-timeline", "skill-constellation", "contribution-heatmap", "fluid-photo-gallery"} {
		result[id] = true
	}
	return result
}

func sortedSlots(children map[string][]*builder.Node) []string {
	slots := make([]string, 0, len(children))
	for slot := range children {
		slots = append(slots, slot)
	}
	sort.Strings(slots)
	return slots
}

func collectDocumentUsage(document builder.Document) ([]string, []string, error) {
	components, effects, _, err := collectDocumentUsageByPage(document)
	return components, effects, err
}

func collectDocumentUsageByPage(document builder.Document) ([]string, []string, map[string][]string, error) {
	business := businessComponentSet()
	components, effects := []string{}, []string{}
	componentSeen, effectSeen := map[string]bool{}, map[string]bool{}
	pages := map[string][]string{}
	for pageIndex := range document.Pages {
		page := &document.Pages[pageIndex]
		stack := []*builder.Node{page.Root}
		for len(stack) > 0 {
			node := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if node == nil {
				return nil, nil, nil, fmt.Errorf("document usage contains a missing node")
			}
			if business[node.ComponentType] {
				pages[page.RoutePath] = append(pages[page.RoutePath], node.ComponentType)
				if !componentSeen[node.ComponentType] {
					componentSeen[node.ComponentType] = true
					components = append(components, node.ComponentType)
				}
			}
			nodeEffects := map[string]bool{}
			for _, effect := range node.Effects {
				if nodeEffects[effect.ID] {
					return nil, nil, nil, fmt.Errorf("node %s has duplicate effect %s", node.ID, effect.ID)
				}
				nodeEffects[effect.ID] = true
				if !effectSeen[effect.ID] {
					effectSeen[effect.ID] = true
					effects = append(effects, effect.ID)
				}
			}
			slots := sortedSlots(node.Children)
			for slotIndex := len(slots) - 1; slotIndex >= 0; slotIndex-- {
				children := node.Children[slots[slotIndex]]
				for childIndex := len(children) - 1; childIndex >= 0; childIndex-- {
					stack = append(stack, children[childIndex])
				}
			}
		}
	}
	return components, effects, pages, nil
}

func applyTemplateMetrics(template *Template) error {
	type frame struct {
		node  *builder.Node
		depth int
	}
	template.NodeCount, template.MaxDepth = 0, 0
	stack := make([]frame, 0, len(template.Document.Pages))
	for index := len(template.Document.Pages) - 1; index >= 0; index-- {
		stack = append(stack, frame{template.Document.Pages[index].Root, 1})
	}
	for len(stack) > 0 {
		current := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		template.NodeCount++
		if template.NodeCount > MaxTemplateNodes {
			return fmt.Errorf("template exceeds node budget")
		}
		if current.depth > MaxTemplateDepth {
			return fmt.Errorf("template exceeds node depth budget")
		}
		if current.depth > template.MaxDepth {
			template.MaxDepth = current.depth
		}
		if len(current.node.Styles) != 0 {
			return fmt.Errorf("arbitrary CSS styles are prohibited")
		}
		for key := range current.node.Responsive {
			if key != "columns" && key != "gap" {
				return fmt.Errorf("unsupported responsive property %s", key)
			}
		}
		slots := sortedSlots(current.node.Children)
		for slotIndex := len(slots) - 1; slotIndex >= 0; slotIndex-- {
			children := current.node.Children[slots[slotIndex]]
			for index := len(children) - 1; index >= 0; index-- {
				stack = append(stack, frame{children[index], current.depth + 1})
			}
		}
	}
	return nil
}

func validateRouteSemantics(pages map[string][]string) error {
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
			return fmt.Errorf("route %s requires main content", route)
		}
		for _, group := range groups {
			matched := false
			for _, component := range components {
				if containsString(group, component) {
					matched = true
					break
				}
			}
			if !matched {
				return fmt.Errorf("route %s is missing semantic content %s", route, strings.Join(group, "|"))
			}
		}
	}
	if len(pages["/"]) < 3 || len(pages["/resume"]) < 2 || len(pages["/about"]) < 2 {
		return fmt.Errorf("key routes require multiple meaningful components")
	}
	return nil
}

func validateUniqueKnown(values []string, known map[string]bool, label string) error {
	seen := map[string]bool{}
	for _, value := range values {
		if !known[value] {
			return fmt.Errorf("unknown %s %s", label, value)
		}
		if seen[value] {
			return fmt.Errorf("duplicate %s %s", label, value)
		}
		seen[value] = true
	}
	return nil
}

func sameStrings(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}
