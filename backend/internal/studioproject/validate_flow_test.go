package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

const flowBox = `{"id":"box","kind":"section","text":"","style":{},"children":[]}`
const flowShow = `{"action":"show","target":"box","condition":{"sectionId":"box","state":"hidden"}}`
const flowNavigate = `{"action":"navigate","target":"other"}`
const flowInstance = `{"id":"copy","kind":"instance","sourceId":"box","text":"","style":{},"children":[]}`

func flowButton(fields string) string {
	return strings.Replace(testNode, `"href":"#top"`, fields, 1)
}

func TestStudioFlowSteps(t *testing.T) {
	full := strings.Repeat("𠮷", 120)
	steps := `"steps":[` + flowShow + `,{"action":"hide","target":"box"},` +
		`{"action":"toggle","target":"box"},{"action":"scroll","target":"box"},` +
		`{"action":"notice","target":"` + full + `"},{"action":"notice","target":"好"},` +
		`{"action":"navigate","target":"page-1","condition":{"sectionId":"box","state":"visible"}},` + flowNavigate + `]`
	form := strings.Replace(testForm, `"style":`, steps+`,"style":`, 1)
	for _, node := range []string{flowButton(`"href":"#","toggleTarget":"",` + steps), flowButton(`"href":"",` + steps), form} {
		doc := twoPages(node+","+flowBox, "")
		checkDocument(t, doc, true)
		checkDocument(t, strings.Replace(doc, `"schemaVersion":1`, `"schemaVersion":2`, 1), true)
		checkDocument(t, strings.Replace(doc, full, full+" ", 1), false)
		checkDocument(t, strings.Replace(doc, flowNavigate, flowNavigate+","+flowShow, 1), false)
	}
	checkDocument(t, withDesign(flowButton(`"steps":[],"href":"#top","toggleTarget":"box"`)+","+flowBox), true)
	checkDocument(t, withDesign(flowButton(`"steps":[],"toggleTarget":"box"`)), false)
	checkDocument(t, withDesign(strings.Replace(testForm, `"style":`, `"steps":[],"style":`, 1)), true)
	// 按钮的空占位链接和切换目标不能写到表单上。
	for _, field := range []string{`"href":"#"`, `"toggleTarget":""`} {
		checkDocument(t, twoPages(strings.Replace(form, steps, field+","+steps, 1)+","+flowBox, ""), false)
	}
	for _, fields := range []string{
		`"steps":null`, `"steps":{}`, `"steps":[null]`, `"steps":[[]]`, `"Steps":[]`,
		`"steps":[],"\u0073teps":[]`, `"steps":[],"action":"notice"`,
		`"href":"#other",` + steps, `"toggleTarget":"box",` + steps,
	} {
		checkDocument(t, twoPages(flowButton(fields)+","+flowBox, ""), false)
	}
	for _, node := range []string{flowBox, testImage, widgetNode} {
		checkDocument(t, withDesign(strings.Replace(node, `"style":`, `"steps":[],"style":`, 1)), false)
	}
	// 最深一层的步骤条件和表单字段都必须能通过 JSON 嵌套保护。
	tree := form
	for depth := 2; depth <= 11; depth++ {
		tree = fmt.Sprintf(`{"id":"s%d","kind":"section","text":"","style":{},"children":[%s]}`, depth, tree)
		checkDocument(t, twoPages(tree+","+flowBox, ""), depth <= 10)
	}
}

func TestStudioFlowReferences(t *testing.T) {
	button := func(step string) string { return flowButton(`"steps":[` + step + `]`) }
	for _, action := range []string{"show", "hide", "toggle", "scroll", "refresh"} {
		step := fmt.Sprintf(`{"action":"%s","target":"box"}`, action)
		checkDocument(t, withDesign(button(step)+","+flowBox), true)
		checkDocument(t, twoPages(button(step), flowBox), false)
		checkDocument(t, twoPages(flowBox, button(step)), false)
		checkDocument(t, withDesign(button(strings.Replace(step, "box", "photo", 1))+","+testImage), false)
	}
	checkDocument(t, twoPages("", button(`{"action":"navigate","target":"page-1"}`)), true)
	checkDocument(t, twoPages(flowBox, button(`{"action":"notice","target":"好","condition":{"sectionId":"box","state":"visible"}}`)), false)
	for _, step := range []string{
		`{}`, `{"action":"show"}`, `{"target":"box"}`, `{"action":"open","target":"box"}`,
		`{"action":"navigate","target":"box"}`, `{"action":"navigate","target":"#other"}`,
		`{"action":"notice","target":""}`, `{"action":"notice","target":" \ufeff　"}`,
		`{"action":"notice","target":1}`, `{"action":"notice","target":null}`,
		`{"Action":"show","target":"box"}`, `{"action":"show","target":"box","id":"extra"}`,
		`{"action":"show","target":"box","\u0074arget":"box"}`,
		flowNavigate + `,{"action":"hide","target":"missing"}`,
	} {
		checkDocument(t, twoPages(button(step)+","+flowBox, ""), false)
	}
	for _, condition := range []string{
		`null`, `[]`, `{}`, `{"state":"visible"}`, `{"sectionId":"box"}`,
		`{"sectionId":"box","state":"show"}`, `{"sectionId":"box","state":null}`,
		`{"sectionId":"n","state":"visible"}`, `{"sectionId":"other","state":"hidden"}`,
		`{"sectionID":"box","state":"hidden"}`, `{"sectionId":"box","state":"hidden","action":"show"}`,
	} {
		step := strings.Replace(flowShow, `{"sectionId":"box","state":"hidden"}`, condition, 1)
		checkDocument(t, twoPages(button(step)+","+flowBox, ""), false)
	}
}

func TestStudioFlowLayout(t *testing.T) {
	for _, device := range []string{"style", "tablet", "mobile"} {
		t.Run(device, func(t *testing.T) {
			doc := func(fields string) string {
				props := fmt.Sprintf(`"%s":{%s}`, device, fields)
				if device != "style" {
					props += `,"style":{}`
				}
				return withDesign(strings.Replace(flowBox, `"style":{}`, props, 1))
			}
			for key, max := range map[string]int{
				"paddingTop": 160, "paddingRight": 160, "paddingBottom": 160, "paddingLeft": 160,
				"rowGap": 120, "columnGap": 120, "grow": 10, "maxWidth": 2560, "zIndex": 99,
			} {
				field := fmt.Sprintf(`"%s":`, key)
				checkDocument(t, doc(field+"0"), true)
				checkDocument(t, doc(field+fmt.Sprintf("%d.0", max)), true)
				for _, invalid := range []string{"-1", "0.5", fmt.Sprint(max + 1), `"0"`, "false", "null"} {
					checkDocument(t, doc(field+invalid), false)
				}
			}
			for _, self := range []string{"auto", "start", "center", "end", "stretch"} {
				checkDocument(t, doc(`"wrap":true,"self":"`+self+`"`), true)
			}
			checkDocument(t, doc(`"wrap":false`), true)
			for _, invalid := range []string{`"wrap":0`, `"wrap":"true"`, `"wrap":null`, `"self":"left"`, `"self":false`, `"align":"auto"`, `"ZIndex":1`} {
				checkDocument(t, doc(invalid), false)
			}
		})
	}
}

func flowSource(children string) string {
	return strings.Replace(flowBox, `"children":[]`, `"reusable":true,"children":[`+children+`]`, 1)
}

func TestStudioFlowInstance(t *testing.T) {
	source := flowSource("")
	full := strings.Repeat("𠮷", 500)
	for _, text := range []string{"", " ", full} {
		instance := strings.Replace(flowInstance, `"style":`, `"reusable":false,"customText":"`+text+`","style":`, 1)
		doc := twoPages(instance, source)
		checkDocument(t, doc, true)
		checkDocument(t, strings.Replace(doc, `"schemaVersion":1`, `"schemaVersion":2`, 1), true)
	}
	leaf := strings.Replace(source, `"section"`, `"heading"`, 1)
	checkDocument(t, withDesign(leaf+","+flowInstance), true)
	checkDocument(t, twoPages(source, flowInstance), true)
	for _, props := range []string{
		`"locked":false`, `"sourceId":""`, `"sourceId":"missing"`, `"sourceId":"page-1"`,
		`"sourceId":"copy"`, `"sourceId":null`, `"sourceId":1`, `"sourceID":"box"`,
		`"sourceId":"box","reusable":true`, `"sourceId":"box","customText":null`,
		`"sourceId":"box","customText":1`, `"sourceId":"box","customText":"` + full + `字"`,
		`"sourceId":"box","steps":[]`, `"sourceId":"box","href":""`,
	} {
		checkDocument(t, twoPages(strings.Replace(flowInstance, `"sourceId":"box"`, props, 1), source), false)
	}
	container := strings.Replace(flowBox, `"box"`, `"parent"`, 1)
	parent := strings.Replace(container, "[]", "["+flowInstance+"]", 1)
	checkDocument(t, twoPages(parent, source), true)
	for _, child := range []string{flowInstance, parent} {
		ancestor := strings.Replace(source, `"box"`, `"ancestor"`, 1)
		checkDocument(t, twoPages(strings.Replace(ancestor, "[]", "["+child+"]", 1), source), false)
	}
	for _, doc := range []string{
		twoPages(flowInstance, flowBox),
		twoPages(flowInstance, strings.Replace(source, "true", "false", 1)),
		twoPages(flowInstance, strings.Replace(flowInstance, `"copy"`, `"box"`, 1)),
		twoPages(source+","+flowInstance, strings.NewReplacer(`"copy"`, `"second"`, `"box"`, `"copy"`).Replace(flowInstance)),
		twoPages(flowInstance, flowInstance+","+source),
		twoPages(strings.Replace(flowInstance, `"copy"`, `"other"`, 1), source),
		twoPages(strings.Replace(flowInstance, "[]", "["+testImage+"]", 1), source),
		withDesign(strings.Replace(source, `"style":`, `"sourceId":"","style":`, 1)),
		withDesign(strings.Replace(source, `"style":`, `"customText":"","style":`, 1)),
	} {
		checkDocument(t, doc, false)
	}
}

func TestStudioFlowSourceScope(t *testing.T) {
	outside := strings.Replace(flowBox, `"box"`, `"outside"`, 1)
	inner := strings.Replace(flowBox, `"box"`, `"inner"`, 1)
	steps := `"steps":[` + strings.Replace(flowShow, `"target":"box"`, `"target":"inner"`, 1) + `,` + flowNavigate + `]`
	source := flowSource(flowButton(steps) + "," + inner)
	checkDocument(t, twoPages(source, flowInstance), true)
	checkDocument(t, twoPages(flowSource(flowButton(`"toggleTarget":"box"`)), flowInstance), true)
	for _, fields := range []string{
		`"toggleTarget":"outside"`,
		strings.Replace(steps, `"inner"`, `"outside"`, 1),
		strings.Replace(steps, `"sectionId":"box"`, `"sectionId":"outside"`, 1),
		`"steps":[{"action":"navigate","target":"other","condition":{"sectionId":"outside","state":"visible"}}]`,
	} {
		nodes := outside + "," + flowSource(flowButton(fields)+","+inner)
		checkDocument(t, twoPages(nodes, ""), true)
		checkDocument(t, twoPages(nodes, flowInstance), false)
	}
	// 引用外层源时可指向其根；内层也被单独引用时，不能依赖外层容器。
	nested := strings.Replace(flowSource(flowButton(`"steps":[`+flowShow+`]`)), `"id":"box"`, `"id":"nested"`, 1)
	outer := flowSource(nested)
	checkDocument(t, twoPages(flowInstance, outer), true)
	second := strings.NewReplacer(`"copy"`, `"second"`, `"box"`, `"nested"`).Replace(flowInstance)
	checkDocument(t, twoPages(flowInstance+","+second, outer), false)
}

func TestStudioFlowExpansionLimit(t *testing.T) {
	// 两个容器和 98 个叶子组成 100 个节点；两页的 30 个实例恰好用满预算。
	leaves := make([]string, 98)
	for i := range leaves {
		leaves[i] = strings.Replace(testImage, `"photo"`, fmt.Sprintf(`"photo-%d"`, i), 1)
	}
	inner := strings.Replace(flowBox, `"box"`, `"inner"`, 1)
	source := flowSource(strings.Replace(inner, "[]", "["+strings.Join(leaves, ",")+"]", 1))
	instances := make([]string, 30)
	for i := range instances {
		instances[i] = strings.Replace(flowInstance, `"copy"`, fmt.Sprintf(`"copy-%d"`, i), 1)
	}
	leaf := strings.Replace(testImage, `"style":`, `"reusable":true,"style":`, 1)
	first := strings.Join(instances[:15], ",")
	second := source + "," + leaf + "," + strings.Join(instances[15:], ",")
	checkDocument(t, twoPages(first, second), true)
	extra := strings.Replace(flowInstance, `"box"`, `"photo"`, 1)
	checkDocument(t, twoPages(first+","+extra, second), false)
}

func flowWithOverrides(raw string) string {
	return strings.Replace(flowInstance, `"style":`, `"textOverrides":`+raw+`,"style":`, 1)
}

func TestStudioFlowTextOverrides(t *testing.T) {
	const title = `{"id":"title","kind":"heading","text":"原题","style":{},"children":[]}`
	const body = `{"id":"body","kind":"text","text":"正文","style":{},"children":[]}`
	inner := strings.Replace(flowBox, `"box"`, `"inner"`, 1)
	children := strings.Join([]string{title, body, testNode, testImage, testForm, widgetNode}, ",")
	source := flowSource(strings.Replace(inner, "[]", "["+children+"]", 1))
	var items []string
	for _, id := range []string{"title", "body", "n", "photo", "form", "w"} {
		items = append(items, fmt.Sprintf(`{"id":"%s","text":"局部文案"}`, id))
	}
	instance := flowWithOverrides("[" + strings.Join(items, ",") + "]")
	instance = strings.Replace(instance, `"style":`, `"customText":"根文案","style":`, 1)
	// 各实例可独立覆盖同一子层，且不依赖源和实例的出现顺序。
	second := strings.Replace(flowWithOverrides(`[{"id":"title","text":"另一标题"}]`), `"copy"`, `"second"`, 1)
	doc := twoPages(instance, source+","+second)
	checkDocument(t, doc, true)
	checkDocument(t, strings.Replace(doc, `"schemaVersion":1`, `"schemaVersion":2`, 1), true)
	checkDocument(t, twoPages(flowWithOverrides("[]"), source), true)
	checkDocument(t, withDesign(strings.Replace(source, `"style":`, `"textOverrides":[],"style":`, 1)), false)
	for _, raw := range []string{
		`null`, `{}`, `[null]`, `[{}]`, `[{"id":"title"}]`, `[{"text":"新标题"}]`,
		`[{"id":"","text":"标题"}]`, `[{"id":" \ufeff","text":"标题"}]`, `[{"id":1,"text":"标题"}]`,
		`[{"id":"title","text":null}]`, `[{"id":"title","text":false}]`,
		`[{"id":"title","text":""}]`, `[{"id":"title","text":"　\ufeff "}]`,
		`[{"id":"title","text":"甲"},{"id":"\u0074itle","text":"乙"}]`,
		`[{"id":"title","text":"甲","kind":"text"}]`, `[{"id":"title","Text":"甲"}]`,
		`[{"id":"title","text":"甲","\u0074ext":"乙"}]`, `[],"textOverrides":[]`,
	} {
		checkDocument(t, twoPages(flowWithOverrides(raw), source), false)
	}
}

func TestStudioFlowTextOverrideLimits(t *testing.T) {
	var children, overrides []string
	for i := range 33 {
		children = append(children, strings.Replace(testImage, `"photo"`, fmt.Sprintf(`"img%d"`, i), 1))
		overrides = append(overrides, fmt.Sprintf(`{"id":"img%d","text":"图"}`, i))
	}
	source := flowSource(strings.Join(children, ","))
	for _, n := range []int{32, 33} {
		instance := flowWithOverrides("[" + strings.Join(overrides[:n], ",") + "]")
		checkDocument(t, twoPages(source, instance), n == 32)
	}
	full := strings.Repeat("𠮷", 500)
	instance := flowWithOverrides(`[{"id":"img0","text":"` + full + `"}]`)
	checkDocument(t, twoPages(source, instance), true)
	checkDocument(t, twoPages(source, strings.Replace(instance, full, full+" ", 1)), false)
}

func TestStudioFlowTextOverrideScope(t *testing.T) {
	instance := flowWithOverrides(`[{"id":"photo","text":"实例文案"}]`)
	reset := flowWithOverrides("[]")
	checkDocument(t, twoPages(flowSource(testImage), instance), true)
	// 每个实例都必须重置；只重置其中一个不能放行删除。
	second := strings.Replace(reset, `"copy"`, `"second"`, 1)
	checkDocument(t, twoPages(flowSource("")+","+second, instance), false)
	checkDocument(t, twoPages(flowSource("")+","+instance, second), false)
	checkDocument(t, twoPages(flowSource("")+","+second, reset), true)
	for _, source := range []string{
		flowSource(""),                   // 删除
		flowSource("") + "," + testImage, // 移出源但仍在同页
		strings.Replace(testImage, `"style":`, `"reusable":true,"style":`, 1) + "," + flowSource(""),
	} {
		checkDocument(t, twoPages(source, reset), true)
		err := ValidateDocument([]byte(twoPages(source, instance)))
		if err == nil || !strings.Contains(err.Error(), "先重置") {
			t.Fatalf("仍被覆盖的子层离开源时应提示先重置文案，实际错误：%v", err)
		}
	}
	for _, kind := range []string{"section", "booking", "divider"} {
		child := fmt.Sprintf(`{"id":"photo","kind":"%s","text":"","style":{},"children":[]}`, kind)
		checkDocument(t, twoPages(flowSource(child), reset), true)
		checkDocument(t, twoPages(flowSource(child), instance), false)
	}
	// 即使源根本身属于可覆盖的类型，也只能通过 customText 修改。
	leaf := strings.Replace(flowSource(""), `"section"`, `"heading"`, 1)
	checkDocument(t, twoPages(leaf, strings.Replace(instance, `"photo"`, `"box"`, 1)), false)
}
