package builder

import (
	"reflect"
	"testing"
)

func managementExamplePage() Page {
	widgets := []*Node{{ID: "table", ComponentType: "business.table", Props: map[string]any{"actionId": "action_products"}}, {ID: "form", ComponentType: "business.edit-form", Props: map[string]any{"actionId": "action_products"}}}
	return Page{Key: "product-management", RoutePath: "/manage/products", Root: &Node{ID: "private-root", ComponentType: "layout.page-root", Children: map[string][]*Node{"default": widgets}}}
}
func TestProductManagementLayoutUsesOnePublishedActionAndAuthorOrder(t *testing.T) {
	doc := FixtureDocument()
	page := managementExamplePage()
	doc.Pages = append(doc.Pages, page)
	id, layout, err := ProductManagementLayout(doc)
	if err != nil || id != "action_products" || !reflect.DeepEqual(layout, []string{"business.table", "business.edit-form"}) {
		t.Fatal(id, layout, err)
	}
	page.Root.Children["default"][0], page.Root.Children["default"][1] = page.Root.Children["default"][1], page.Root.Children["default"][0]
	_, layout, err = ProductManagementLayout(doc)
	if err != nil || layout[0] != "business.edit-form" {
		t.Fatal(layout, err)
	}
	page.Root.Children["default"][1].Props["actionId"] = "action_foreign"
	if _, _, err = ProductManagementLayout(doc); err == nil {
		t.Fatal("两个组件绑定不同操作仍然能发布")
	}
}
func TestPublicSiteKeepsOrdinaryLegacyRouteAndOmitsManagement(t *testing.T) {
	doc := FixtureDocument()
	legacy := doc.Pages[0]
	legacy.RoutePath = "/manage/products"
	legacy.Key = "old-public"
	if IsManagementPage(legacy) {
		t.Fatal("旧的普通页面被误识别为管理页")
	}
	doc.Pages = append(doc.Pages, managementExamplePage())
	filtered := PublicSiteDocument(doc)
	if len(filtered.Pages) != len(doc.Pages)-1 || filtered.Pages[0].ID != doc.Pages[0].ID {
		t.Fatal("公开页面过滤不正确")
	}
	if doc.Pages[len(doc.Pages)-1].Key != "product-management" {
		t.Fatal("修改了快照")
	}
}

func TestProductColumnsFollowSharedGridCells(t *testing.T) {
	page := managementExamplePage()
	cells := page.Root.Children["default"]
	width := ResponsiveValue{Base: 1}
	width.Set(BreakpointDesktop, 2)
	grid := &Node{ComponentType: "layout.grid", Props: map[string]any{"flow": "columns"}, Responsive: map[string]ResponsiveValue{"columns": width}, Children: map[string][]*Node{"default": cells}}
	page.Root.Children["default"] = []*Node{grid}
	doc := Document{Pages: []Page{page}}
	if got := PublishedManagementColumns(doc); got != (ManagementColumns{1, 1, 2}) {
		t.Fatalf("网格列数 %v", got)
	}
	grid.Children["default"] = []*Node{{ComponentType: "layout.container", Children: map[string][]*Node{"default": cells}}}
	if got := PublishedManagementColumns(doc); got != (ManagementColumns{1, 1, 1}) {
		t.Fatalf("同一单元格应堆叠 %v", got)
	}
}
