package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

func TestStudioGradientLayers(t *testing.T) {
	const stop = `{"color":"#012aBc","position":52.5}`
	for _, device := range []string{"style", "tablet", "mobile"} {
		t.Run(device, func(t *testing.T) {
			doc := func(fields string) string {
				props := fmt.Sprintf(`"%s":{%s}`, device, fields)
				if device != "style" {
					props += `,"style":{"gradientEnd":"#abcdef"}`
				}
				return withDesign(`{"id":"n","kind":"text","text":"标题","children":[],` + props + `}`)
			}
			checkDocument(t, doc(`"gradientStops":[],"gradientStart":"","gradientOpacity":0`), true)
			checkDocument(t, doc(`"gradientType":"radial","gradientStart":"#FF00aa","gradientOpacity":100,"backgroundBlendMode":"multiply","gradientStops":[`+strings.Repeat(stop+",", 5)+stop+`]`), true)
			for _, fields := range []string{
				`"gradientOpacity":-1`, `"gradientOpacity":100.1`, `"gradientOpacity":"10"`,
				`"gradientStart":"url(x)"`, `"backgroundBlendMode":"inherit"`, `"gradientStops":null`,
				`"gradientStops":{}`, `"gradientStops":[null]`, `"gradientStops":[{}]`,
				`"gradientStops":[` + strings.Repeat(stop+",", 6) + stop + `]`,
				`"gradientStops":[` + stop + `,{"position":10,"color":"#112233"}]`,
				`"gradientStops":[{"position":-1,"color":"#112233"}]`,
				`"gradientStops":[{"position":101,"color":"#112233"}]`,
				`"gradientStops":[{"position":5,"color":"url(x)"}]`,
				`"gradientStops":[{"position":5,"color":"#112233","id":"x"}]`,
				`"gradientStops":[{"position":5,"position":6,"color":"#112233"}]`,
			} {
				checkDocument(t, doc(fields), false)
			}
		})
	}
}
