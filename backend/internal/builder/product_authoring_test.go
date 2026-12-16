package builder

import "testing"

func TestProductManagementAuthoringBoundaries(t *testing.T) {
	r := PersonalSiteRegistry()
	for _, typ := range []string{"business.table", "business.edit-form"} {
		d, ok := r.Get(typ, 1)
		if !ok || d.DefaultProps["actionId"] != "" || !r.CanPlace(typ, "layout.container", "default") {
			t.Fatalf("管理组件缺少可拖入的契约: %s", typ)
		}
		doc := FixtureDocument()
		part := node("op", NodeComponent, typ, map[string]any{"actionId": "action-one"}, map[string][]*Node{}, typ)
		parent, _ := locate(&doc, "home-hero-container")
		parent.node.Children["default"] = []*Node{part}
		assertCode := func(code string) {
			t.Helper()
			for _, err := range ValidateDocument(doc, r) {
				if err.Code == code {
					return
				}
			}
			t.Errorf("缺少校验错误 %s", code)
		}
		assertCode("management_placement_invalid")
		doc.Pages[0].Key, doc.Pages[0].RoutePath = "product-management", "/manage/products"
		for _, err := range ValidateDocument(doc, r) {
			if err.Code != "home_page_required" {
				t.Error(err)
			}
		}
		doc.ProjectComponents = ProjectComponents{"hidden": {Name: "组件", Root: parent.node, Fields: []ProjectField{}}}
		assertCode("management_placement_invalid")
		doc.Pages[0].RoutePath = "/moved"
		assertCode("management_route_invalid")
	}
}
