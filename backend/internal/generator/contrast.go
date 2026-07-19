package generator

import "math"

// WCAG 2.x 对比度阈值：低于 3:1 硬拒绝，3:1–4.5:1 放行但告警，4.5:1 及以上无警告。
const (
	contrastMinimumRatio = 3.0
	contrastAARatio      = 4.5
)

// relativeLuminance 计算 sRGB 颜色的 WCAG 2.x 相对亮度（0..1）。
// 通道先做分段线性化，再按 ITU-R BT.709 系数加权。
func relativeLuminance(color rgbColor) float64 {
	channel := func(value int) float64 {
		c := float64(value) / 255
		if c <= 0.04045 {
			return c / 12.92
		}
		return math.Pow((c+0.055)/1.055, 2.4)
	}
	return 0.2126*channel(color.r) + 0.7152*channel(color.g) + 0.0722*channel(color.b)
}

// contrastRatio 返回两个颜色的 WCAG 对比度（1..21），亮者恒为分子。
func contrastRatio(first, second rgbColor) float64 {
	light, dark := relativeLuminance(first), relativeLuminance(second)
	if light < dark {
		light, dark = dark, light
	}
	return (light + 0.05) / (dark + 0.05)
}

// contrastRatioHex 解析两个 hex 颜色并返回对比度；任一颜色非法时返回 false。
func contrastRatioHex(first, second string) (float64, bool) {
	a, ok := parseHexColor(first)
	if !ok {
		return 0, false
	}
	b, ok := parseHexColor(second)
	if !ok {
		return 0, false
	}
	return contrastRatio(a, b), true
}
