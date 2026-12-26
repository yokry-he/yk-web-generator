package studioproject

import (
	"encoding/json"
	"maps"
	"strings"
	"testing"
)

func TestPresentation(t *testing.T) {
	doc := strings.Replace(withDesign(testNode), `"schemaVersion":1`, `"schemaVersion":2`, 1)
	checkDocument(t, doc, true)
	withPresentation := func(raw string) string {
		return strings.Replace(doc, `"design":{`, `"design":{"presentation":`+raw+`,`, 1)
	}
	settings := map[string]any{
		"layout": "original", "motion": "inherit", "speed": 100,
		"easing": "standard", "locale": "zh-CN", "languageSwitch": false,
	}
	encode := func(t *testing.T, settings map[string]any) string {
		t.Helper()
		raw, err := json.Marshal(settings)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	base := encode(t, settings)
	checkDocument(t, withPresentation(base), true)
	for _, field := range []string{
		`"brandText":"晴空","footerText":"联系团队"`,
		`"groups":[{"id":"p1","label":"产品"}]`,
		`"translations":[{"id":"t","source":"标题","locale":"en","text":"Title"}]`,
	} {
		checkDocument(t, withPresentation("{"+field+","+base[1:]), true)
	}
	for _, field := range []string{
		`"brandText":""`, `"groups":[]`, `"footerText":false`,
		`"groups":[{"id":"a","label":"组"},{"id":"a","label":"组二"}]`,
		`"translations":[{"id":"t","source":"标题","locale":"en","text":"{{brand}}"}]`,
		`"translations":[{"id":"t","source":"标题","locale":"zh-CN","text":"其他"}]`,
	} {
		checkDocument(t, withPresentation("{"+field+","+base[1:]), false)
	}
	for _, raw := range []string{
		`null`, `[]`, `{}`, `false`, `"original"`,
		`{"extra":1,` + base[1:], `{"name":"主题",` + base[1:], `{"speed":100,` + base[1:],
		strings.Replace(base, "languageSwitch", "LanguageSwitch", 1),
	} {
		checkDocument(t, withPresentation(raw), false)
	}
	for _, tc := range []struct {
		key   string
		valid []any
		bad   []any
	}{
		{"layout", []any{"classic", "top", "mixed", "double", "floating", "focus"}, []any{"default", "Original"}},
		{"motion", []any{"off", "calm", "flow", "lively"}, []any{"auto", true}},
		{"speed", []any{50, 200}, []any{49, 201, 100.5, "100"}},
		{"easing", []any{"out", "spring"}, []any{"ease-out", ""}},
		{"locale", []any{"zh-TW", "en"}, []any{"zh-cn", "en-US"}},
		{"languageSwitch", []any{true}, []any{0, "false"}},
	} {
		t.Run(tc.key, func(t *testing.T) {
			fields := maps.Clone(settings)
			delete(fields, tc.key)
			checkDocument(t, withPresentation(encode(t, fields)), false)
			for _, value := range append(tc.bad, nil) {
				fields[tc.key] = value
				checkDocument(t, withPresentation(encode(t, fields)), false)
			}
			for _, value := range tc.valid {
				fields[tc.key] = value
				checkDocument(t, withPresentation(encode(t, fields)), true)
			}
		})
	}
}
