package studioproject

import (
	"fmt"
	"slices"
	"strings"
	"testing"
)

func systemFields(node, fields string) string {
	return `{` + fields + `,` + node[1:]
}

func systemTokens(nodes, tokens string) string {
	return strings.Replace(withDesign(nodes), `"schemaVersion"`, `"styleTokens":`+tokens+`,"schemaVersion"`, 1)
}

func TestStudioStyleTokens(t *testing.T) {
	const color = `{"id":"c","name":"主色","kind":"color","value":"#aBcDeF"}`
	const tokens = `[` + color + `,{"id":"s","name":"间距","kind":"spacing","value":0.5},` +
		`{"id":"r","name":"圆角","kind":"radius","value":200},{"id":"f","name":"字号","kind":"fontSize","value":10}]`
	const ref = `{"field":"color","tokenId":"c"}`
	const refs = `"tokenRefs":[` + ref + `,{"field":"background","tokenId":"c"},{"field":"borderColor","tokenId":"c"},` +
		`{"field":"padding","tokenId":"s"},{"field":"gap","tokenId":"s"},{"field":"radius","tokenId":"r"},{"field":"fontSize","tokenId":"f"}]`
	doc := systemTokens(systemFields(flowInstance, refs)+","+systemFields(flowSource(""), refs), tokens)
	checkDocument(t, doc, true)
	checkDocument(t, strings.Replace(doc, `"schemaVersion":1`, `"schemaVersion":2`, 1), true)
	checkDocument(t, systemTokens(systemFields(flowBox, `"tokenRefs":[]`), "[]"), true)
	checkDocument(t, withDesign(systemFields(flowBox, refs)), false)
	for _, invalid := range []string{
		`null`, `{}`, `[null]`, `[{}]`, `[{"field":"color"}]`, `[{"tokenId":"c"}]`,
		`[{"field":"color","tokenId":"s"}]`, `[{"field":"color","tokenId":"missing"}]`,
		`[{"field":"hoverColor","tokenId":"c"}]`, `[{"field":"spacing","tokenId":"s"}]`,
		`[{"field":"color","tokenID":"c"}]`, `[{"field":"color","tokenId":"c","name":"色"}]`,
		`[` + ref + `,` + ref + `]`, `[],"tokenRefs":[]`,
	} {
		checkDocument(t, systemTokens(systemFields(flowBox, `"tokenRefs":`+invalid), tokens), false)
	}
	for _, invalid := range []string{
		`null`, `{}`, `[null]`, `[{}]`, `[],"StyleTokens":[]`, `[],"\u0073tyleTokens":[]`,
		`[{"id":"c","name":"色","kind":"spacing"}]`,
		`[` + color + `,` + strings.Replace(color, "主色", "副色", 1) + `]`,
		`[` + color + `,{"id":"d","name":" 主色\ufeff","kind":"color","value":"#000000"}]`,
	} {
		checkDocument(t, systemTokens("", invalid), false)
	}
	for _, tc := range []struct {
		kind string
		good []string
		bad  []string
	}{
		{"color", []string{`"#000000"`}, []string{`"#abc"`, `"#aaaaaG"`, `"abcdef"`, `"#ffffffff"`, "0"}},
		{"spacing", []string{"0", "200"}, []string{"-0.1", "200.1", `"1"`}},
		{"radius", []string{"0", "1.5"}, []string{"-1", "201", "false"}},
		{"fontSize", []string{"10", "128", "10.2"}, []string{"9.99", "128.01", `"10"`}},
		{"padding", nil, []string{"0"}},
	} {
		for _, value := range slices.Concat(tc.good, tc.bad, []string{"null", "{}", "[]"}) {
			item := fmt.Sprintf(`[{"id":"x","name":"值","kind":"%s","value":%s}]`, tc.kind, value)
			checkDocument(t, systemTokens("", item), slices.Contains(tc.good, value))
		}
	}
	var items []string
	for i := range 65 {
		items = append(items, fmt.Sprintf(`{"id":"t%d","name":"值%d","kind":"radius","value":0}`, i, i))
	}
	for _, n := range []int{64, 65} {
		checkDocument(t, systemTokens("", "["+strings.Join(items[:n], ",")+"]"), n == 64)
	}
}

func TestStudioDefinitionKeys(t *testing.T) {
	id, name := strings.Repeat("A0_-", 16), strings.Repeat("𠮷", 32)
	fields := fmt.Sprintf(`"id":"%s","name":"%s"`, id, name)
	for _, doc := range []string{
		systemTokens("", `[{`+fields+`,"kind":"radius","value":0}]`),
		withDesign(systemFields(flowSource(testNode), `"componentProps":[{`+fields+`,"kind":"text","targetId":"n"}]`)),
	} {
		checkDocument(t, doc, true)
		for _, bad := range []string{"", id + "0", "字", "a.b", "a ", "!"} {
			checkDocument(t, strings.Replace(doc, id, bad, 1), false)
		}
		for _, bad := range []string{"", name + " ", `　\ufeff`} {
			checkDocument(t, strings.Replace(doc, name, bad, 1), false)
		}
		for _, bad := range []string{`"id":"a"`, `"name":"值"`, `"id":"a","Name":"值"`, `"id":"a","name":"值","text":""`, fields + `,"\u0069d":"b"`} {
			checkDocument(t, strings.Replace(doc, fields, bad, 1), false)
		}
	}
}

func TestStudioComponentProps(t *testing.T) {
	const text = `{"id":"title","name":"标题","kind":"text","targetId":"n"}`
	const visible = `{"id":"show","name":"显示","kind":"visible","targetId":"panel"}`
	const title = `{"id":"title","value":"新标题"}`
	const hide = `{"id":"show","value":false}`
	panel := strings.Replace(flowBox, `"box"`, `"panel"`, 1)
	base := flowSource(strings.Replace(panel, "[]", "["+testNode+","+testImage+"]", 1))
	src := func(props string) string { return systemFields(base, `"componentProps":`+props) }
	instance := func(values string) string { return systemFields(flowInstance, `"propValues":`+values) }
	source := src("[" + text + "," + visible + "]")
	copy := instance("[" + title + "," + hide + "]")
	checkDocument(t, twoPages(copy, source), true)
	checkDocument(t, twoPages(instance("[]"), src("[]")), true)
	checkDocument(t, twoPages(copy, base), false)
	checkDocument(t, twoPages(systemFields(copy, `"customText":"旧","textOverrides":[{"id":"photo","text":"图"}]`), source), true)
	legacy := flowWithOverrides(`[{"id":"n","text":"旧"}]`)
	checkDocument(t, twoPages(legacy, source), true)
	checkDocument(t, twoPages(systemFields(legacy, `"propValues":[`+title+`]`), source), false)
	checkDocument(t, twoPages(systemFields(legacy, `"propValues":[`+hide+`]`), source), true)
	for _, bad := range []string{
		`null`, `{}`, `[null]`, `[{}]`, `[{"id":"t","name":"题","targetId":"n"}]`,
		`[{"id":"t","name":"题","kind":"text"}]`, `[{"id":"t","name":"题","kind":"text","targetID":"n"}]`,
		`[` + text + "," + strings.Replace(visible, "show", "title", 1) + "]",
		`[` + text + "," + strings.Replace(visible, "显示", " 标题　", 1) + "]",
		`[` + text + `,{"id":"other","name":"文字","kind":"text","targetId":"n"}]`,
	} {
		checkDocument(t, withDesign(src(bad)), false)
	}
	for _, pair := range [][2]string{
		{"visible", "box"}, {"visible", "n"}, {"text", "panel"}, {"text", "box"},
		{"text", "other"}, {"text", "outside"}, {"hidden", "panel"}, {"", ""},
	} {
		props := fmt.Sprintf(`[{"id":"x","name":"值","kind":"%s","targetId":"%s"}]`, pair[0], pair[1])
		checkDocument(t, withDesign(src(props)+","+strings.Replace(testNode, `"n"`, `"outside"`, 1)), false)
	}
	for _, bad := range []string{
		`null`, `{}`, `[null]`, `[{}]`, `[{"id":"show"}]`, `[{"value":false}]`, `[{"id":"missing","value":"值"}]`,
		`[{"id":"show","value":"false"}]`, `[{"id":"show","value":0}]`, `[{"id":"show","value":null}]`,
		`[{"id":"title","value":""}]`, `[{"id":"title","value":"　\ufeff "}]`, `[{"id":"title","value":true}]`,
		`[{"id":"title","value":"值","kind":"text"}]`, `[{"id":"show","value":true,"\u0076alue":false}]`,
		`[` + title + "," + title + "]", `[` + hide + `,{"id":"show","value":true}]`,
	} {
		checkDocument(t, twoPages(instance(bad), source), false)
	}
	for _, node := range []string{
		systemFields(flowBox, `"componentProps":[]`), systemFields(base, `"propValues":[]`),
		systemFields(flowBox, `"propValues":[]`), systemFields(flowBox, `"styleTokens":[]`),
	} {
		checkDocument(t, withDesign(node), false)
	}
	checkDocument(t, twoPages(systemFields(flowInstance, `"componentProps":[]`), source), false)
}

func TestStudioRootTextProps(t *testing.T) {
	full := strings.Repeat("𠮷", 500)
	instance := systemFields(flowInstance, `"propValues":[{"id":"t","value":"`+full+`"}]`)
	for id, node := range map[string]string{
		"h": `{"id":"h","kind":"heading","text":"","style":{},"children":[]}`,
		"p": `{"id":"p","kind":"text","text":"","style":{},"children":[]}`,
		"n": testNode, "photo": testImage, "form": testForm, "w": widgetNode,
	} {
		src := strings.Replace(node, `"id":"`+id+`"`, `"id":"box"`, 1)
		src = systemFields(src, `"reusable":true,"componentProps":[{"id":"t","name":"文案","kind":"text","targetId":"box"}]`)
		checkDocument(t, twoPages(instance, src), true)
		checkDocument(t, twoPages(strings.Replace(instance, full, full+"字", 1), src), false)
		checkDocument(t, twoPages(systemFields(instance, `"customText":""`), src), true)
		checkDocument(t, twoPages(systemFields(instance, `"customText":" "`), src), false)
	}
}

func TestStudioPropLimits(t *testing.T) {
	var children, props, values []string
	for i := range 17 {
		children = append(children, strings.Replace(testImage, "photo", fmt.Sprintf("img%d", i), 1))
		props = append(props, fmt.Sprintf(`{"id":"p%d","name":"属性%d","kind":"text","targetId":"img%d"}`, i, i, i))
		values = append(values, fmt.Sprintf(`{"id":"p%d","value":"图"}`, i))
	}
	for _, n := range []int{16, 17} {
		source := systemFields(flowSource(strings.Join(children, ",")), `"componentProps":[`+strings.Join(props[:n], ",")+"]")
		copy := systemFields(flowInstance, `"propValues":[`+strings.Join(values[:n], ",")+"]")
		checkDocument(t, withDesign(source), n == 16)
		checkDocument(t, twoPages(copy, source), n == 16)
	}
}

func systemSource(id, children string) string {
	src := strings.Replace(flowSource(children), `"id":"box"`, `"id":"`+id+`"`, 1)
	return systemFields(src, `"allowNested":true`)
}

func systemInstance(id, source string) string {
	return strings.NewReplacer(`"copy"`, `"`+id+`"`, `"box"`, `"`+source+`"`).Replace(flowInstance)
}

func TestStudioNestedPermissions(t *testing.T) {
	leaf := flowSource(testImage)
	inner := systemSource("inner", flowInstance)
	ordinary := strings.Replace(flowBox, `"box"`, `"parent"`, 1)
	outer := systemSource("outer", strings.Replace(ordinary, "[]", "["+inner+"]", 1))
	checkDocument(t, twoPages(outer, leaf), true)
	checkDocument(t, withDesign(systemFields(leaf, `"allowNested":false`)), true)
	for _, bad := range []string{`false`, `null`, `"true"`, `1`, `true,"allowNested":true`} {
		for _, node := range []string{
			strings.Replace(outer, `"allowNested":true`, `"allowNested":`+bad, 1),
			systemSource("outer", strings.Replace(inner, `"allowNested":true`, `"allowNested":`+bad, 1)),
		} {
			checkDocument(t, twoPages(node, leaf), false)
		}
	}
	checkDocument(t, twoPages(strings.Replace(outer, `"allowNested":true,`, "", 1), leaf), false)
	checkDocument(t, twoPages(systemSource("outer", strings.Replace(inner, `"allowNested":true,`, "", 1)), leaf), false)
	checkDocument(t, withDesign(systemFields(flowBox, `"allowNested":false`)), false)
	checkDocument(t, withDesign(systemFields(testImage, `"reusable":true,"allowNested":true`)), false)
	checkDocument(t, twoPages(systemFields(flowInstance, `"allowNested":false`), leaf), false)
	// 即便内部实例能访问图片，外层属性也不能越过实例占位。
	for _, id := range []string{"photo", "copy"} {
		props := `"componentProps":[{"id":"t","name":"标题","kind":"text","targetId":"` + id + `"}]`
		checkDocument(t, twoPages(systemFields(outer, props), leaf), false)
	}
	// 内部源自身的交互也必须自足，即使目标和它在同一页面。
	button := flowButton(`"toggleTarget":"outer"`)
	checkDocument(t, withDesign(outer+","+flowSource(button)), false)
	checkDocument(t, withDesign(outer+","+flowSource(flowButton(`"toggleTarget":"box"`))), true)
}

func TestStudioExpansionPaths(t *testing.T) {
	checkDocument(t, withDesign(systemSource("box", flowInstance)), false)
	a := systemSource("a", systemInstance("ab", "b"))
	b := systemSource("b", systemInstance("ba", "a"))
	checkDocument(t, twoPages(a, b), false)
	checkDocument(t, twoPages(a, systemSource("b", systemInstance("missing", "c"))), false)
	first := systemInstance("start", "s0")
	for _, depth := range []int{5, 6} {
		var sources []string
		for i := range depth {
			children := ""
			if i+1 < depth {
				children = systemInstance(fmt.Sprintf("i%d", i), fmt.Sprintf("s%d", i+1))
			}
			sources = append(sources, systemSource(fmt.Sprintf("s%d", i), children))
		}
		checkDocument(t, twoPages(first, strings.Join(sources, ",")), depth == 5)
	}
}

func TestStudioNestedExpansionBudget(t *testing.T) {
	copies := func(prefix, source string, n int) string {
		items := make([]string, n)
		for i := range items {
			items[i] = systemInstance(fmt.Sprintf("%s%d", prefix, i), source)
		}
		return strings.Join(items, ",")
	}
	// 外层每次展开为根、10 个占位和 10 个内层根。10 个真实内层实例另计。
	// 142 × 21 + 10 + 8 = 3000。相邻分支允许重复引用同一个源。
	sources := flowSource("") + "," + systemSource("outer", copies("inner", "box", 10))
	for _, n := range []int{8, 9} {
		first := copies("top", "outer", 142) + "," + copies("extra", "box", n)
		checkDocument(t, twoPages(first, sources), n == 8)
	}
	// 大量重复分支应在耗尽预算时停止，不能构造整棵展开树。
	wide := []string{flowSource("")}
	id := "box"
	for i := range 4 {
		next := fmt.Sprintf("source%d", i)
		wide = append(wide, systemSource(next, copies(next+"-", id, 200)))
		id = next
	}
	checkDocument(t, twoPages(systemInstance("top", id), strings.Join(wide, ",")), false)
}
