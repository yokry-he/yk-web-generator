package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

func TestStudioLayerProperties(t *testing.T) {
	const section = `{"id":"box","kind":"section","locked":true,"name":"","text":"","style":{},"children":[` + testNode + `]}`
	withProps := func(props string) string {
		return withDesign(strings.Replace(section, `"id":"n"`, `"id":"n",`+props, 1))
	}
	name := strings.Repeat("𠮷", 60)
	checkDocument(t, withProps(`"locked":false,"name":"`+name+`","tablet":{}`), true)
	checkDocument(t, withProps(`"locked":true,"name":" "`), true)
	for _, props := range []string{
		`"name":"` + name + `字"`, `"name":null`, `"name":0`, `"Name":"标题"`,
		`"locked":null`, `"locked":0`, `"locked":"false"`, `"locked":true,"\u006cocked":false`,
		`"tablet":null`, `"tablet":[]`, `"Tablet":{}`, `"tablet":{"width":0}`,
	} {
		checkDocument(t, withProps(props), false)
	}
}

func TestStudioReusableLayers(t *testing.T) {
	const source = `{"id":"box","kind":"section","text":"","reusable":true,"style":{},"children":[` +
		`{"id":"title","kind":"heading","text":"标题","reusable":true,"style":{},"children":[]}]}`
	const button = `{"id":"show","kind":"button","text":"","reusable":false,"toggleTarget":"box","style":{},"children":[]}`
	// 复制后保留源图层，目标页多个同级副本使用新的标识和引用，子层也不带复用标记。
	original := button + "," + source
	copies := strings.NewReplacer(`,"reusable":true`, "", `,"reusable":false`, "",
		`"box"`, `"box2"`, `"show"`, `"show2"`, `"title"`, `"title2"`).Replace(original)
	doc := twoPages(original, copies)
	for _, version := range []string{"1", "2"} {
		snapshot := strings.Replace(doc, `"schemaVersion":1`, `"schemaVersion":`+version, 1)
		raw := []byte(snapshot)
		if err := ValidateDocument(raw); err != nil {
			t.Fatal(err)
		}
		if string(raw) != snapshot {
			t.Fatal("校验不应改写原始文档或清除源图层的复用标记")
		}
	}
	for _, field := range []string{
		`"reusable":null`, `"reusable":1`, `"reusable":"true"`, `"reusable":{}`, `"Reusable":true`,
		`"reusable":false,"\u0072eusable":true`,
	} {
		checkDocument(t, strings.Replace(doc, `"reusable":true`, field, 1), false)
	}
	checkDocument(t, strings.Replace(doc, `"box2"`, `"box"`, 1), false)
}

func TestStudioResponsiveStyles(t *testing.T) {
	for _, device := range []string{"style", "tablet", "mobile"} {
		t.Run(device, func(t *testing.T) {
			withStyle := func(style string) string {
				props := fmt.Sprintf(`"%s":{%s}`, device, style)
				if device != "style" {
					props += `,"style":{"gradientEnd":"#123456","x":10}`
				}
				return withDesign(strings.Replace(testForm, `"style":{}`, props, 1))
			}
			for _, style := range []string{
				`"position":"absolute","x":0,"y":0,"lineHeight":1,"opacity":0,"gradientAngle":0,"blur":0`,
				`"position":"flow","x":100,"y":3200,"lineHeight":3,"opacity":100,"gradientAngle":360,"blur":32`,
				`"x":0.1,"y":1.5,"lineHeight":1.25,"opacity":99.9,"gradientAngle":14.3,"blur":0.25`,
				`"fontFamily":"sans","hover":"none","gradientEnd":""`,
				`"fontFamily":"serif","hover":"lift","gradientEnd":"#abCDEF"`,
				`"fontFamily":"mono","hover":"grow"`, `"hover":"dim"`,
			} {
				checkDocument(t, withStyle(style), true)
			}
			for _, style := range []string{
				`"position":"fixed"`, `"fontFamily":"Arial"`, `"hover":"blur"`, `"gradientEnd":"#abc"`,
				`"gradientEnd":0`, `"gradientEnd":false`, `"gradientEnd":{}`, `"gradientEnd":null`,
				`"x":-0.1`, `"x":100.1`, `"y":-0.1`, `"y":3200.1`, `"opacity":-0.1`, `"opacity":100.1`,
				`"lineHeight":0.99`, `"lineHeight":3.1`, `"gradientAngle":-0.1`, `"gradientAngle":360.1`,
				`"blur":-0.1`, `"blur":32.1`, `"blur":"0"`, `"x":false`, `"y":null`, `"x":0,"x":1`, `"X":1`,
			} {
				checkDocument(t, withStyle(style), false)
			}
		})
	}
}

const widgetItem = `{"label":"标题","value":""}`
const widgetNode = `{"id":"w","kind":"widget","text":"","style":{},"children":[],"widget":{"kind":"tabs","items":[` + widgetItem + `]}}`

func TestStudioWidget(t *testing.T) {
	withItems := func(items string) string {
		return withDesign(strings.Replace(widgetNode, widgetItem, items, 1))
	}
	for _, kind := range []string{"tabs", "accordion", "carousel", "table"} {
		checkDocument(t, withDesign(strings.Replace(widgetNode, "tabs", kind, 1)), true)
	}
	for _, n := range []int{0, 1, 12, 13} {
		items := strings.TrimSuffix(strings.Repeat(widgetItem+",", n), ",")
		checkDocument(t, withItems(items), n == 1 || n == 12)
	}
	label, value := strings.Repeat("𠮷", 60), strings.Repeat("𠮷", 500)
	full := `{"label":"` + label + `","value":"` + value + `","asset":"hero-1"}`
	checkDocument(t, withItems(full), true)
	for _, item := range []string{
		strings.Replace(full, label, label+"字", 1), strings.Replace(full, value, value+"字", 1),
		`null`, `{}`, `{"value":"1"}`, `{"label":"x"}`, `{"label":" \ufeff　","value":""}`,
		`{"label":null,"value":""}`, `{"label":"x","value":null}`, `{"label":"x","value":1}`,
		`{"label":"x","value":"","asset":null}`, `{"label":"x","value":"","asset":"constructor"}`,
		`{"label":"x","value":"","id":"extra"}`, `{"label":"x","value":"","asset":"https://example.org/a"}`,
	} {
		checkDocument(t, withItems(item), false)
	}
	for _, pair := range [][2]string{
		{`"kind":"widget"`, `"kind":"text"`}, {`"widget":{`, `"Widget":{`}, {`"tabs"`, `"list"`},
		{`"items"`, `"Items"`}, {`"items":`, `"items":null,"items":`}, {`"children":[]`, `"children":[` + testImage + `]`},
	} {
		checkDocument(t, withDesign(strings.Replace(widgetNode, pair[0], pair[1], 1)), false)
	}
	missing, _, _ := strings.Cut(widgetNode, `,"widget":`)
	checkDocument(t, withDesign(missing+"}"), false)
	checkDocument(t, withDesign(missing+`,"widget":null}`), false)
	for _, val := range []string{"0", "0000000", "9999999", "", "10000000", "1.5", "-1", " 5", "1\n", "１２"} {
		doc := withItems(fmt.Sprintf(`{"label":"值","value":%q}`, val))
		checkDocument(t, strings.Replace(doc, "tabs", "chart", 1), val == "0" || val == "0000000" || val == "9999999")
	}
	tree := widgetNode
	for depth := 2; depth <= 11; depth++ {
		tree = fmt.Sprintf(`{"id":"s%d","kind":"section","text":"","style":{},"children":[%s]}`, depth, tree)
		checkDocument(t, withDesign(tree), depth <= 10)
	}
}

const testUploadID = "upload-01234567-89ab-4cde-89ab-0123456789ab"
const testWebP = "data:image/webp;base64,"
const testMedia = `{"id":"` + testUploadID + `","name":"封面","favorite":false,"src":"` + testWebP + `AQ=="}`

func withMedia(doc, media string) string {
	return strings.TrimSuffix(doc, "}}") + `,"media":` + media + `}}`
}

func TestStudioMedia(t *testing.T) {
	doc := withDesign("")
	checkDocument(t, withMedia(doc, "[]"), true)
	for _, raw := range []string{`null`, `{}`, `[null]`, `[{}]`, `[` + testMedia + `,` + testMedia + `]`} {
		checkDocument(t, withMedia(doc, raw), false)
	}
	media := withMedia(doc, "["+testMedia+"]")
	checkDocument(t, media, true)
	checkDocument(t, strings.Replace(media, "封面", strings.Repeat("𠮷", 80), 1), true)
	for _, pair := range [][2]string{
		{testUploadID, strings.ToUpper(testUploadID)}, {testUploadID, testUploadID + "a"},
		{testUploadID, "upload-" + strings.Repeat("z", 36)}, {testUploadID, "upload-1"},
		{"封面", strings.Repeat("𠮷", 81)}, {"封面", " \ufeff　"}, {"封面", ""},
		{`"favorite":false,"src"`, `"src"`}, {`"favorite":false,"src"`, `"favorite":null,"src"`},
		{`"favorite":false,"src"`, `"favorite":0,"src"`}, {`"src"`, `"Src"`},
		{`"src":`, `"src":null,"src":`}, {`"src":`, `"value":"","src":`},
		{testWebP + "AQ==", "https://example.org/a.webp"}, {testWebP, "data:image/png;base64,"},
		{testWebP, "data:image/svg+xml;base64,"}, {testWebP, "data:image/webp;charset=utf-8;base64,"},
	} {
		checkDocument(t, strings.Replace(media, pair[0], pair[1], 1), false)
	}
	for _, payload := range []string{"+/8=", "YWJj", "YQ=="} {
		checkDocument(t, strings.Replace(media, "AQ==", payload, 1), true)
	}
	for _, payload := range []string{"", "a", "AQ", "A===", "AQ=!", "AQ==AQ==", "-_8=", "AQ== ", `AQ==\n`, `A\rQ==`, "AR==", "YWJ="} {
		checkDocument(t, strings.Replace(media, "AQ==", payload, 1), false)
	}
}

func TestStudioMediaLimits(t *testing.T) {
	doc := withDesign("")
	items := make([]string, 25)
	for i := range items {
		id := fmt.Sprintf("upload-01234567-89ab-4cde-89ab-%012x", i)
		items[i] = strings.Replace(testMedia, testUploadID, id, 1)
	}
	checkDocument(t, withMedia(doc, "["+strings.Join(items[:24], ",")+"]"), true)
	checkDocument(t, withMedia(doc, "["+strings.Join(items, ",")+"]"), false)
	// 四段前缀加上四段标准 Base64，恰好可以凑满 700000 个字符。
	for _, total := range []int{700000, 700004} {
		data := strings.Repeat("A", total-4*len(testWebP)-3*len("AQ=="))
		raw := strings.Replace(strings.Join(items[:4], ","), "AQ==", data, 1)
		checkDocument(t, withMedia(doc, "["+raw+"]"), total == 700000)
	}
}

func TestStudioMediaReferences(t *testing.T) {
	for _, node := range []string{
		strings.Replace(testImage, "hero-1", testUploadID, 1),
		strings.Replace(testImage, `"width":100`, `"backgroundImage":"`+testUploadID+`"`, 1),
		strings.Replace(testImage, `"mobile":`, `"tablet":{"backgroundImage":"`+testUploadID+`"},"mobile":`, 1),
		strings.Replace(testImage, `"width":1}`, `"backgroundImage":"`+testUploadID+`"}`, 1),
		strings.Replace(widgetNode, `"label":`, `"asset":"`+testUploadID+`","label":`, 1),
	} {
		nested := `{"id":"box","kind":"section","text":"","style":{},"children":[` + node + `]}`
		doc := twoPages(testNode, nested)
		checkDocument(t, doc, false)
		checkDocument(t, withMedia(doc, "[]"), false)
		media := withMedia(doc, "["+testMedia+"]")
		checkDocument(t, media, true)
		checkDocument(t, strings.Replace(media, `"schemaVersion":1`, `"schemaVersion":2`, 1), true)
		checkDocument(t, strings.Replace(media, testUploadID, "upload-missing", 1), false)
		checkDocument(t, strings.Replace(media, testUploadID, "Upload-missing", 1), false)
		checkDocument(t, strings.Replace(media, testUploadID, "upload-11234567-89ab-4cde-89ab-0123456789ab", 1), false)
	}
}
