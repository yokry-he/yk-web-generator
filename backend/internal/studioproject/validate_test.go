package studioproject

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

const testProject = `{"name":"官网","kind":"品牌官网","cover":"custom","goal":"","pages":["首页"],"roles":[],"rules":"","data":[],"favorite":false,"archived":false,"version":""}`
const testNode = `{"id":"n","kind":"button","text":"","href":"#top","style":{"padding":0,"background":"#112233"},"mobile":{"fontSize":128},"children":[]}`
const testImage = `{"id":"photo","kind":"image","text":"","asset":"hero-1","style":{"width":100},"mobile":{"width":1},"children":[]}`

func withDesign(nodes string) string {
	return testProject[:len(testProject)-1] + `,"design":{"schemaVersion":1,"pages":[{"id":"page-1","name":"首页","nodes":[` + nodes + `]}]}}`
}

func twoPages(first, second string) string {
	doc := strings.Replace(withDesign(first), `["首页"]`, `["首页","其他"]`, 1)
	return strings.TrimSuffix(doc, `]}}`) + `,{"id":"other","name":"其他","nodes":[` + second + `]}]}}`
}

func checkDocument(t *testing.T, doc string, valid bool) {
	t.Helper()
	// 反例也应能通过语法解析，避免因样例拼接错误而误判约束有效。
	if !json.Valid([]byte(doc)) {
		t.Fatalf("样例不是合法 JSON：%.320s", doc)
	}
	if err := ValidateDocument(json.RawMessage(doc)); (err == nil) != valid {
		t.Fatalf("预期有效=%v，实际错误=%v，文档=%.320s", valid, err, doc)
	}
}

func TestValidateStudioProject(t *testing.T) {
	checkDocument(t, testProject, true)
	checkDocument(t, withDesign(""), true)
	checkDocument(t, withDesign(testNode), true)
	var project map[string]any
	if err := json.Unmarshal([]byte(testProject), &project); err != nil {
		t.Fatal(err)
	}
	for key, value := range project {
		delete(project, key)
		raw, err := json.Marshal(project)
		if err != nil {
			t.Fatal(err)
		}
		checkDocument(t, string(raw), false)
		project[key] = value
	}
	for _, key := range []string{"id", "updated", "lastOpen", "owner", "name"} {
		checkDocument(t, `{"`+key+`":"x",`+testProject[1:], false)
	}
	for _, n := range []int{100, 101} {
		checkDocument(t, strings.Replace(testProject, "官网", strings.Repeat("名", n), 1), n == 100)
	}
	for _, n := range []int{0, 40, 41} {
		names := make([]string, n)
		for i := range names {
			names[i] = fmt.Sprintf("页面%d", i)
		}
		raw, err := json.Marshal(names)
		if err != nil {
			t.Fatal(err)
		}
		checkDocument(t, strings.Replace(testProject, `["首页"]`, string(raw), 1), n == 40)
	}
	for _, pair := range [][2]string{
		{`"name"`, `"Name"`},
		{`"官网"`, `"  "`}, {`"custom"`, `"unknown"`}, {`["首页"]`, `["首页"," 首页 "]`},
		{`["首页"]`, `[" "]`}, {`"roles":[]`, `"roles":[null]`}, {`"data":[]`, `"data":[42]`},
		{`"favorite":false`, `"favorite":null`}, {`"archived":false`, `"archived":"false"`},
		{`"version":""`, `"version":0`}, {`"version":""`, `"version":"","design":null`},
	} {
		checkDocument(t, strings.Replace(testProject, pair[0], pair[1], 1), false)
	}
}

func TestStudioDesignVersions(t *testing.T) {
	for _, version := range []string{"1", "1.0", "2", "2.0"} {
		versioned := func(nodes string) string {
			return strings.Replace(withDesign(nodes), `"schemaVersion":1`, `"schemaVersion":`+version, 1)
		}
		checkDocument(t, versioned(testNode), true)
		checkDocument(t, versioned(testForm), true)
		checkDocument(t, versioned(strings.Replace(testForm, `,"required":false`, "", 1)), false)
	}
	for _, version := range []string{"0", "1.5", "3", `"2"`, "null", "true", `1,"schemaVersion":2`} {
		checkDocument(t, strings.Replace(withDesign(""), `"schemaVersion":1`, `"schemaVersion":`+version, 1), false)
	}
	checkDocument(t, strings.Replace(withDesign(""), `"schemaVersion":1,`, "", 1), false)
}

func TestValidateStudioDesign(t *testing.T) {
	checkDocument(t, twoPages(strings.Replace(testNode, "#top", "#other", 1), testImage), true)
	checkDocument(t, withDesign(strings.Replace(testNode, "#top", "", 1)), true)
	checkDocument(t, withDesign(strings.Replace(testNode, `"href":"#top",`, "", 1)), true)
	checkDocument(t, withDesign(strings.Replace(testImage, `"asset":"hero-1",`, "", 1)), true)
	for _, pair := range [][2]string{
		{`"schemaVersion"`, `"schemaversion"`}, {`"href"`, `"HREF"`},
		{`"name":"首页"`, `"name":"其他"`},
		{`"page-1"`, `""`}, {`"n"`, `" "`}, {`"button"`, `"script"`},
		{`"text":"",`, ""}, {`"children":[]`, `"children":null`},
		{`"children":[]`, `"children":[` + strings.Replace(testNode, `"n"`, `"nested"`, 1) + `]`},
		{`"button"`, `"text"`}, {`"button"`, `"image"`}, {`"href":"#top"`, `"asset":"hero-1"`},
		{`"kind":"button","text":"","href":"#top"`, `"kind":"text","text":"","href":""`},
		{`"href":"#top"`, `"href":"","asset":"hero-1"`}, {`"fontSize":128`, `"width":0`},
		{`"#top"`, `"javascript:alert(1)"`}, {`"#top"`, `"data:text/html,x","href":"#top"`},
		{`"fontSize":128`, `"fontSize":129`}, {`"padding":0`, `"padding":-1`},
		{`"padding":0`, `"backgroundImage":"//example.com/a"`}, {`"#112233"`, `"red"`},
	} {
		checkDocument(t, strings.Replace(withDesign(testNode), pair[0], pair[1], 1), false)
	}
	checkDocument(t, withDesign(testNode+","+testNode), false)
	checkDocument(t, withDesign(strings.Replace(testImage, `"image"`, `"button"`, 1)), false)
	checkDocument(t, withDesign(strings.Replace(testImage, `"width":100`, `"width":0.5`, 1)), false)
}

func TestStudioVariables(t *testing.T) {
	withVariables := func(raw string) string {
		return strings.Replace(withDesign(""), `"schemaVersion":1`, `"schemaVersion":1,"variables":`+raw, 1)
	}
	checkDocument(t, withVariables(`[]`), true)
	checkDocument(t, withVariables(`[{"key":"A","value":""},{"key":"a","value":" "}]`), true)
	key := "K" + strings.Repeat("_9", 15) + "z"
	value := strings.Repeat("𠮷", 500)
	variable := `{"key":"` + key + `","value":"` + value + `"}`
	checkDocument(t, withVariables("["+variable+"]"), true)
	checkDocument(t, withVariables("["+strings.Replace(variable, key, key+"a", 1)+"]"), false)
	checkDocument(t, withVariables("["+strings.Replace(variable, value, value+"字", 1)+"]"), false)
	var rows []string
	for i := range 41 {
		rows = append(rows, fmt.Sprintf(`{"key":"var%d","value":""}`, i))
	}
	checkDocument(t, withVariables("["+strings.Join(rows[:40], ",")+"]"), true)
	checkDocument(t, withVariables("["+strings.Join(rows, ",")+"]"), false)
	for _, raw := range []string{
		`null`, `{}`, `[null]`, `[{}]`, `[{"key":"x"}]`, `[{"value":""}]`,
		`[{"key":"","value":""}]`, `[{"key":"_a","value":""}]`, `[{"key":"1a","value":""}]`,
		`[{"key":"a-b","value":""}]`, `[{"key":"中文","value":""}]`, `[{"key":"a\n","value":""}]`,
		`[{"key":"x","value":null}]`, `[{"key":"x","value":1}]`, `[{"key":"x","value":{}}]`,
		`[{"key":"x","value":""},{"key":"\u0078","value":"2"}]`,
		`[{"key":"x","value":"","\u0076alue":"2"}]`, `[{"Key":"x","value":""}]`,
		`[{"key":"x","value":"","id":"extra"}]`, `[],"variables":[]`,
	} {
		checkDocument(t, withVariables(raw), false)
	}
	checkDocument(t, `{"variables":[],`+testProject[1:], false)
}

const testField = `{"id":"f","kind":"text","label":"姓名","required":false}`
const testForm = `{"id":"form","kind":"form","text":"","style":{},"children":[],"form":{"fields":[` + testField + `],"submit":"提交","success":"已收到"}}`

func TestFormRecordBinding(t *testing.T) {
	withRecords := strings.Replace(testForm, `"fields":`, `"records":{"name":"到店","access":"owner","workflow":"review"},"fields":`, 1)
	checkDocument(t, withDesign(withRecords), true)
	for _, bad := range []string{"owner", "review", "到店", "workflow", "records"} {
		checkDocument(t, withDesign(strings.Replace(withRecords, bad, "", 1)), false)
	}
}

func TestStudioForm(t *testing.T) {
	checkDocument(t, withDesign(testForm), true)
	// 字段标识只在各自的表单内去重。
	checkDocument(t, withDesign(testForm+","+strings.Replace(testForm, `"id":"form"`, `"id":"second"`, 1)), true)
	fields := []string{testField, `{"id":"email","kind":"email","label":"邮箱","required":true}`}
	for i := 2; i < 9; i++ {
		fields = append(fields, fmt.Sprintf(`{"id":"f%d","kind":"textarea","label":"备注","required":false}`, i))
	}
	for _, n := range []int{0, 8, 9} {
		checkDocument(t, withDesign(strings.Replace(testForm, testField, strings.Join(fields[:n], ","), 1)), n == 8)
	}
	for original, limit := range map[string]int{"姓名": 40, "提交": 20, "已收到": 200} {
		full := strings.Repeat("𠮷", limit)
		checkDocument(t, withDesign(strings.Replace(testForm, original, full, 1)), true)
		for _, invalid := range []string{"", " \ufeff　", full + " "} {
			checkDocument(t, withDesign(strings.Replace(testForm, original, invalid, 1)), false)
		}
	}
	for _, pair := range [][2]string{
		{`"kind":"form"`, `"kind":"booking"`}, {`"form":{`, `"form":null,"form":{`},
		{`"form":{`, `"form":{"hidden":false,`}, {`"fields"`, `"Fields"`},
		{testField, "null"}, {testField, "[" + testField + "]"}, {testField, testField + "," + testField},
		{`"id":"f"`, `"id":"\ufeff"`}, {`"id":"f"`, `"id":""`},
		{`"kind":"text",`, ""}, {`"kind":"text"`, `"kind":"number"`},
		{`"required":false`, `"required":null`}, {`"required":false`, `"required":"false"`},
		{`,"required":false`, ""}, {`"required"`, `"Required"`},
		{`"required":false`, `"required":true,"\u0072equired":false`},
		{`"label":"姓名"`, `"label":"姓名","style":{}`}, {`"submit"`, `"submit":"重复","submit"`},
		{`"success":"已收到"`, `"success":null`}, {`,"success":"已收到"`, ""},
		{`"children":[]`, `"children":[` + testImage + `]`},
	} {
		checkDocument(t, withDesign(strings.Replace(testForm, pair[0], pair[1], 1)), false)
	}
	checkDocument(t, withDesign(strings.Replace(testNode, `"button","text":"","href":"#top"`, `"form","text":""`, 1)), false)
}

func TestStudioToggleTarget(t *testing.T) {
	const section = `{"id":"box","kind":"section","text":"","hidden":true,"style":{},"children":[]}`
	button := strings.Replace(testNode, `"href"`, `"toggleTarget":"box","href"`, 1)
	nested := strings.Replace(section, `"box"`, `"outer"`, 1)
	nested = strings.Replace(nested, "[]", "["+section+"]", 1)
	checkDocument(t, withDesign(button+","+nested), true)
	checkDocument(t, withDesign(strings.Replace(section, "[]", "["+button+"]", 1)), true)
	checkDocument(t, withDesign(strings.Replace(button, `"box"`, `""`, 1)), true)
	checkDocument(t, withDesign(strings.Replace(section, "true", "false", 1)), true)
	for _, doc := range []string{
		twoPages(button, section), twoPages(section, button), withDesign(button),
		withDesign(strings.Replace(button, `"box"`, `"page-1"`, 1)),
		withDesign(strings.Replace(button, `"box"`, `"photo"`, 1) + "," + testImage),
		withDesign(strings.Replace(button, `"box"`, `" "`, 1)),
		withDesign(strings.Replace(button, `"box"`, `null`, 1)),
		withDesign(strings.Replace(button, `"box"`, `false`, 1)),
		withDesign(strings.Replace(button, "#top", "javascript:bad", 1) + "," + section),
		withDesign(strings.Replace(section, `"hidden":true`, `"toggleTarget":""`, 1)),
		withDesign(strings.Replace(section, `"hidden":true`, `"hidden":null`, 1)),
		withDesign(strings.Replace(section, `"hidden":true`, `"hidden":0`, 1)),
		withDesign(strings.Replace(testNode, `"href":"#top"`, `"hidden":false`, 1)),
	} {
		checkDocument(t, doc, false)
	}
}

func TestStudioNewNodeKinds(t *testing.T) {
	for _, kind := range []string{"booking", "divider"} {
		node := fmt.Sprintf(`{"id":"n","kind":"%s","text":"","style":{},"children":[]}`, kind)
		checkDocument(t, withDesign(node), true)
		checkDocument(t, withDesign(strings.Replace(node, "[]", "["+testImage+"]", 1)), false)
		checkDocument(t, withDesign(strings.Replace(node, `"style"`, `"form":null,"style"`, 1)), false)
	}
}

func TestStudioDesignStyles(t *testing.T) {
	for _, original := range []string{`{"width":100}`, `{"width":1}`} {
		withStyle := func(style string) string {
			return withDesign(strings.Replace(testImage, original, "{"+style+"}", 1))
		}
		for _, style := range []string{
			`"columns":0,"borderWidth":0,"shadow":"none"`,
			`"columns":6.0,"borderWidth":12,"borderColor":"#fF0099","shadow":"md"`,
			`"columns":2,"shadow":"sm"`,
		} {
			checkDocument(t, withStyle(style), true)
		}
		for _, style := range []string{
			`"columns":-1`, `"columns":7`, `"columns":2.5`, `"columns":"0"`, `"columns":false`,
			`"borderWidth":-1`, `"borderWidth":13`, `"borderWidth":1.5`, `"borderWidth":"0"`,
			`"borderColor":"#abc"`, `"borderColor":"#11223344"`, `"shadow":"lg"`, `"shadow":null`,
			`"columns":0,"\u0063olumns":1`, `"shadow":{"shadow":"sm"}`, `"hidden":true`,
		} {
			checkDocument(t, withStyle(style), false)
		}
	}
}

func TestStudioSharedIDs(t *testing.T) {
	for _, doc := range []string{
		strings.Replace(withDesign(testNode), `"n"`, `"page-1"`, 1),
		strings.Replace(twoPages(testNode, ""), `"n"`, `"other"`, 1),
		strings.Replace(twoPages("", testNode), `"n"`, `"page-1"`, 1),
		strings.Replace(twoPages("", ""), `"other"`, `"page-1"`, 1),
		twoPages(testNode, testNode),
		strings.Replace(withDesign(testNode), `"n"`, `"\ufeff"`, 1),
		strings.ReplaceAll(twoPages("", ""), "其他", "\ufeff首页"),
	} {
		checkDocument(t, doc, false)
	}
}

func TestStudioAssetKeys(t *testing.T) {
	checkKey := func(key string, valid bool) {
		t.Helper()
		checkDocument(t, withDesign(strings.Replace(testImage, "hero-1", key, 1)), valid)
		for _, style := range []string{`{"width":100}`, `{"width":1}`} {
			checkDocument(t, withDesign(strings.Replace(testImage, style, `{"backgroundImage":"`+key+`"}`, 1)), valid)
		}
	}
	for _, key := range []string{"forest", "0", "Hero_01-a", "Constructor", "tostring"} {
		checkKey(key, true)
	}
	for _, key := range []string{
		"", "_start", "-hero", "a.b", "../hero", "https://example.com/x", "图片", "__proto__",
		"constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString",
	} {
		checkKey(key, false)
	}
}

func TestMultiPageNodeBudget(t *testing.T) {
	build := func(count int) string {
		var names, pages []string
		for i := 0; i < count; {
			name := fmt.Sprintf(`"page-%d"`, i)
			names = append(names, name)
			var nodes []string
			for len(nodes) < 1000 && i < count {
				nodes = append(nodes, fmt.Sprintf(`{"id":"n%d","kind":"text","text":"x","style":{},"children":[]}`, i))
				i++
			}
			pages = append(pages, fmt.Sprintf(`{"id":%s,"name":%s,"nodes":[%s]}`, name, name, strings.Join(nodes, ",")))
		}
		head := strings.Replace(testProject, `["首页"]`, "["+strings.Join(names, ",")+"]", 1)
		return head[:len(head)-1] + `,"design":{"schemaVersion":2,"pages":[` + strings.Join(pages, ",") + `]}}`
	}
	checkDocument(t, build(5000), true)
	checkDocument(t, build(5001), false)
}

func TestStudioNodeLimits(t *testing.T) {
	nodes := make([]string, 1001)
	for i := range nodes {
		nodes[i] = strings.Replace(testNode, `"n"`, fmt.Sprintf(`"node-%d"`, i), 1)
	}
	checkDocument(t, withDesign(strings.Join(nodes[:1000], ",")), true)
	checkDocument(t, withDesign(strings.Join(nodes, ",")), false)
	first := strings.Join(nodes[:500], ",")
	checkDocument(t, twoPages(first, strings.Join(nodes[500:1000], ",")), true)
	checkDocument(t, twoPages(first, strings.Join(nodes[500:], ",")), false)
	for _, tree := range []string{testNode, testForm} {
		for depth := 2; depth <= 11; depth++ {
			tree = fmt.Sprintf(`{"id":"s%d","kind":"section","style":{},"text":"","children":[%s]}`, depth, tree)
			checkDocument(t, withDesign(tree), depth <= 10)
		}
	}
}

func TestStudioHref(t *testing.T) {
	for _, href := range []string{
		"", "#", "#other", "#首页_2.~-", "/", "/about?x=1#top", "/中文/路径", "/%20",
		"https://example.com/x", "HTTPS://example.com:65535", "https://[::1]:443/a", "https://例子.测试",
		"https://127.1", "https://0x7f.0x1", "https://%65xample.com", "https://example.com/%",
		"mailto:test@example.com", "MAILTO:first.last+1@sub.example.org?subject=hello%20world",
	} {
		if !validHref(href) {
			t.Errorf("拒绝了合法链接 %q", href)
		}
	}
	for _, href := range []string{
		"./page", "../page?a=1", "contact", "?x=1", "//example.com", "///example.com", "/\\example.com",
		"#a/b", "##", "#other?x", "#%20", "/a b", "/a\u00a0b", "/x\ufeff", "/a\u0080", "/<x>", "/x'", "/a\"b",
		"/x%0D", "https://example.org/?a=%0a", "mailto:test@example.com?subject=%0A",
		"mailto:someone", "mailto:x@localhost", "mailto:x@host.com#fragment", "mailto:a,b@example.com",
		"https:abc", "https:///a", "https://user@example.com", "https://:80", "https://a:65536",
		"https://[bad]", "https://127.0.0.256", "https://example.123", "https://foo|bar",
		"https://1.2.3.4.5", "https://400.1", "https://[::1%25local]", "https://[::1]:99999",
		"https://x%25", "https://bad%ff", "https://example.test:%38%30", "https://example%2Ftest",
		"http://example.com", " javascript:foo", "java\nscript:foo", "DATA:text/html,foo",
	} {
		if validHref(href) {
			t.Errorf("放行了非法链接 %q", href)
		}
	}
}

func TestStudioStyleLimits(t *testing.T) {
	for field, bounds := range map[string][2]float64{
		"gap": {0, 200}, "padding": {0, 200}, "radius": {0, 200}, "fontSize": {10, 128}, "minHeight": {0, 1600}, "width": {1, 100},
	} {
		if !validStyleValue(field, bounds[0]) || !validStyleValue(field, bounds[1]) ||
			validStyleValue(field, bounds[0]-1) || validStyleValue(field, bounds[1]+1) || validStyleValue(field, "0") {
			t.Errorf("%s 未正确校验上下限", field)
		}
	}
	if !validStyle(map[string]any{"direction": "column", "align": "stretch", "justify": "space-between", "textAlign": "center", "weight": float64(500), "backgroundImage": "hero_1", "color": "#ABCdef"}) {
		t.Fatal("合法样式被拒绝")
	}
	for field, value := range map[string]any{"color": "#fff", "background": "url(x)", "weight": float64(800), "backgroundImage": "data:x", "unknown": true} {
		if validStyleValue(field, value) {
			t.Errorf("%s 未拒绝非法值", field)
		}
	}
}
