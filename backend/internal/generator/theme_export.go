package generator

// 本文件的导出函数是 Theme Studio API（/api/themes/{id}/export）与内置主题 seed
// 对既有 writer/目录的只读薄封装：不改变 themeCSSContent、themeTSContent、
// componentThemeContent 或 themeCatalog 对任何现有 v1 调用方的行为。

// ExportThemeCSSContent 以单主题 :root 块复用现有 CSS writer 输出。
func ExportThemeCSSContent(theme ThemeOption) string {
	return themeCSSContent([]ThemeOption{theme})
}

// ExportThemeTSContent 复用现有 TS writer 输出单主题元数据。
func ExportThemeTSContent(theme ThemeOption) string {
	return themeTSContent([]ThemeOption{theme})
}

// ExportComponentThemeContent 复用现有组件库主题 writer 输出；
// libraryID 语义与 componentThemeContent 完全一致（未知库走通用 CSS 变量分支）。
func ExportComponentThemeContent(theme ThemeOption, libraryID string) string {
	return componentThemeContent(theme, libraryID)
}

// NewThemeID 生成 theme-<uuid> 形式的主题 ID，与生成器内部 ID 形状一致。
func NewThemeID() string {
	return newThemeUUID()
}

// BuiltInThemeCatalog 返回内置主题目录的拷贝，供服务端 seed 使用；
// themeCatalog() 本身保持不变，仍作离线回退。
func BuiltInThemeCatalog() []ThemeOption {
	return append([]ThemeOption(nil), themeCatalog()...)
}

// IsKnownComponentLibrary 报告 libraryID 是否为生成器已知的稳定组件库
// （归一化后能映射到前端技术栈）。
func IsKnownComponentLibrary(libraryID string) bool {
	return stackForComponentLibrary(normalizeComponentLibrary(libraryID)) != ""
}
