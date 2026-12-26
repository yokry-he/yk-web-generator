package studioproject

import (
	"strings"
	"testing"
)

func TestWidgetDataset(t *testing.T) {
	const data = `,"dataset":{"label":"月份","value":"到访人数","pageSize":5,"searchable":true,"sortable":false}`
	const row = `{"label":"一月","value":"12"}`
	build := func(kind, config string, count int) string {
		items := strings.Repeat(row+",", count-1) + row
		return withDesign(`{"id":"a","kind":"widget","text":"统计","children":[],"style":{},"widget":{"kind":"` + kind + `","items":[` + items + `]` + config + `}}`)
	}
	checkDocument(t, build("chart", data, 100), true)
	withFeed := func(feed string) string {
		return build("table", strings.TrimSuffix(data, "}")+`,"feed":"`+feed+`"}`, 2)
	}
	checkDocument(t, withFeed("events-2026"), true)
	for _, feed := range []string{"", "ABC", "2a", "../info", "a/b", "a?x", strings.Repeat("a", 41)} {
		checkDocument(t, withFeed(feed), false)
	}
	checkDocument(t, build("table", data, 1), true)
	checkDocument(t, build("tabs", data, 2), false)
	checkDocument(t, build("table", "", 13), false)
	checkDocument(t, build("table", data, 101), false)
	for _, bad := range []string{
		strings.Replace(data, ":5", ":0", 1),
		strings.Replace(data, ":5", ":13", 1),
		strings.Replace(data, "月份", "到访人数", 1),
		strings.Replace(data, `,"sortable":false`, "", 1),
		strings.Replace(data, "true", "null", 1),
	} {
		checkDocument(t, build("chart", bad, 4), false)
	}
}
