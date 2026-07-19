package generator

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// ThemeSchemaV2 是 DB tokens 列、API 传输与编辑器内部模型共用的主题文档契约版本。
const ThemeSchemaV2 = "theme/v2"

// themeV2SemanticKeys 是 semantic.light/dark 必须包含的 v1 全 12 键（顺序稳定）。
var themeV2SemanticKeys = []string{"bg", "surface", "ink", "muted", "line", "accent", "accent2", "focus", "danger", "radius", "shadow", "fontBody"}

// themeV2ColorKeys 是 12 键中必须满足合法 hex 的颜色键；其余键（radius/shadow/fontBody）只要求非空。
var themeV2ColorKeys = map[string]bool{
	"bg": true, "surface": true, "ink": true, "muted": true, "line": true,
	"accent": true, "accent2": true, "focus": true, "danger": true,
}

// themeV2PrimarySteps 是 color.primary / color.neutral 允许的色阶档位。
// 950 在 v1 派生色阶之外，仅允许作为显式覆盖存在。
var themeV2PrimarySteps = []string{"50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"}

// ThemeV2ValidationError 聚合 theme/v2 文档的全部硬性校验问题，供 API 层一次性返回。
type ThemeV2ValidationError struct {
	Issues []string
}

func (e *ThemeV2ValidationError) Error() string {
	return "theme/v2 validation failed: " + strings.Join(e.Issues, "; ")
}

// themeV2Document 是校验与拍平共享的最小解析视图。typography/space/radius/elevation/motion
// 等可选分区在 P0 不做结构约束，原样随文档持久化。
type themeV2Document struct {
	Schema string `json:"schema"`
	Color  struct {
		Primary  map[string]string `json:"primary"`
		Neutral  map[string]string `json:"neutral"`
		Semantic map[string]string `json:"semantic"`
	} `json:"color"`
	Semantic struct {
		Light map[string]string `json:"light"`
		Dark  map[string]string `json:"dark"`
	} `json:"semantic"`
}

func decodeThemeV2(raw []byte) (*themeV2Document, error) {
	document := &themeV2Document{}
	if err := json.Unmarshal(raw, document); err != nil {
		return nil, err
	}
	return document, nil
}

// ValidateThemeV2Document 校验 theme/v2 原始 JSON 文档。
//
// 硬拒绝：schema 不是 theme/v2、semantic.light 缺少 v1 全 12 键、颜色键不是合法 hex、
// 或 ink/bg、accent/surface 任一对比度低于 3:1。对比度落在 3:1–4.5:1 区间时放行，
// 但在返回的 warnings 中逐条说明；≥ 4.5:1 无警告。semantic.dark 可选，存在时同构校验。
func ValidateThemeV2Document(raw []byte) (warnings []string, err error) {
	document, decodeErr := decodeThemeV2(raw)
	if decodeErr != nil {
		return nil, &ThemeV2ValidationError{Issues: []string{"document must be valid JSON: " + decodeErr.Error()}}
	}

	issues := []string{}
	if document.Schema != ThemeSchemaV2 {
		issues = append(issues, fmt.Sprintf("schema must be %q, got %q", ThemeSchemaV2, document.Schema))
	}

	light := document.Semantic.Light
	if len(light) == 0 {
		issues = append(issues, "semantic.light is required and must contain all 12 v1 keys")
	} else {
		issues = append(issues, validateThemeV2Variant("semantic.light", light)...)
	}
	dark := document.Semantic.Dark
	if len(dark) > 0 {
		issues = append(issues, validateThemeV2Variant("semantic.dark", dark)...)
	}

	issues = append(issues, validateThemeV2ScaleMap("color.primary", document.Color.Primary)...)
	issues = append(issues, validateThemeV2ScaleMap("color.neutral", document.Color.Neutral)...)
	for key, value := range document.Color.Semantic {
		if _, ok := parseHexColor(value); !ok {
			issues = append(issues, fmt.Sprintf("color.semantic.%s must be a valid hex color, got %q", key, value))
		}
	}
	if len(issues) > 0 {
		sort.Strings(issues)
		return nil, &ThemeV2ValidationError{Issues: issues}
	}

	// 对比度校验在结构合法后进行，此时所有颜色键均可解析。
	for _, variant := range []struct {
		name   string
		values map[string]string
	}{
		{name: "semantic.light", values: light},
		{name: "semantic.dark", values: dark},
	} {
		if len(variant.values) == 0 {
			continue
		}
		for _, pair := range [][2]string{{"ink", "bg"}, {"accent", "surface"}} {
			ratio, ok := contrastRatioHex(variant.values[pair[0]], variant.values[pair[1]])
			if !ok {
				continue
			}
			switch {
			case ratio < contrastMinimumRatio:
				issues = append(issues, fmt.Sprintf("%s: %s/%s contrast %.2f:1 is below the %.1f:1 minimum", variant.name, pair[0], pair[1], ratio, contrastMinimumRatio))
			case ratio < contrastAARatio:
				warnings = append(warnings, fmt.Sprintf("%s: %s/%s contrast %.2f:1 is below the %.1f:1 WCAG AA recommendation", variant.name, pair[0], pair[1], ratio, contrastAARatio))
			}
		}
	}
	if len(issues) > 0 {
		return nil, &ThemeV2ValidationError{Issues: issues}
	}
	return warnings, nil
}

// validateThemeV2Variant 校验一个语义变体（light 或 dark）的 12 键完整性与颜色合法性。
func validateThemeV2Variant(name string, values map[string]string) []string {
	issues := []string{}
	for _, key := range themeV2SemanticKeys {
		value, ok := values[key]
		if !ok || strings.TrimSpace(value) == "" {
			issues = append(issues, fmt.Sprintf("%s is missing required key %q", name, key))
			continue
		}
		if themeV2ColorKeys[key] {
			if _, ok := parseHexColor(value); !ok {
				issues = append(issues, fmt.Sprintf("%s.%s must be a valid hex color, got %q", name, key, value))
			}
		}
	}
	return issues
}

// validateThemeV2ScaleMap 校验 color.primary / color.neutral 的档位名与 hex 值。
func validateThemeV2ScaleMap(name string, values map[string]string) []string {
	issues := []string{}
	for step, value := range values {
		if !themeV2KnownStep(step) {
			issues = append(issues, fmt.Sprintf("%s has unknown scale step %q (allowed: %s)", name, step, strings.Join(themeV2PrimarySteps, ", ")))
			continue
		}
		if _, ok := parseHexColor(value); !ok {
			issues = append(issues, fmt.Sprintf("%s.%s must be a valid hex color, got %q", name, step, value))
		}
	}
	return issues
}

func themeV2KnownStep(step string) bool {
	for _, known := range themeV2PrimarySteps {
		if step == known {
			return true
		}
	}
	return false
}

// FlattenThemeV2Tokens 把 theme/v2 文档拍平为 v1 token 键，供现有 writer 消费：
// semantic.light 全 12 键原样输出；primary 色阶先由 accent 派生，再按 color.primary
// 的逐格覆盖修正；color.semantic 中不属于 12 键的语义色（如 success/warning/info）
// 一并展开。danger 等 12 键始终以 semantic.light 为准。
//
// 调用方应先通过 ValidateThemeV2Document；本函数对非法输入保持宽容（跳过无法解析的
// 覆盖），不会返回校验错误，只在文档无法解析时返回错误。
func FlattenThemeV2Tokens(raw []byte) (map[string]string, error) {
	document, err := decodeThemeV2(raw)
	if err != nil {
		return nil, fmt.Errorf("flatten theme/v2 tokens: %w", err)
	}
	light := document.Semantic.Light
	tokens := make(map[string]string, len(themeV2SemanticKeys)+len(themeV2PrimarySteps)+len(document.Color.Semantic))
	for _, key := range themeV2SemanticKeys {
		if value := strings.TrimSpace(light[key]); value != "" {
			tokens[key] = value
		}
	}
	for step, value := range derivePrimaryScale(tokens["accent"]) {
		tokens["primary"+step] = value
	}
	for step, value := range document.Color.Primary {
		if !themeV2KnownStep(step) {
			continue
		}
		if parsed, ok := parseHexColor(value); ok {
			tokens["primary"+step] = parsed.hex()
		}
	}
	for key, value := range document.Color.Semantic {
		if themeV2ColorKeys[key] || key == "radius" || key == "shadow" || key == "fontBody" {
			continue
		}
		if parsed, ok := parseHexColor(value); ok {
			tokens[key] = parsed.hex()
		}
	}
	return tokens, nil
}

// ThemeV2DocumentFromV1Tokens 把 v1 token map（themeCatalog() 的形状）包装为
// theme/v2 文档：12 个语义键进入 semantic.light，primary* 色阶进入 color.primary。
// 输出字节经 encoding/json 序列化，map 键有序，内容确定。
func ThemeV2DocumentFromV1Tokens(tokens map[string]string) ([]byte, error) {
	light := make(map[string]string, len(themeV2SemanticKeys))
	for _, key := range themeV2SemanticKeys {
		if value := strings.TrimSpace(tokens[key]); value != "" {
			light[key] = value
		}
	}
	primary := map[string]string{}
	for key, value := range tokens {
		if step := strings.TrimPrefix(key, "primary"); step != key && themeV2KnownStep(step) {
			primary[step] = value
		}
	}
	document := map[string]any{
		"schema": ThemeSchemaV2,
		"color": map[string]any{
			"primary":  primary,
			"neutral":  map[string]string{},
			"semantic": map[string]string{},
		},
		"semantic": map[string]any{
			"light": light,
		},
	}
	encoded, err := json.Marshal(document)
	if err != nil {
		return nil, fmt.Errorf("encode theme/v2 document from v1 tokens: %w", err)
	}
	return encoded, nil
}
