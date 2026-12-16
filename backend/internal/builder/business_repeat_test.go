package builder

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func listDocument(t *testing.T) Document {
	t.Helper()
	doc := FixtureDocument()
	loc, _ := locate(&doc, "hero-main")
	def := ProjectComponent{Name: "商品", Root: loc.node, Fields: []ProjectField{{Key: "price", Label: "价格", NodeID: loc.node.ID, Property: "heading"}}}
	doc, _, err := ApplyCommand(doc, FixtureRegistry(), Command{Type: CommandSaveProjectComponent, DefinitionID: "hero", Definition: &def, SourceNodeID: "hero-main"})
	if err != nil {
		t.Fatal(err)
	}
	loc, _ = locate(&doc, "hero-main")
	loc.node.Props["repeat"] = `{"queryId":"products","fields":{"price":{"column":"amount","format":"cnyCents"}}}`
	return doc
}

func TestBusinessRepeat(t *testing.T) {
	doc := listDocument(t)
	ids, err := BusinessQueryIDs(doc)
	if err != nil || !reflect.DeepEqual(ids, []string{"products"}) {
		t.Fatal(ids, err)
	}
	cols, err := BusinessQueryColumns(doc)
	if err != nil || !reflect.DeepEqual(cols, map[string][]string{"products": {"amount"}}) {
		t.Fatal(cols, err)
	}
	for _, rows := range [][]map[string]string{{}, {{"amount": "12800"}, {"amount": "9007199254740993"}}} {
		out, err := MaterializeBusinessLists(doc, map[string][]map[string]string{"products": rows})
		if err != nil {
			t.Fatal(err)
		}
		out, err = ExpandProjectInstances(out, FixtureRegistry())
		if err != nil {
			t.Fatal(err)
		}
		container, _ := locate(&out, "home-hero-container")
		got := container.node.Children["default"]
		if len(got) != len(rows) {
			t.Fatalf("节点数 %d", len(got))
		}
		if len(got) > 0 && (got[0].Props["heading"] != "¥128.00" || got[1].Props["heading"] != "¥90071992547409.93" || got[0].ID == got[1].ID) {
			t.Fatal(got)
		}
	}
	for _, rows := range []map[string][]map[string]string{nil, {"products": {{}}}, {"products": {{"amount": "1.50"}}}} {
		if _, err := MaterializeBusinessLists(doc, rows); err == nil {
			t.Fatal("应拒绝缺失和无效的列或结果集")
		}
	}
	loc, _ := locate(&doc, "hero-main")
	if loc.node.Props["repeat"] == nil {
		t.Fatal("原始实例已被修改")
	}
}

func TestBusinessRepeatRejectsInappropriateTargetAndUnsafeImage(t *testing.T) {
	doc := FixtureDocument()
	container, _ := locate(&doc, "home-hero-container")
	registry := FixtureRegistry()
	for _, test := range []struct {
		kind, property, format, value string
		allowed                       bool
	}{
		{"content.image", "src", "text", "/personal-site/v1/assets/project-atlas.svg", true},
		{"content.image", "src", "text", "https://example.org/other.svg", false},
		{"content.image", "src", "text", "data:image/svg+xml,<svg/>", false},
		{"content.image", "src", "cnyCents", "1200", false},
		{"content.button", "href", "text", "/projects", false},
		{"content.button", "label", "text", "<script>plain text</script>", true},
		{"content.heading", "level", "text", "h2", false},
		{"content.heading", "text", "text", "", false},
	} {
		descriptor, _ := registry.Get(test.kind, 1)
		item := node("target", NodeComponent, descriptor.Type, descriptor.DefaultProps, map[string][]*Node{}, "")
		container.node.Children["default"] = []*Node{item}
		saved, _, err := ApplyCommand(doc, registry, Command{Type: CommandSaveProjectComponent, DefinitionID: "target", SourceNodeID: item.ID, Definition: &ProjectComponent{Name: "示例", Root: item, Fields: []ProjectField{{Key: "value", Label: "显示值", NodeID: item.ID, Property: test.property}}}})
		if err != nil {
			t.Fatal(err)
		}
		loc, _ := locate(&saved, "target")
		loc.node.Props["repeat"] = `{"queryId":"q","fields":{"value":{"column":"value","format":"` + test.format + `"}}}`
		_, err = MaterializeBusinessLists(saved, map[string][]map[string]string{"q": {{"value": test.value}}})
		if (err == nil) != test.allowed {
			t.Fatalf("%s.%s %s = %v", test.kind, test.property, test.format, err)
		}
	}
}
func TestBusinessRepeatLimitsAndDuplicateConfig(t *testing.T) {
	doc := listDocument(t)
	loc, _ := locate(&doc, "hero-main")
	if _, err := MaterializeBusinessLists(doc, map[string][]map[string]string{"products": make([]map[string]string, 101)}); err == nil {
		t.Fatal("应拒绝超过一百行")
	}
	for _, raw := range []string{`{"queryId":"x","queryId":"y","fields":{"price":{"column":"amount","format":"text"}}}`, `{"queryId":"x","fields":{"price":{"column":"a","column":"b","format":"text"}}}`, `{"queryId":"x","fields":{"unexposed":{"column":"a","format":"text"}}}`, `{"queryId":"x","fields":{"price":{"column":"a","format":"expression"}}}`} {
		loc.node.Props["repeat"] = raw
		if _, err := BusinessQueryIDs(doc); err == nil {
			t.Fatal("应拒绝无效配置")
		}
		if len(ValidateDocument(doc, FixtureRegistry())) == 0 {
			t.Fatal("保存命令应拒绝无效配置")
		}
	}
}

func TestBusinessRepeatBudgetIncludesOrdinaryPageAndAcrossLists(t *testing.T) {
	doc := listDocument(t)
	doc.Pages[0].Root.ID = strings.Repeat("x", 6<<20)
	doc.Pages[0].Root.Children["default"][0].ID = strings.Repeat("y", 5<<20)
	if _, err := MaterializeBusinessLists(doc, map[string][]map[string]string{"products": {{"amount": "100"}}}); err == nil {
		t.Fatal("所有页面共用投影字节上限")
	}
	doc = listDocument(t)
	origin, _ := locate(&doc, "hero-main")
	origin.node.Styles["custom"] = ResponsiveValue{Base: strings.Repeat("界", 20000)}
	second, err := cloneNodeTree(origin.node)
	if err != nil {
		t.Fatal(err)
	}
	second.ID = "another-list"
	origin.parent.Children["default"] = append(origin.parent.Children["default"], second)
	rows := make([]map[string]string, 100)
	for i := range rows {
		rows[i] = map[string]string{"amount": "100"}
	}
	if _, err := MaterializeBusinessLists(doc, map[string][]map[string]string{"products": rows}); err == nil {
		t.Fatal("多个列表应共用投影字节上限")
	}
}

func TestEmptyBusinessListAsOnlyChildOfRequiredAuthoringSlot(t *testing.T) {
	doc := FixtureDocument()
	loc, _ := locate(&doc, "home-hero-container")
	def := ProjectComponent{Name: "商品组", Root: loc.node, Fields: []ProjectField{{Key: "name", Label: "名称", NodeID: "hero-main", Property: "heading"}}}
	saved, _, err := ApplyCommand(doc, FixtureRegistry(), Command{Type: CommandSaveProjectComponent, DefinitionID: "group", Definition: &def, SourceNodeID: loc.node.ID})
	if err != nil {
		t.Fatal(err)
	}
	loc, _ = locate(&saved, "home-hero-container")
	loc.node.Props["repeat"] = `{"queryId":"query","fields":{"name":{"column":"name","format":"text"}}}`
	if _, err = ExpandProjectInstances(saved, FixtureRegistry()); err == nil {
		t.Fatal("访客展开应要求先取得业务数据")
	}
	resolved, err := MaterializeBusinessLists(saved, map[string][]map[string]string{"query": {}})
	if err != nil {
		t.Fatal(err)
	}
	projected, err := ExpandProjectInstances(resolved, FixtureRegistry())
	if err != nil {
		t.Fatal(err)
	}
	if group := projected.Pages[0].Root.Children["default"][0].Children["default"]; len(group) != 0 {
		t.Fatal("空查询不应生成可见占位实例")
	}
	if len(ValidateDocument(resolved, FixtureRegistry())) == 0 {
		t.Fatal("编辑器仍需验证区段子节点下限")
	}
}

func TestBusinessQueryLimitCountsDistinctReferencesAcrossPages(t *testing.T) {
	doc := listDocument(t)
	orig, _ := locate(&doc, "hero-main")
	for i := 0; i < 8; i++ {
		copy, err := cloneNodeTree(orig.node)
		if err != nil {
			t.Fatal(err)
		}
		copy.ID = fmt.Sprintf("extra-%d", i)
		copy.Props["repeat"] = fmt.Sprintf(`{"queryId":"query%d","fields":{"price":{"column":"amount","format":"text"}}}`, i)
		orig.parent.Children["default"] = append(orig.parent.Children["default"], copy)
	}
	second := doc.Pages[0]
	second.ID = "other-page"
	second.Key = "other"
	second.RoutePath = "/other"
	var err error
	second.Root, err = cloneNodeTree(second.Root)
	if err != nil {
		t.Fatal(err)
	}
	pending := []*Node{second.Root}
	for len(pending) > 0 {
		n := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		n.ID = "other-" + n.ID
		if n.ComponentType == projectInstanceType && strings.HasPrefix(n.ID, "other-extra-") {
			n.Props["repeat"] = strings.Replace(n.Props["repeat"].(string), "query"+strings.TrimPrefix(n.ID, "other-extra-"), n.ID, 1)
		}
		for _, group := range n.Children {
			pending = append(pending, group...)
		}
	}
	doc.Pages = append(doc.Pages, second)
	if _, err := BusinessQueryIDs(doc); err == nil {
		t.Fatal("不应解析第十七个命名查询")
	}
	if issues := ValidateDocument(doc, FixtureRegistry()); len(issues) == 0 {
		t.Fatal("草稿保存应拒绝超额查询")
	}
}
