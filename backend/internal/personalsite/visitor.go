package personalsite

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"yk-web-generator/backend/internal/builder"
)

// VisitorPayload 只投影已校验版本中访客端渲染需要的字段。数据源可以同时包含
// 已绑定的公开文案和未绑定的内部信息，必须在服务端解析文本绑定后再序列化。
// 在独立副本中展开项目组件，清除节点上的绑定路径和编辑器备注。
func VisitorPayload(document builder.Document) ([]byte, error) {
	document = builder.PublicSiteDocument(document)
	if document.TemplatePackageID != "personal-site" || document.TemplatePackageVersion != "1.0.0" || len(document.Pages) == 0 {
		return nil, fmt.Errorf("访客运行时不支持该版本")
	}
	document, err := builder.ExpandProjectInstances(document, builder.PersonalSiteRegistry())
	if err != nil {
		return nil, err
	}
	for _, page := range document.Pages {
		nodes := []*builder.Node{page.Root}
		for len(nodes) > 0 {
			node := nodes[len(nodes)-1]
			nodes = nodes[:len(nodes)-1]
			if node == nil {
				return nil, fmt.Errorf("访客版本包含空节点")
			}
			for field, binding := range node.Bindings {
				if _, ok := node.Props[field].(string); !ok {
					continue
				}
				if value, ok := boundVisitorText(document.DataSources[binding.SourceID], binding.Path); ok {
					node.Props[field] = value
				}
			}
			node.Editor = builder.EditorMetadata{}
			node.Bindings = map[string]builder.DataBinding{}
			for _, children := range node.Children {
				nodes = append(nodes, children...)
			}
		}
	}
	// 保留 encoding/json 默认的 HTML 转义，使用户文案可安全嵌入 application/json 脚本块。
	return json.Marshal(struct {
		Pages          []builder.Page         `json:"pages"`
		GlobalSettings builder.GlobalSettings `json:"globalSettings"`
	}{document.Pages, document.GlobalSettings})
}

// 与编辑器 boundPage 一致，路径逐段读取对象或数组，只有字符串可以覆盖文本属性。
func boundVisitorText(value any, path string) (string, bool) {
	for _, segment := range strings.Split(path, ".") {
		switch data := value.(type) {
		case map[string]any:
			value = data[segment]
		case []any:
			i, err := strconv.Atoi(segment)
			if err != nil || i < 0 || i >= len(data) || strconv.Itoa(i) != segment {
				return "", false
			}
			value = data[i]
		default:
			return "", false
		}
	}
	text, ok := value.(string)
	return text, ok
}
