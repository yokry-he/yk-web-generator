package generator

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// rgbColor 是一个 8bit RGB 颜色，用于主题色阶的确定性混合推导。
type rgbColor struct {
	r int
	g int
	b int
}

// parseHexColor 解析 #rgb 与 #rrggbb（大小写不敏感，允许省略 #）。
func parseHexColor(value string) (rgbColor, bool) {
	value = strings.TrimSpace(value)
	value = strings.TrimPrefix(value, "#")
	if len(value) == 3 {
		value = string([]byte{
			value[0], value[0],
			value[1], value[1],
			value[2], value[2],
		})
	}
	if len(value) != 6 {
		return rgbColor{}, false
	}
	parsed, err := strconv.ParseUint(value, 16, 32)
	if err != nil {
		return rgbColor{}, false
	}
	return rgbColor{
		r: int(parsed >> 16 & 0xff),
		g: int(parsed >> 8 & 0xff),
		b: int(parsed & 0xff),
	}, true
}

func mixChannel(channel, target int, ratio float64) int {
	mixed := math.Round(float64(channel)*(1-ratio) + float64(target)*ratio)
	if mixed < 0 {
		return 0
	}
	if mixed > 255 {
		return 255
	}
	return int(mixed)
}

func (color rgbColor) mix(target rgbColor, ratio float64) rgbColor {
	return rgbColor{
		r: mixChannel(color.r, target.r, ratio),
		g: mixChannel(color.g, target.g, ratio),
		b: mixChannel(color.b, target.b, ratio),
	}
}

func (color rgbColor) hex() string {
	return fmt.Sprintf("#%02x%02x%02x", color.r, color.g, color.b)
}

// primaryScaleSteps 定义 accent → 50..900 色阶的混合比例：
// 500 是 accent 本身，50-400 逐级混白，600-900 逐级混黑。
var primaryScaleSteps = []struct {
	step  string
	white float64
	black float64
}{
	{step: "50", white: 0.93},
	{step: "100", white: 0.85},
	{step: "200", white: 0.70},
	{step: "300", white: 0.50},
	{step: "400", white: 0.25},
	{step: "500"},
	{step: "600", black: 0.15},
	{step: "700", black: 0.30},
	{step: "800", black: 0.45},
	{step: "900", black: 0.60},
}

// derivePrimaryScale 从 accent 推导完整 primary50..900 色阶。
// accent 不是合法 hex 时所有档位退回 accent 原文，保证行为可预期。
func derivePrimaryScale(accent string) map[string]string {
	scale := make(map[string]string, len(primaryScaleSteps))
	base, ok := parseHexColor(accent)
	if !ok {
		for _, step := range primaryScaleSteps {
			scale[step.step] = accent
		}
		return scale
	}
	for _, step := range primaryScaleSteps {
		switch {
		case step.white > 0:
			scale[step.step] = base.mix(rgbColor{r: 255, g: 255, b: 255}, step.white).hex()
		case step.black > 0:
			scale[step.step] = base.mix(rgbColor{}, step.black).hex()
		default:
			scale[step.step] = base.hex()
		}
	}
	return scale
}
