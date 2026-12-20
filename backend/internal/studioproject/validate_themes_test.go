package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

func TestStudioStyleThemes(t *testing.T) {
	const tokens = `[{"id":"c","kind":"color","name":"前景","value":"#123456"},{"id":"f","kind":"fontFamily","name":"字体","value":"sans"}]`
	const theme = `{"name":"夜色","values":[{"tokenId":"c","value":"#ffffff"},{"tokenId":"f","value":"mono"}]}`
	doc := func(themes string) string {
		return systemTokens("", tokens+`,"styleThemes":`+themes)
	}
	checkDocument(t, doc("["+theme+"]"), true)
	checkDocument(t, doc("[]"), true)
	for _, bad := range []string{
		`null`, `{}`, `[],"styleThemes":[]`, `[{}]`, `[{"name":"缺少","values":[]}]`,
		"[" + theme + "," + strings.Replace(theme, "夜色", " 夜色 ", 1) + "]",
	} {
		checkDocument(t, doc(bad), false)
	}
	for _, bad := range []string{
		strings.Replace(theme, "夜色", strings.Repeat("名", 33), 1),
		strings.Replace(theme, `"f"`, `"c"`, 1),
		strings.Replace(theme, `"f"`, `"unknown"`, 1),
		strings.Replace(theme, `"mono"`, `"url(x)"`, 1),
		strings.Replace(theme, `"#ffffff"`, `"sans"`, 1),
		strings.Replace(theme, `"mono"`, `null`, 1),
		strings.Replace(theme, `"mono"`, `"mono","value":"sans"`, 1),
		strings.Replace(theme, `"mono"`, `"mono","style":{}`, 1),
	} {
		checkDocument(t, doc("["+bad+"]"), false)
	}
	var themes []string
	for i := range 9 {
		themes = append(themes, strings.Replace(theme, "夜色", fmt.Sprint(i), 1))
		checkDocument(t, doc("["+strings.Join(themes, ",")+"]"), i < 8)
	}
}

func TestStudioThemeBindings(t *testing.T) {
	for _, tc := range []struct{ kind, field, good, bad string }{
		{"fontFamily", "fontFamily", `"serif"`, `"custom"`},
		{"weight", "weight", "600", "601"},
		{"lineHeight", "lineHeight", "1.25", "3.1"},
		{"margin", "marginLeft", "320", "0.5"},
		{"radius", "radiusTopRight", "20", "201"},
	} {
		node := systemFields(flowBox, fmt.Sprintf(`"tokenRefs":[{"field":"%s","tokenId":"x"}]`, tc.field))
		doc := func(value string) string {
			return systemTokens(node, fmt.Sprintf(`[{"id":"x","kind":"%s","name":"值","value":%s}]`, tc.kind, value))
		}
		checkDocument(t, doc(tc.good), true)
		checkDocument(t, doc(tc.bad), false)
		checkDocument(t, strings.Replace(doc(tc.good), `"field":"`+tc.field+`"`, `"field":"background"`, 1), false)
	}
}
