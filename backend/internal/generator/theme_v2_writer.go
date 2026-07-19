package generator

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// 本文件是 Theme Studio P0-2 的 writer 扩展：在 v1 产物 byte 级不变的红线内，
// 为携带 theme/v2 数据（ThemeOption.TokensV2）且模板声明 themeContract:"v2" 的
// 生成路径输出增量键与 dark 变体块。
//
// 契约矩阵：
//
//	主题\模板   v1 契约            v2 契约
//	v1 主题     老键（红线锁定）    老键
//	v2 主题     老键               老键 + 增量键 + dark 块（TS 追加 variants）
//
// 增量键（方案第 1 节冻结）：--font-display、--space-1…12、--radius-{sm,lg,pill}、
// --elevation-{1,2,3}、--motion-{fast,base}、--primary-950（仅显式覆盖时输出）。
// dark 变体：首主题输出 [data-theme="dark"]，其余输出 .theme-<id>-dark；
// semantic.dark 缺省时由 light 确定性派生（mix 比例见 deriveDarkSemanticTokens）。

const (
	// ThemeContractV1 是默认契约：模板只接收 v1 老键，产物与历史版本逐字节一致。
	ThemeContractV1 = "v1"
	// ThemeContractV2 允许 writer 为携带 theme/v2 数据的主题输出增量键与 dark 块。
	ThemeContractV2 = "v2"
)

// normalizeThemeContract 归一化 manifest 的 themeContract 声明；
// 空值与未知值一律按 v1 处理，保证旧模板行为不变。
func normalizeThemeContract(raw string) string {
	if strings.EqualFold(strings.TrimSpace(raw), ThemeContractV2) {
		return ThemeContractV2
	}
	return ThemeContractV1
}

// themeV2Extras 是 writer 视角的 theme/v2 增量分区解析视图；
// 结构校验（12 键、hex、对比度）在 API 写入侧已完成，这里只做宽容读取。
type themeV2Extras struct {
	Typography struct {
		FontBody    string `json:"fontBody"`
		FontDisplay string `json:"fontDisplay"`
	} `json:"typography"`
	Space struct {
		Unit float64 `json:"unit"`
	} `json:"space"`
	Radius    map[string]string `json:"radius"`
	Elevation map[string]string `json:"elevation"`
	Motion    struct {
		DurationFast string `json:"durationFast"`
		DurationBase string `json:"durationBase"`
	} `json:"motion"`
	Primary950 string
	Dark       map[string]string
}

// decodeThemeV2Extras 解析 ThemeOption.TokensV2；文档缺失、非 theme/v2 或
// 缺 semantic.light 时返回 ok=false，调用方按纯 v1 主题处理。
func decodeThemeV2Extras(raw json.RawMessage) (themeV2Extras, bool) {
	var extras themeV2Extras
	if len(bytes.TrimSpace(raw)) == 0 {
		return extras, false
	}
	base, err := decodeThemeV2(raw)
	if err != nil || base.Schema != ThemeSchemaV2 || len(base.Semantic.Light) == 0 {
		return extras, false
	}
	if err := json.Unmarshal(raw, &extras); err != nil {
		return themeV2Extras{}, false
	}
	extras.Primary950 = strings.TrimSpace(base.Color.Primary["950"])
	extras.Dark = base.Semantic.Dark
	return extras, true
}

// themeCSSContentForContract 输出主题 CSS：首主题 :root、其余 .theme-<id> 不变；
// v2 契约下携带 theme/v2 数据的主题追加增量键，并各带一个 dark 变体块。
func themeCSSContentForContract(themes []ThemeOption, contract string) string {
	if len(themes) == 0 {
		themes = []ThemeOption{themeCatalog()[2]}
	}
	v2 := normalizeThemeContract(contract) == ThemeContractV2
	var blocks []string
	for index, theme := range themes {
		selector := `.theme-` + theme.ID
		if index == 0 {
			selector = ":root"
		}
		var extras themeV2Extras
		hasV2 := false
		if v2 {
			extras, hasV2 = decodeThemeV2Extras(theme.TokensV2)
		}
		blocks = append(blocks, themeCSSLightBlock(selector, theme, extras, hasV2))
		if !hasV2 {
			continue
		}
		darkSelector := `.theme-` + theme.ID + `-dark`
		if index == 0 {
			darkSelector = `[data-theme="dark"]`
		}
		blocks = append(blocks, themeCSSDarkBlock(darkSelector, theme, extras))
	}
	return strings.Join(blocks, "\n\n") + "\n"
}

// themeCSSLightBlock 渲染 light 块。hasV2=false 时输出与 v1 writer 逐字节一致；
// hasV2=true 时在既有 23 个声明后追加增量键声明。
func themeCSSLightBlock(selector string, theme ThemeOption, extras themeV2Extras, hasV2 bool) string {
	scale := derivePrimaryScale(themeToken(theme, "accent"))
	var block strings.Builder
	fmt.Fprintf(&block, `%s {
  --bg: %s;
  --surface: %s;
  --ink: %s;
  --muted: %s;
  --line: %s;
  --accent: %s;
  --accent-2: %s;
  --radius: %s;
  --shadow: %s;
  --focus: %s;
  --danger: %s;
  --font-body: %s;
  --primary-50: %s;
  --primary-100: %s;
  --primary-200: %s;
  --primary-300: %s;
  --primary-400: %s;
  --primary-500: %s;
  --primary-600: %s;
  --primary-700: %s;
  --primary-800: %s;
  --primary-900: %s;`, selector, themeToken(theme, "bg"), themeToken(theme, "surface"), themeToken(theme, "ink"), themeToken(theme, "muted"), themeToken(theme, "line"), themeToken(theme, "accent"), themeToken(theme, "accent2"), themeToken(theme, "radius"), themeToken(theme, "shadow"), themeTokenOr(theme, "focus", scale["600"]), themeToken(theme, "danger"), themeToken(theme, "fontBody"),
		themeTokenOr(theme, "primary50", scale["50"]), themeTokenOr(theme, "primary100", scale["100"]), themeTokenOr(theme, "primary200", scale["200"]), themeTokenOr(theme, "primary300", scale["300"]), themeTokenOr(theme, "primary400", scale["400"]), themeTokenOr(theme, "primary500", scale["500"]), themeTokenOr(theme, "primary600", scale["600"]), themeTokenOr(theme, "primary700", scale["700"]), themeTokenOr(theme, "primary800", scale["800"]), themeTokenOr(theme, "primary900", scale["900"]))
	if hasV2 {
		for _, variable := range themeV2IncrementalVars(theme, extras, false) {
			fmt.Fprintf(&block, "\n  --%s: %s;", variable.key, variable.value)
		}
	}
	block.WriteString("\n}")
	return block.String()
}

// themeCSSDarkBlock 渲染 dark 变体块：键布局与 light 块一致，颜色取
// semantic.dark 显式值或派生值；primary 色阶由 dark accent 重新派生。
func themeCSSDarkBlock(selector string, theme ThemeOption, extras themeV2Extras) string {
	dark := deriveDarkSemanticTokens(theme, extras)
	scale := derivePrimaryScale(dark["accent"])
	var block strings.Builder
	fmt.Fprintf(&block, `%s {
  --bg: %s;
  --surface: %s;
  --ink: %s;
  --muted: %s;
  --line: %s;
  --accent: %s;
  --accent-2: %s;
  --radius: %s;
  --shadow: %s;
  --focus: %s;
  --danger: %s;
  --font-body: %s;
  --primary-50: %s;
  --primary-100: %s;
  --primary-200: %s;
  --primary-300: %s;
  --primary-400: %s;
  --primary-500: %s;
  --primary-600: %s;
  --primary-700: %s;
  --primary-800: %s;
  --primary-900: %s;`, selector, dark["bg"], dark["surface"], dark["ink"], dark["muted"], dark["line"], dark["accent"], dark["accent2"], dark["radius"], dark["shadow"], dark["focus"], dark["danger"], dark["fontBody"],
		scale["50"], scale["100"], scale["200"], scale["300"], scale["400"], scale["500"], scale["600"], scale["700"], scale["800"], scale["900"])
	for _, variable := range themeV2IncrementalVars(theme, extras, true) {
		fmt.Fprintf(&block, "\n  --%s: %s;", variable.key, variable.value)
	}
	block.WriteString("\n}")
	return block.String()
}

// themeTSContentForContract 输出主题元数据；v2 契约下携带 theme/v2 数据的
// 主题追加 variants: ["light", "dark"]，纯 v1 主题行与 v1 writer 逐字节一致。
func themeTSContentForContract(themes []ThemeOption, contract string) string {
	v2 := normalizeThemeContract(contract) == ThemeContractV2
	var lines []string
	for _, theme := range themes {
		variants := ""
		if v2 {
			if _, ok := decodeThemeV2Extras(theme.TokensV2); ok {
				variants = `, variants: ["light", "dark"]`
			}
		}
		lines = append(lines, fmt.Sprintf("  { id: %q, label: %q, mode: %q, type: %q, seedColor: %q, frontendStack: %q, componentLibrary: %q, componentLibraries: [%s]%s },", theme.ID, theme.Label, theme.Mode, theme.Type, theme.SeedColor, theme.FrontendStack, theme.ComponentLibrary, quotedStringArray(theme.ComponentLibraries), variants))
	}
	return "export const generatedThemes = [\n" + strings.Join(lines, "\n") + "\n]\n"
}

// themeV2CSSVar 是一个待输出的增量 CSS 自定义属性。
type themeV2CSSVar struct {
	key   string
	value string
}

// themeV2IncrementalVars 计算增量键（顺序稳定）。fontDisplay 缺省回落
// fontBody；space 缺省 unit=4px；radius/elevation/motion 缺省值冻结于本函数；
// dark 变体的 elevation 缺省换用暗色投影；primary-950 仅显式覆盖时输出。
func themeV2IncrementalVars(theme ThemeOption, extras themeV2Extras, dark bool) []themeV2CSSVar {
	fontDisplay := firstNonEmptyTrimmed(extras.Typography.FontDisplay, extras.Typography.FontBody, themeToken(theme, "fontBody"))
	unit := extras.Space.Unit
	if unit <= 0 {
		unit = 4
	}
	elevation1Default := "0 1px 3px rgb(16 24 40 / 10%)"
	elevation2Default := "0 8px 24px rgb(16 24 40 / 12%)"
	elevation3Default := themeToken(theme, "shadow")
	if dark {
		elevation1Default = "0 1px 3px rgb(0 0 0 / 40%)"
		elevation2Default = "0 8px 24px rgb(0 0 0 / 45%)"
		elevation3Default = darkThemeShadow
	}
	vars := []themeV2CSSVar{{key: "font-display", value: fontDisplay}}
	for step := 1; step <= 12; step++ {
		vars = append(vars, themeV2CSSVar{key: "space-" + strconv.Itoa(step), value: formatCSSLength(unit*float64(step)) + "px"})
	}
	vars = append(vars,
		themeV2CSSVar{key: "radius-sm", value: firstNonEmptyTrimmed(extras.Radius["sm"], "6px")},
		themeV2CSSVar{key: "radius-lg", value: firstNonEmptyTrimmed(extras.Radius["lg"], "12px")},
		themeV2CSSVar{key: "radius-pill", value: firstNonEmptyTrimmed(extras.Radius["pill"], "999px")},
		themeV2CSSVar{key: "elevation-1", value: firstNonEmptyTrimmed(extras.Elevation["1"], elevation1Default)},
		themeV2CSSVar{key: "elevation-2", value: firstNonEmptyTrimmed(extras.Elevation["2"], elevation2Default)},
		themeV2CSSVar{key: "elevation-3", value: firstNonEmptyTrimmed(extras.Elevation["3"], elevation3Default)},
		themeV2CSSVar{key: "motion-fast", value: firstNonEmptyTrimmed(extras.Motion.DurationFast, "120ms")},
		themeV2CSSVar{key: "motion-base", value: firstNonEmptyTrimmed(extras.Motion.DurationBase, "180ms")},
	)
	if extras.Primary950 != "" {
		vars = append(vars, themeV2CSSVar{key: "primary-950", value: extras.Primary950})
	}
	return vars
}

// darkThemeShadow 是派生 dark 变体的固定投影（方案第 1 节算法派生的默认值）。
const darkThemeShadow = "0 18px 50px rgb(0 0 0 / 45%)"

// deriveDarkSemanticTokens 计算 dark 变体的 12 个 v1 键：semantic.dark 有显式
// 非空值时优先，否则按固定 mix 比例从 light 派生——背景/表面/分隔线压暗、
// 墨色/次级色提亮、accent 系提亮 25%-30% 以保住暗底对比度；radius/fontBody
// 继承 light，shadow 换固定暗色投影。非法 hex 输入原样透传（可预期回退）。
func deriveDarkSemanticTokens(theme ThemeOption, extras themeV2Extras) map[string]string {
	light := func(key string) string { return themeToken(theme, key) }
	derived := map[string]string{
		"bg":       mixHexToward(light("bg"), rgbColor{}, 0.90),
		"surface":  mixHexToward(light("surface"), rgbColor{}, 0.84),
		"ink":      mixHexToward(light("ink"), rgbColor{r: 255, g: 255, b: 255}, 0.92),
		"muted":    mixHexToward(light("muted"), rgbColor{r: 255, g: 255, b: 255}, 0.45),
		"line":     mixHexToward(light("line"), rgbColor{}, 0.72),
		"accent":   mixHexToward(light("accent"), rgbColor{r: 255, g: 255, b: 255}, 0.25),
		"accent2":  mixHexToward(light("accent2"), rgbColor{r: 255, g: 255, b: 255}, 0.30),
		"focus":    mixHexToward(themeTokenOr(theme, "focus", light("accent")), rgbColor{r: 255, g: 255, b: 255}, 0.25),
		"danger":   mixHexToward(light("danger"), rgbColor{r: 255, g: 255, b: 255}, 0.20),
		"radius":   light("radius"),
		"shadow":   darkThemeShadow,
		"fontBody": light("fontBody"),
	}
	for _, key := range themeV2SemanticKeys {
		if value := strings.TrimSpace(extras.Dark[key]); value != "" {
			derived[key] = value
		}
	}
	return derived
}

// mixHexToward 把 hex 颜色按比例混向目标色；解析失败时原样返回输入。
func mixHexToward(value string, target rgbColor, ratio float64) string {
	parsed, ok := parseHexColor(value)
	if !ok {
		return value
	}
	return parsed.mix(target, ratio).hex()
}

// formatCSSLength 输出不带多余小数的 CSS 长度数值（4 → "4"，4.5 → "4.5"）。
func formatCSSLength(value float64) string {
	return strconv.FormatFloat(value, 'f', -1, 64)
}

func firstNonEmptyTrimmed(values ...string) string {
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			return trimmed
		}
	}
	return ""
}
