package builder

import (
	"errors"
	"maps"
	"slices"
)

// 管理页在编辑器中与公开页面共用版本，但不会进入匿名 HTML 或离线导出。
// 早期项目允许任意普通路由；仅凭同名路由不足以将历史内容标成私有。
func IsManagementPage(page Page) bool {
	if page.Key == ProductManagementPageKey {
		return true
	}
	if page.RoutePath != ProductManagementRoute {
		return false
	}
	return len(managementWidgets(page.Root)) > 0
}

// 文档进入这里前已经通过节点上限、深度与插槽校验。数组保留作者的排序，
// 多个具名插槽按名称处理，避免 Go map 迭代顺序使已发布布局随机变化。
func managementWidgets(root *Node) []*Node {
	var result []*Node
	pending := []*Node{root}
	for len(pending) > 0 {
		i := len(pending) - 1
		n := pending[i]
		pending = pending[:i]
		if n == nil {
			continue
		}
		if IsProductManagementComponent(n.ComponentType) {
			result = append(result, n)
		}
		slots := slices.Sorted(maps.Keys(n.Children))
		for _, slot := range slices.Backward(slots) {
			for _, child := range slices.Backward(n.Children[slot]) {
				pending = append(pending, child)
			}
		}
	}
	return result
}

func PublicSiteDocument(doc Document) Document {
	if !slices.ContainsFunc(doc.Pages, IsManagementPage) {
		return doc
	}
	pages := make([]Page, 0, len(doc.Pages))
	for _, page := range doc.Pages {
		if !IsManagementPage(page) {
			page.SortOrder = len(pages)
			pages = append(pages, page)
		}
	}
	doc.Pages = pages
	return doc
}

// 只从指定版本的组件树解析操作。无管理页的旧版本仍可公开发布。
// 管理员可先发布只有表格的只读页面；只有显式加入并绑定表单才开放写操作。
func ProductManagementLayout(doc Document) (string, []string, error) {
	var action string
	var layout []string
	for _, page := range doc.Pages {
		if !IsManagementPage(page) {
			continue
		}
		if page.RoutePath != ProductManagementRoute || layout != nil {
			return "", nil, errors.New("商品管理页标识或路由不正确")
		}
		widgets := managementWidgets(page.Root)
		table, form := false, false
		for _, widget := range widgets {
			id, ok := widget.Props["actionId"].(string)
			if !ok || id == "" || (action != "" && id != action) {
				return "", nil, errors.New("管理组件必须绑定同一已登记操作")
			}
			switch widget.ComponentType {
			case "business.table":
				if table {
					return "", nil, errors.New("管理页只能绑定一张商品表格")
				}
				table = true
			case "business.edit-form":
				if form {
					return "", nil, errors.New("管理页只能绑定一张商品编辑表单")
				}
				form = true
			}
			action = id
			layout = append(layout, widget.ComponentType)
		}
		if !table && !form {
			return "", nil, errors.New("请先放置并绑定管理组件")
		}
	}
	return action, layout, nil
}

// ManagementColumns 仅传递两个管理组件之间的列布局。只有处于同一网格的不同
// 单元格时才并排；同一单元格内保持文档顺序，因此外层网格不会意外拆开内容。
type ManagementColumns struct {
	Base    int `json:"base"`
	Tablet  int `json:"tablet"`
	Desktop int `json:"desktop"`
}

func PublishedManagementColumns(doc Document) ManagementColumns {
	columns := ManagementColumns{1, 1, 1}
	for _, page := range doc.Pages {
		if IsManagementPage(page) {
			findManagementGrid(page.Root, &columns)
			break
		}
	}
	return columns
}

func findManagementGrid(node *Node, columns *ManagementColumns) bool {
	if node == nil {
		return false
	}
	if IsProductManagementComponent(node.ComponentType) {
		return true
	}
	activeCells := 0
	for _, group := range node.Children {
		for _, child := range group {
			if findManagementGrid(child, columns) {
				activeCells++
			}
		}
	}
	if activeCells > 1 && node.ComponentType == "layout.grid" && node.Props["flow"] == "columns" {
		span := node.Responsive["columns"]
		count := func(raw any, fallback int) int {
			n, ok := finiteNumber(raw)
			if !ok {
				return fallback
			}
			if n >= 2 {
				return 2
			}
			return 1
		}
		columns.Base = count(span.Base, 1)
		columns.Tablet = count(span.Tablet, columns.Base)
		columns.Desktop = count(span.Desktop, columns.Tablet)
	}
	return activeCells > 0
}
