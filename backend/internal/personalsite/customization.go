package personalsite

import (
	"fmt"

	"yk-web-generator/backend/internal/builder"
)

type presetProfile struct{ Role, Headline, Summary string }

var presetProfiles = map[string]presetProfile{
	"technical-leader": {Role: "技术负责人", Headline: "把复杂系统变成可持续的产品能力", Summary: "专注系统架构、工程效能、团队领导与技术写作。"},
	"indie-maker":      {Role: "独立开发者", Headline: "从真实问题出发，持续交付有价值的产品", Summary: "展示产品作品、增长证据、构建日志与客户价值。"},
	"design-engineer":  {Role: "设计工程师", Headline: "在设计精度与工程质量之间建立同一种语言", Summary: "聚焦设计系统、交互原型、视觉工艺与创作过程。"},
}

var customizationThemeIDs = map[string]bool{
	"editorial-minimal": true, "digital-studio": true, "creative-gallery": true, "dark-terminal": true,
	"mist-blue-porcelain": true, "citrus-grid": true, "botanical-calm": true, "lavender-glass": true,
}

type customizationStrategy struct{}

func NewCustomizationStrategy() builder.TemplateCustomizationStrategy { return customizationStrategy{} }

// CustomizationProvider is the package-owned production capability selected by
// the application composition root for an exact package pin.
type CustomizationProvider struct{}

func NewCustomizationProvider() CustomizationProvider { return CustomizationProvider{} }

func (CustomizationProvider) CustomizationFor(packageID, packageVersion string) (builder.TemplateCustomizationStrategy, error) {
	if packageID != "personal-site" || packageVersion != "1.0.0" {
		return nil, fmt.Errorf("unsupported personal-site package pin")
	}
	return NewCustomizationStrategy(), nil
}

func (customizationStrategy) CustomizeClone(document builder.Document, request builder.TemplateCustomizationRequest) (builder.Document, error) {
	owned, err := builder.CloneDocument(document)
	if err != nil {
		return builder.Document{}, err
	}
	if request.ThemeID != "" {
		if !customizationThemeIDs[request.ThemeID] {
			return builder.Document{}, fmt.Errorf("unknown personal-site theme")
		}
		owned.GlobalSettings.DefaultThemeID = request.ThemeID
	}
	if request.PresetID == "" {
		return owned, nil
	}
	profile, ok := presetProfiles[request.PresetID]
	if !ok {
		return builder.Document{}, fmt.Errorf("unknown personal-site preset")
	}
	identity, _ := owned.DataSources["identity"].(map[string]any)
	if identity == nil {
		identity = map[string]any{}
		owned.DataSources["identity"] = identity
	}
	identity["role"], identity["headline"], identity["summary"] = profile.Role, profile.Headline, profile.Summary
	for _, page := range owned.Pages {
		applyProfile(page.Root, profile)
	}
	return owned, nil
}

func applyProfile(node *builder.Node, profile presetProfile) {
	if node == nil {
		return
	}
	switch node.ComponentType {
	case "profile-summary":
		if _, ok := node.Props["role"]; ok {
			node.Props["role"] = profile.Role
		}
		if _, ok := node.Props["summary"]; ok {
			node.Props["summary"] = profile.Summary
		}
	case "editorial-hero", "split-hero", "scene-hero-3d", "content.hero":
		if _, ok := node.Props["heading"]; ok {
			node.Props["heading"] = profile.Headline
		}
		if _, ok := node.Props["summary"]; ok {
			node.Props["summary"] = profile.Summary
		}
	}
	for _, children := range node.Children {
		for _, child := range children {
			applyProfile(child, profile)
		}
	}
}
