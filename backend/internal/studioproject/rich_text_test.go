package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

func TestStudioRichText(t *testing.T) {
	document := func(kind, text, runs string) string {
		return withDesign(fmt.Sprintf(`{"id":"layer","kind":"%s","text":"%s","textRuns":%s,"style":{"fontFamily":"kai"},"children":[]}`, kind, text, runs))
	}
	const text = "𠮷{{x}}你{{y}}"
	const first = `{"start":0,"end":2,"style":{"fontFamily":"fangsong","fontSize":12.5,"color":"#abcdef"}}`
	const second = `{"start":2,"end":7,"style":{"background":"#000000","weight":700,"fontStyle":"italic","textDecoration":"underline"}}`
	const last = `{"start":8,"end":13,"style":{"fontFamily":"kai"}}`
	for _, kind := range []string{"heading", "text", "button"} {
		checkDocument(t, document(kind, text, "["+first+","+second+","+last+"]"), true)
	}
	checkDocument(t, document("text", "𠮷{{\uFEFFx\u3000}}", "["+strings.Replace(second, ":7", ":9", 1)+"]"), true)
	checkDocument(t, document("image", text, "["+first+"]"), false)
	for _, runs := range []string{
		"null", "[]", "[" + second + "," + first + "]", "[" + second + "," + second + "]",
		`[{"start":1,"end":2,"style":{"color":"#123456"}}]`,
		`[{"start":2,"end":5,"style":{"color":"#123456"}}]`,
		`[{"start":9,"end":13,"style":{"weight":400}}]`,
		`[{"start":0,"end":14,"style":{"weight":400}}]`,
		`[{"start":0,"end":0,"style":{"weight":400}}]`,
		`[{"start":0.5,"end":2,"style":{"fontSize":18}}]`,
		`[{"start":0,"end":2,"style":{}}]`,
		`[{"end":2,"style":{"fontFamily":"serif"}}]`,
		`[{"start":0,"end":2,"style":{"fontFamily":"url(x)"}}]`,
		`[{"start":0,"end":2,"style":{"color":"red"}}]`,
		`[{"start":0,"end":2,"style":{"width":22}}]`,
		`[{"start":0,"end":2,"style":{"fontSize":180}}]`,
		`[{"start":0,"end":2,"style":{"color":"#123456"},"href":"#x"}]`,
	} {
		checkDocument(t, document("text", text, runs), false)
	}
	var runs []string
	for i := 0; i <= maxTextRuns; i++ {
		runs = append(runs, fmt.Sprintf(`{"start":%d,"end":%d,"style":{"weight":600}}`, i, i+1))
	}
	long := strings.Repeat("字", len(runs))
	checkDocument(t, document("text", long, "["+strings.Join(runs[:maxTextRuns], ",")+"]"), true)
	checkDocument(t, document("text", long, "["+strings.Join(runs, ",")+"]"), false)
}
