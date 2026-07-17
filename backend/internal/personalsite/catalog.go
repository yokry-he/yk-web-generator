package personalsite

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"strings"

	"yk-web-generator/backend/internal/builder"
)

const (
	MaxTemplateBytes = 128 * 1024
	MaxTemplateNodes = 128
	MaxTemplateDepth = 16
)

var (
	officialSlugs  = []string{"technical-vanguard", "open-source-builder", "indie-creator", "digital-atelier", "design-engineer-portfolio", "creative-archive"}
	requiredRoutes = []string{"/", "/resume", "/projects", "/projects/:slug", "/gallery", "/notes", "/about", "/contact"}
	safeID         = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	semver         = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)
	sha256Hex      = regexp.MustCompile(`^[a-f0-9]{64}$`)
	unsafeContent  = regexp.MustCompile(`(?i)</?[a-z][^>]*>|javascript\s*:|data\s*:\s*text/html`)
)

//go:embed catalog/manifest.json catalog/templates/*.json
var catalogFiles embed.FS

type Catalog struct {
	PackageID      string
	PackageVersion string
	Templates      []Template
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
	PackageID      string          `json:"packageId"`
	PackageVersion string          `json:"packageVersion"`
	Templates      []manifestEntry `json:"templates"`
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
	if err := decodeExactJSON(manifestRaw, &manifest); err != nil {
		return Catalog{}, fmt.Errorf("decode personal-site manifest: %w", err)
	}
	if manifest.PackageID != "personal-site" || !semver.MatchString(manifest.PackageVersion) {
		return Catalog{}, fmt.Errorf("invalid personal-site manifest identity")
	}
	if len(manifest.Templates) != len(officialSlugs) {
		return Catalog{}, fmt.Errorf("personal-site manifest must contain %d templates", len(officialSlugs))
	}

	registry := builder.PersonalSiteRegistry()
	result := Catalog{PackageID: manifest.PackageID, PackageVersion: manifest.PackageVersion, Templates: make([]Template, 0, len(manifest.Templates))}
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
		if err := decodeExactJSON(raw, &template); err != nil {
			return Catalog{}, fmt.Errorf("decode template %s: %w", entry.Slug, err)
		}
		template.SHA256 = entry.SHA256
		template.CanonicalJSON = append(json.RawMessage(nil), raw...)
		template.ByteSize = len(raw)
		if err := validateTemplate(&template, entry, manifest.PackageVersion, registry); err != nil {
			return Catalog{}, fmt.Errorf("validate template %s: %w", entry.Slug, err)
		}
		result.Templates = append(result.Templates, template)
	}
	return result, nil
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

func validateTemplate(template *Template, entry manifestEntry, packageVersion string, registry *builder.Registry) error {
	if template.ID != entry.ID || template.Slug != entry.Slug || template.PackageID != "personal-site" || template.PackageVersion != packageVersion || template.TemplateVersion < 1 {
		return fmt.Errorf("template identity does not match manifest")
	}
	if !safeID.MatchString(template.ID) || !safeID.MatchString(template.Slug) || strings.TrimSpace(template.Name) == "" || strings.TrimSpace(template.Description) == "" {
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
	if !strings.HasPrefix(template.Document.ID, "official-source-") || !strings.HasPrefix(template.Document.ProjectID, "official-source-") {
		return fmt.Errorf("document requires stable source IDs")
	}
	for index, page := range template.Document.Pages {
		if page.RoutePath != requiredRoutes[index] {
			return fmt.Errorf("page %d route %q is invalid", index, page.RoutePath)
		}
	}
	if len(template.Document.AssetIDs) != 0 {
		return fmt.Errorf("Task 7 templates cannot reference package assets before the curated asset manifest")
	}
	if err := rejectUnsafeJSON(template.CanonicalJSON); err != nil {
		return err
	}
	if validationErrors := builder.ValidateDocument(template.Document, registry); len(validationErrors) != 0 {
		return fmt.Errorf("builder document invalid at %s: %s", validationErrors[0].Path, validationErrors[0].Message)
	}
	usedComponents, usedEffects, err := templateMetrics(template)
	if err != nil {
		return err
	}
	if !sameStrings(usedComponents, template.ComponentTypes) {
		return fmt.Errorf("componentTypes must list used business components in first-use order")
	}
	if !sameStrings(usedEffects, template.Effects) {
		return fmt.Errorf("effects must list used effects in first-use order")
	}
	if !containsString(template.ComponentTypes, template.Cover.ComponentType) {
		return fmt.Errorf("cover component must be used by the template")
	}
	return nil
}

func rejectUnsafeJSON(raw []byte) error {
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

func templateMetrics(template *Template) ([]string, []string, error) {
	type frame struct {
		node  *builder.Node
		depth int
	}
	used, usedSet, usedEffects, usedEffectSet, nodeIDs := []string{}, map[string]bool{}, []string{}, map[string]bool{}, map[string]bool{}
	business := map[string]bool{}
	for _, id := range []string{"site-header", "site-footer", "profile-summary", "project-list", "case-study", "resume-timeline", "skill-matrix", "note-list", "contact-panel", "media-gallery", "editorial-hero", "split-hero", "scene-hero-3d", "project-wall-3d", "horizontal-case-gallery", "bento-project-grid", "interactive-career-timeline", "skill-constellation", "contribution-heatmap", "fluid-photo-gallery"} {
		business[id] = true
	}
	stack := make([]frame, 0, len(template.Document.Pages))
	for index := len(template.Document.Pages) - 1; index >= 0; index-- {
		stack = append(stack, frame{template.Document.Pages[index].Root, 1})
	}
	for len(stack) > 0 {
		current := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		template.NodeCount++
		if template.NodeCount > MaxTemplateNodes {
			return nil, nil, fmt.Errorf("template exceeds node budget")
		}
		if current.depth > MaxTemplateDepth {
			return nil, nil, fmt.Errorf("template exceeds node depth budget")
		}
		if current.depth > template.MaxDepth {
			template.MaxDepth = current.depth
		}
		if nodeIDs[current.node.ID] {
			return nil, nil, fmt.Errorf("duplicate source node ID %s", current.node.ID)
		}
		nodeIDs[current.node.ID] = true
		if len(current.node.Styles) != 0 {
			return nil, nil, fmt.Errorf("arbitrary CSS styles are prohibited")
		}
		for key := range current.node.Responsive {
			if key != "columns" && key != "gap" {
				return nil, nil, fmt.Errorf("unsupported responsive property %s", key)
			}
		}
		if business[current.node.ComponentType] && !usedSet[current.node.ComponentType] {
			usedSet[current.node.ComponentType] = true
			used = append(used, current.node.ComponentType)
		}
		for _, effect := range current.node.Effects {
			if !usedEffectSet[effect.ID] {
				usedEffectSet[effect.ID] = true
				usedEffects = append(usedEffects, effect.ID)
			}
		}
		children := current.node.Children["default"]
		for index := len(children) - 1; index >= 0; index-- {
			stack = append(stack, frame{children[index], current.depth + 1})
		}
	}
	return used, usedEffects, nil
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
