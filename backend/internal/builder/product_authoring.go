package builder

const ProductManagementRoute = "/manage/products"
const ProductManagementPageKey = "product-management"

// IsProductManagementComponent 识别仅可出现在商品管理页的内置操作组件。
func IsProductManagementComponent(componentType string) bool {
	return componentType == "business.table" || componentType == "business.edit-form"
}
