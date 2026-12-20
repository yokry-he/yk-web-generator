package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

const studioShadow = `{"x":-200,"y":200,"blur":120,"spread":-100,"color":"#aB1234","opacity":0,"inset":true}`

func TestStudioAdvancedAppearance(t *testing.T) {
	for _, device := range []string{"style", "tablet", "mobile"} {
		t.Run(device, func(t *testing.T) {
			withStyle := func(style string) string {
				props := fmt.Sprintf(`"%s":{%s}`, device, style)
				if device != "style" {
					props += `,"style":{"radius":10,"shadow":"sm"}`
				}
				return withDesign(`{"id":"n","kind":"text","text":"标题","children":[],` + props + `}`)
			}
			for _, style := range []string{
				`"radiusTopLeft":0,"radiusTopRight":200,"radiusBottomLeft":1.5,"radiusBottomRight":20`,
				`"gradientType":"radial","gradientMiddle":"#aaBbCC","gradientStop":0,"gradientX":50,"gradientY":100`,
				`"gradientType":"linear","gradientMiddle":"","gradientStop":100`,
				`"mask":"linear","maskAngle":360,"maskStart":0,"blendMode":"multiply"`,
				`"mask":"radial","maskStart":100,"blendMode":"soft-light"`, `"mask":"none","blendMode":"normal"`,
				`"filterBlur":32,"brightness":200,"contrast":0,"saturation":300,"grayscale":100`,
				`"letterSpacing":-5,"wordSpacing":64,"fontStyle":"italic","textDecoration":"line-through","textTransform":"capitalize"`,
				`"letterSpacing":32,"wordSpacing":0,"fontStyle":"normal","textDecoration":"none","textTransform":"none"`,
				`"shadows":[]`, `"shadows":[` + strings.Repeat(studioShadow+",", 3) + studioShadow + `]`,
			} {
				checkDocument(t, withStyle(style), true)
			}
			for _, style := range []string{
				`"radiusTopLeft":-1`, `"radiusTopRight":201`, `"radiusBottomLeft":null`, `"radiusBottomRight":"1px"`,
				`"gradientType":"url(x)"`, `"gradientMiddle":"#fff"`, `"gradientMiddle":"#ffffff, url(x)"`,
				`"gradientStop":-1`, `"gradientX":100.1`, `"gradientY":false`, `"mask":"url(x)"`, `"maskAngle":361`,
				`"maskStart":-1`, `"blendMode":"inherit"`, `"filter":"blur(1px)"`, `"filterBlur":32.1`,
				`"brightness":201`, `"contrast":201`, `"saturation":301`, `"grayscale":101`, `"letterSpacing":-5.1`,
				`"wordSpacing":65`, `"fontStyle":"oblique"`, `"textDecoration":"var(--x)"`, `"textTransform":"inherit"`,
				`"shadows":{}`, `"shadows":[{}]`, `"shadows":[null]`, `"shadows":["none"]`,
				`"shadows":[` + strings.Repeat(studioShadow+",", 4) + studioShadow + `]`,
			} {
				checkDocument(t, withStyle(style), false)
			}
			for _, change := range [][2]string{
				{`"x":-200`, `"x":-201`}, {`"y":200`, `"y":201`}, {`"blur":120`, `"blur":-1`},
				{`"spread":-100`, `"spread":100.1`}, {`"opacity":0`, `"opacity":101`},
				{"#aB1234", "url(x)"}, {"true", "0"}, {`,"inset":true`, ""}, {`"inset"`, `"Inset"`},
				{`"x":`, `"x":0,"x":`}, {`"x":`, `"style":{},"x":`},
			} {
				checkDocument(t, withStyle(`"shadows":[`+strings.Replace(studioShadow, change[0], change[1], 1)+`]`), false)
			}
		})
	}
}

func TestStudioShadowsAtMaximumDepth(t *testing.T) {
	tree := `{"id":"n","kind":"text","text":"","children":[],"style":{"shadows":[` + studioShadow + `]}}`
	for i := 1; i < maxDesignDepth; i++ {
		tree = fmt.Sprintf(`{"id":"s%d","kind":"section","text":"","style":{},"children":[%s]}`, i, tree)
	}
	checkDocument(t, withDesign(tree), true)
}
