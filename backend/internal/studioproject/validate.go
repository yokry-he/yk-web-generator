package studioproject

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/netip"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"yk-web-generator/backend/internal/studioproject/cms"
)

const (
	maxDesignDepth   = 10
	maxPageNodes     = 1000
	maxDesignNodes   = 5000
	maxExpandedNodes = 3000
	maxInstanceDepth = 5
	maxStyleTokens   = 64
	maxTokenRefs     = 18
	maxProps         = 16
	maxTextOverrides = 32
	maxVariants      = 8
	maxFlowSteps     = 8
	maxMotionClips   = 8
	maxVariables     = 40
	maxFormFields    = 8
	maxWidgetItems   = 12
	maxDatasetRows   = 100
	maxMediaItems    = 24
	maxMediaLength   = 700_000
	maxShadowLayers  = 4
	maxGradientStops = 6
)

// 仅用于校验，存储仍保留前端的原始 JSON。指针区分缺失字段和合法的空字符串、false。
type projectDocument struct {
	Name     string     `json:"name"`
	Kind     string     `json:"kind"`
	Cover    string     `json:"cover"`
	Goal     *string    `json:"goal"`
	Pages    []string   `json:"pages"`
	Roles    []string   `json:"roles"`
	Rules    *string    `json:"rules"`
	Data     []string   `json:"data"`
	Favorite *bool      `json:"favorite"`
	Archived *bool      `json:"archived"`
	Version  *string    `json:"version"`
	Design   *designDoc `json:"design"`
}

type designDoc struct {
	Collections   []cms.Collection `json:"collections"`
	Presentation  *presentation    `json:"presentation"`
	Breakpoints   *breakpoints     `json:"breakpoints"`
	SchemaVersion float64          `json:"schemaVersion"`
	Media         []mediaItem      `json:"media"`
	StyleTokens   []styleToken     `json:"styleTokens"`
	StyleThemes   []styleTheme     `json:"styleThemes"`
	Variables     []struct {
		Key   string  `json:"key"`
		Value *string `json:"value"`
	} `json:"variables"`
	Pages []struct {
		ID    string       `json:"id"`
		Name  string       `json:"name"`
		Nodes []designNode `json:"nodes"`
	} `json:"pages"`
}

type mediaItem struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Src      string `json:"src"`
	Favorite *bool  `json:"favorite"`
}

type styleToken struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Value any    `json:"value"`
}

type tokenRef struct {
	Field   string `json:"field"`
	TokenID string `json:"tokenId"`
}

type componentProp struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	TargetID string `json:"targetId"`
}

type propValue struct {
	ID    string `json:"id"`
	Value any    `json:"value"`
}

type componentVariant struct {
	ID    string         `json:"id"`
	Name  string         `json:"name"`
	Style map[string]any `json:"style"`
}

type designNode struct {
	ID            string             `json:"id"`
	Kind          string             `json:"kind"`
	Name          string             `json:"name"`
	Locked        bool               `json:"locked"`
	Reusable      bool               `json:"reusable"`
	AllowNested   *bool              `json:"allowNested"`
	Props         []componentProp    `json:"componentProps"`
	PropValues    []propValue        `json:"propValues"`
	TokenRefs     []tokenRef         `json:"tokenRefs"`
	Variants      []componentVariant `json:"variants"`
	VariantID     *string            `json:"variantId"`
	SourceID      *string            `json:"sourceId"`
	CustomText    *string            `json:"customText"`
	TextOverrides []instanceText     `json:"textOverrides"`
	Steps         []flowStep         `json:"steps"`
	Motion        *nodeMotion        `json:"motion"`
	Text          *string            `json:"text"`
	TextRuns      []textRun          `json:"textRuns"`
	Asset         *string            `json:"asset"`
	Href          *string            `json:"href"`
	Form          *formConfig        `json:"form"`
	Widget        *widgetConfig      `json:"widget"`
	Hidden        *bool              `json:"hidden"`
	ToggleTarget  *string            `json:"toggleTarget"`
	Style         map[string]any     `json:"style"`
	Tablet        map[string]any     `json:"tablet"`
	Mobile        map[string]any     `json:"mobile"`
	Children      []designNode       `json:"children"`
}

type nodeMotion struct {
	Trigger string `json:"trigger"`
	Clips   []struct {
		Effect   string    `json:"effect"`
		Duration float64   `json:"duration"`
		Delay    *float64  `json:"delay"`
		Easing   string    `json:"easing"`
		Curve    []float64 `json:"curve,omitempty"`
	} `json:"clips"`
	Transition *struct {
		Effect   string  `json:"effect"`
		Duration float64 `json:"duration"`
		Easing   string  `json:"easing"`
	} `json:"transition"`
}

type instanceText struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

type flowStep struct {
	Action    string `json:"action"`
	Target    string `json:"target"`
	Condition *struct {
		SectionID string `json:"sectionId"`
		State     string `json:"state"`
	} `json:"condition"`
}

type widgetConfig struct {
	Dataset *struct {
		Label      string  `json:"label"`
		Value      string  `json:"value"`
		PageSize   int     `json:"pageSize"`
		Searchable *bool   `json:"searchable"`
		Sortable   *bool   `json:"sortable"`
		Feed       *string `json:"feed"`
	} `json:"dataset"`
	Kind  string `json:"kind"`
	Items []struct {
		Label string  `json:"label"`
		Value *string `json:"value"`
		Asset *string `json:"asset"`
	} `json:"items"`
}

type formConfig struct {
	Records *struct {
		Name     string `json:"name"`
		Access   string `json:"access"`
		Workflow string `json:"workflow"`
	} `json:"records"`
	Fields []struct {
		ID       string `json:"id"`
		Label    string `json:"label"`
		Kind     string `json:"kind"`
		Required *bool  `json:"required"`
	} `json:"fields"`
	Submit  string `json:"submit"`
	Success string `json:"success"`
}

// ValidateDocument 检查可移植的工作台草稿，不接受服务端元数据和设备本地状态。
// 返回的错误只描述字段约束，不包含用户输入，可直接作为请求错误提示。
func ValidateDocument(raw json.RawMessage) error {
	var doc projectDocument
	d := json.NewDecoder(bytes.NewReader(raw))
	if !utf8.Valid(raw) || !validJSONValue(d, 0, "") || d.Decode(new(any)) != io.EOF {
		return errors.New("请检查项目 JSON 的字段名、重复键、null 值、数组长度和嵌套深度。")
	}
	d = json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&doc) != nil {
		return errors.New("项目字段未知或类型不正确。")
	}
	if strings.TrimSpace(doc.Name) == "" || utf8.RuneCountInString(doc.Name) > 100 {
		return errors.New("项目名称须为 1 至 100 个字符。")
	}
	if strings.TrimSpace(doc.Kind) == "" || doc.Goal == nil || doc.Roles == nil || doc.Rules == nil ||
		doc.Data == nil || doc.Favorite == nil || doc.Archived == nil || doc.Version == nil {
		return errors.New("项目必填字段不完整。")
	}
	switch doc.Cover {
	case "cafe", "pulse", "form", "mountain", "notes", "orbit", "docs", "custom", "shop":
	default:
		return errors.New("项目封面无效。")
	}
	if len(doc.Pages) < 1 || len(doc.Pages) > 40 {
		return errors.New("项目须包含 1 至 40 个页面。")
	}
	names := make(map[string]bool)
	for _, name := range doc.Pages {
		name = trimDesignText(name)
		if name == "" || names[name] {
			return errors.New("页面名称不能为空或重复。")
		}
		names[name] = true
	}
	if doc.Design != nil {
		return doc.Design.validate(doc.Pages)
	}
	return nil
}

// 结构体解码不区分大小写，而前端按原始键名读取。样式是 map，键名由 validStyleValue 检查。
func validProjectKey(name string) bool {
	switch name {
	case "name", "kind", "cover", "goal", "pages", "roles", "rules", "data", "favorite", "archived", "version", "design",
		"schemaVersion", "variables", "key", "value", "media", "src", "id", "nodes", "text", "asset", "href",
		"style", "tablet", "mobile", "children", "locked", "reusable", "widget", "items", "dataset", "pageSize", "searchable", "sortable",
		"styleTokens", "styleThemes", "values", "tokenRefs", "field", "tokenId", "allowNested", "componentProps", "targetId", "propValues",
		"variants", "variantId", "breakpoints", "stackAt",
		"presentation", "layout", "speed", "locale", "languageSwitch", "collections", "publish",
		"brandText", "footerText", "groups", "translations", "source", "feed",
		"motion", "trigger", "clips", "effect", "duration", "delay", "easing", "curve", "transition",
		"textRuns", "start", "end",
		"sourceId", "customText", "textOverrides", "steps", "action", "target", "condition", "sectionId", "state",
		"hidden", "toggleTarget", "form", "fields", "label", "required", "submit", "success", "records", "access", "workflow":
		return true
	}
	return false
}

// encoding/json 默认会合并重复字段、把部分 null 当作零值。先限制嵌套再解码递归节点，
// 避免存储与前端对同一份 JSON 作出不同解释。每层节点包含对象和子节点数组。
func validJSONValue(d *json.Decoder, depth int, field string) bool {
	// 首个节点在深度 5；最深节点还需容纳 form.fields[i].label 或 steps[i].condition.state 等四层。
	if depth > 5+2*(maxDesignDepth-1)+4 {
		return false
	}
	token, err := d.Token()
	if err != nil || token == nil {
		return false
	}
	if token != json.Delim('{') && token != json.Delim('[') {
		return true
	}
	keys := make(map[string]bool)
	count := 0
	for d.More() {
		var child string
		if token == json.Delim('{') {
			key, err := d.Token()
			name, ok := key.(string)
			if err != nil || !ok || keys[name] {
				return false
			}
			if field == "gradientStops" {
				if name != "color" && name != "position" {
					return false
				}
			} else if field != "style" && field != "tablet" && field != "mobile" && field != "shadows" && !validProjectKey(name) {
				return false
			}
			keys[name] = true
			child = name
		} else {
			// 在分配切片前拦截过大的单个数组，跨页面节点总量仍由 validateNodes 约束。
			count++
			switch field {
			case "shapePoints":
				if count > 2*maxShapeVertices {
					return false
				}
			case "gradientStops":
				if count > maxGradientStops {
					return false
				}
				child = field
			case "shadows":
				// 仅阴影数组元素沿用样式 map 的键校验，不能把 x、color 等放进项目全局白名单。
				if count > maxShadowLayers {
					return false
				}
				child = field
			case "nodes", "children":
				if count > maxPageNodes {
					return false
				}
			case "groups":
				if count > 40 {
					return false
				}
			case "translations":
				if count > 2*(maxPageNodes+40) {
					return false
				}
			case "variables":
				if count > maxVariables {
					return false
				}
			case "collections":
				if count > 12 {
					return false
				}
			case "fields":
				if count > maxFormFields {
					return false
				}
			case "steps":
				if count > maxFlowSteps {
					return false
				}
			case "curve":
				if count > 4 {
					return false
				}
			case "clips":
				if count > maxMotionClips {
					return false
				}
			case "variants":
				if count > maxVariants {
					return false
				}
			case "styleThemes":
				if count > maxStyleThemes {
					return false
				}
			case "styleTokens", "values":
				if count > maxStyleTokens {
					return false
				}
			case "tokenRefs":
				if count > maxTokenRefs {
					return false
				}
			case "componentProps", "propValues":
				if count > maxProps {
					return false
				}
			case "textOverrides":
				if count > maxTextOverrides {
					return false
				}
			case "textRuns":
				if count > maxTextRuns {
					return false
				}
			case "items":
				if count > maxDatasetRows {
					return false
				}
			case "media":
				if count > maxMediaItems {
					return false
				}
			}
		}
		if !validJSONValue(d, depth+1, child) {
			return false
		}
	}
	_, err = d.Token()
	return err == nil
}

// 与前端 String.trim 一致：包含 BOM，不包含 U+0085。
func trimDesignText(value string) string {
	return strings.TrimFunc(value, func(r rune) bool {
		return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r)
	})
}

// 页面与节点共用标识空间，但只有节点消耗整份设计文档的配额。
type designCheck struct {
	ids       map[string]bool
	uploads   map[string]bool
	tokens    map[string]string
	pages     map[string]bool
	sources   map[string]*designNode
	instances map[string][]*designNode
	remaining int
}

func (c *designCheck) register(id string) bool {
	if trimDesignText(id) == "" || c.ids[id] {
		return false
	}
	c.ids[id] = true
	return true
}

func (doc *designDoc) validate(pages []string) error {
	if err := cms.Validate(doc.Collections); err != nil {
		return err
	}
	if p := doc.Presentation; p != nil && !p.valid() {
		return errors.New("项目展示设置不完整或无效。")
	}
	if b := doc.Breakpoints; b != nil && !b.valid() {
		return errors.New("移动端、平板端断点或容器单列阈值无效。")
	}
	if (doc.SchemaVersion != 1 && doc.SchemaVersion != 2) || len(doc.Pages) != len(pages) {
		return errors.New("设计文档须为版本 1 或 2，页面数量须与项目一致。")
	}
	keys := make(map[string]bool, len(doc.Variables))
	for _, variable := range doc.Variables {
		if !variableKey.MatchString(variable.Key) || keys[variable.Key] {
			return errors.New("变量名须以英文字母开头，仅含英文字母、数字和下划线，最多 32 个字符且不能重复。")
		}
		if variable.Value == nil || utf8.RuneCountInString(*variable.Value) > 500 {
			return errors.New("变量值须为不超过 500 个字符的字符串。")
		}
		keys[variable.Key] = true
	}
	check := designCheck{
		ids:       make(map[string]bool),
		pages:     make(map[string]bool, len(doc.Pages)),
		sources:   make(map[string]*designNode),
		instances: make(map[string][]*designNode),
	}
	if err := check.validateMedia(doc.Media); err != nil {
		return err
	}
	if err := check.validateStyleTokens(doc.StyleTokens); err != nil {
		return err
	}
	if err := check.validateStyleThemes(doc.StyleThemes); err != nil {
		return err
	}
	// v1 维持原文档上限。v2 仅扩展跨页总量，不放宽单页、深度、实例展开或请求字节上限。
	budget := maxDesignNodes
	if doc.SchemaVersion == 1 {
		budget = maxPageNodes
	}
	for i, page := range doc.Pages {
		if !check.register(page.ID) || page.Name != pages[i] || page.Nodes == nil {
			return errors.New("设计页面标识或节点列表无效，页面名称和顺序须与项目一致。")
		}
		check.pages[page.ID] = true
		check.remaining = min(budget, maxPageNodes)
		before := check.remaining
		if err := check.validateNodes(page.Nodes, 1, false); err != nil {
			return err
		}
		budget -= before - check.remaining
	}
	// 跳转和实例都允许跨页前向引用，先登记完整文档，再解析引用。
	for _, page := range doc.Pages {
		if _, err := check.validateScope(page.Nodes); err != nil {
			return err
		}
	}
	return check.validateInstances()
}

// 素材在项目内跨页共享，先建索引再检查节点，不能依赖 JSON 字段的先后顺序。
func (c *designCheck) validateMedia(media []mediaItem) error {
	c.uploads = make(map[string]bool, len(media))
	total := 0
	for _, item := range media {
		if !uploadID.MatchString(item.ID) || c.uploads[item.ID] {
			return errors.New("上传素材标识无效或重复。")
		}
		if !validRequiredText(item.Name, 80) || item.Favorite == nil {
			return errors.New("上传素材须有 1 至 80 个字符的非空名称和收藏状态。")
		}
		// 合法的地址只含 ASCII，长度包含每一项的 data URL 前缀。
		total += len(item.Src)
		if total > maxMediaLength {
			return errors.New("上传素材地址总长度不能超过 700000 个字符。")
		}
		if !validMediaSource(item.Src) {
			return errors.New("上传素材须为标准 Base64 编码的 WebP 数据地址。")
		}
		c.uploads[item.ID] = true
	}
	return nil
}

func validMediaSource(src string) bool {
	data, ok := strings.CutPrefix(src, "data:image/webp;base64,")
	// Go 的严格解码仍会忽略回车和换行，前端不允许这两种字符。
	if !ok || data == "" || strings.ContainsAny(data, "\r\n") {
		return false
	}
	_, err := base64.StdEncoding.Strict().DecodeString(data)
	return err == nil
}

func (c *designCheck) resolvesAsset(key string) bool {
	// 与 isAsset 一致：保留前缀不区分大小写，上传 ID 本身须精确匹配。
	return !uploadPrefix.MatchString(key) || c.uploads[key]
}

// 令牌按项目登记，数值范围与对应的直接样式一致。间距共用 padding 和 gap 的取值规则。
func (c *designCheck) validateStyleTokens(tokens []styleToken) error {
	c.tokens = make(map[string]string, len(tokens))
	names := make(map[string]bool, len(tokens))
	for _, token := range tokens {
		name := trimDesignText(token.Name)
		if !variantKey.MatchString(token.ID) || c.tokens[token.ID] != "" || !validRequiredText(token.Name, 32) || names[name] {
			return errors.New("样式令牌的标识或名称无效或重复。")
		}
		if !validTokenValue(token.Kind, token.Value) {
			return errors.New("样式令牌的值与类型不符或超出范围。")
		}
		c.tokens[token.ID], names[name] = token.Kind, true
	}
	return nil
}

func (c *designCheck) validTokenRefs(refs []tokenRef) bool {
	seen := make(map[string]bool, len(refs))
	for _, ref := range refs {
		kind := ref.Field
		switch ref.Field {
		case "color", "background", "borderColor":
			kind = "color"
		case "padding", "gap":
			kind = "spacing"
		case "marginTop", "marginRight", "marginBottom", "marginLeft":
			kind = "margin"
		case "radiusTopLeft", "radiusTopRight", "radiusBottomLeft", "radiusBottomRight":
			kind = "radius"
		case "radius", "fontSize", "fontFamily", "weight", "lineHeight":
		default:
			return false
		}
		if seen[ref.Field] || c.tokens[ref.TokenID] != kind {
			return false
		}
		seen[ref.Field] = true
	}
	return true
}

func (c *designCheck) validateNodes(nodes []designNode, depth int, nestingBlocked bool) error {
	if depth > maxDesignDepth || len(nodes) > c.remaining {
		return errors.New("图层超过限制：每页最多 1000 层，项目最多 5000 层（旧版 1000 层），嵌套最多 10 层。")
	}
	c.remaining -= len(nodes)
	for i := range nodes {
		node := &nodes[i]
		if !c.register(node.ID) {
			return errors.New("页面和节点标识不能为空或重复。")
		}
		if !slices.Contains([]string{"section", "heading", "text", "image", "button", "form", "booking", "divider", "widget", "instance"}, node.Kind) ||
			node.Text == nil || node.Style == nil || node.Children == nil || node.Kind != "section" && len(node.Children) > 0 {
			return errors.New("设计节点结构无效，只有容器可以包含子节点。")
		}
		if utf8.RuneCountInString(node.Name) > 60 {
			return errors.New("图层名称最多 60 个字符。")
		}
		if node.TextRuns != nil && !validTextRuns(node.Kind, *node.Text, node.TextRuns) {
			return errors.New("局部文字样式无效，请检查图层类型、片段范围、变量边界和字体。")
		}
		if node.AllowNested != nil && (!node.Reusable || node.Kind != "section") {
			return errors.New("只有可复用容器可以设置是否允许嵌套实例。")
		}
		if node.Props != nil && !node.Reusable {
			return errors.New("只有可复用源图层可以定义组件属性。")
		}
		if !c.validTokenRefs(node.TokenRefs) {
			return errors.New("样式令牌引用须存在、类型匹配且字段不重复。")
		}
		if node.Kind == "instance" {
			if nestingBlocked {
				return errors.New("嵌套实例须由所有上级可复用容器明确允许。")
			}
			if node.Reusable || node.SourceID == nil || trimDesignText(*node.SourceID) == "" {
				return errors.New("关联实例须指定源图层，且不能作为可复用源。")
			}
			if node.CustomText != nil && utf8.RuneCountInString(*node.CustomText) > 500 {
				return errors.New("实例自定义文本最多 500 个字符。")
			}
			c.instances[*node.SourceID] = append(c.instances[*node.SourceID], node)
		} else if node.SourceID != nil || node.CustomText != nil || node.TextOverrides != nil || node.VariantID != nil || node.PropValues != nil {
			return errors.New("只有关联实例可以指定来源、变体、组件属性值或覆盖文案。")
		}
		if node.Variants != nil && (!node.Reusable || !validVariants(node.Variants)) {
			return errors.New("只有源组件可定义变体，名称、标识或外观样式无效。")
		}
		if node.Motion != nil && !node.Motion.valid(node.Kind) {
			return errors.New("请检查图层动效的触发方式、片段、时间与状态过渡。")
		}
		if node.Reusable {
			c.sources[node.ID] = node
		}
		if node.Kind != "section" && node.Hidden != nil {
			return errors.New("只有容器可以设置初始隐藏状态。")
		}
		if (node.Kind == "form") != (node.Form != nil) {
			return errors.New("表单节点必须配置表单，其他节点不得包含表单配置。")
		}
		if node.Form != nil {
			if err := node.Form.validate(); err != nil {
				return err
			}
		}
		if (node.Kind == "widget") != (node.Widget != nil) {
			return errors.New("互动组件必须包含组件配置，其他节点不得包含组件配置。")
		}
		if node.Widget != nil {
			if err := c.validateWidget(node.Widget); err != nil {
				return err
			}
		}
		if node.Asset != nil && (node.Kind != "image" || !validAsset(*node.Asset) || !c.resolvesAsset(*node.Asset)) {
			return errors.New("仅图片节点可引用有效的素材。")
		}
		if node.Href != nil && (node.Kind != "button" || !validHref(*node.Href)) {
			return errors.New("仅按钮节点可设置有效的链接。")
		}
		if node.ToggleTarget != nil && node.Kind != "button" {
			return errors.New("只有按钮可以设置显隐目标。")
		}
		if node.Steps != nil && node.Kind != "button" && node.Kind != "form" {
			return errors.New("只有按钮和表单可以设置交互步骤。")
		}
		if len(node.Steps) > 0 && ((node.Href != nil && *node.Href != "" && *node.Href != "#") ||
			(node.ToggleTarget != nil && *node.ToggleTarget != "")) {
			return errors.New("设置交互步骤后不能同时指定按钮链接或显隐目标。")
		}
		// 平板和手机分别继承桌面；即使背景被覆盖，原始引用也必须有效。
		for _, style := range []map[string]any{node.Style, node.Tablet, node.Mobile} {
			if !validStyle(style) {
				return errors.New("设计节点的桌面、平板或手机样式无效。")
			}
			if key, ok := style["backgroundImage"].(string); ok && !c.resolvesAsset(key) {
				return errors.New("背景图引用的上传素材不存在。")
			}
		}
		if len(node.Children) != 0 {
			blocked := nestingBlocked || node.Reusable && (node.AllowNested == nil || !*node.AllowNested)
			if err := c.validateNodes(node.Children, depth+1, blocked); err != nil {
				return err
			}
		}
	}
	return nil
}

// 一次遍历只统计真实图层（含实例占位），保留每个占位的引用，展开时再沿引用扣减预算。
type expansionScope struct {
	size   int
	nested []string
}

// 整页和被引用的源子树各自限定容器范围。先收集容器，允许动作指向后出现的兄弟节点。
func (c *designCheck) validateScope(roots []designNode) (expansionScope, error) {
	sections := make(map[string]bool)
	var triggers []*designNode
	var scope expansionScope
	var visit func([]designNode)
	visit = func(nodes []designNode) {
		scope.size += len(nodes)
		for i := range nodes {
			node := &nodes[i]
			if node.Kind == "section" {
				sections[node.ID] = true
				visit(node.Children)
			} else if node.Kind == "instance" {
				scope.nested = append(scope.nested, *node.SourceID)
			}
			if node.ToggleTarget != nil || len(node.Steps) != 0 {
				triggers = append(triggers, node)
			}
		}
	}
	visit(roots)
	for _, node := range triggers {
		if node.ToggleTarget != nil && *node.ToggleTarget != "" && !sections[*node.ToggleTarget] {
			return scope, errors.New("按钮的显隐目标须为本页容器。")
		}
		// 条件与跳转是否生效由预览时的状态决定，保存时必须校验全部步骤。
		for _, step := range node.Steps {
			if err := c.validateStep(step, sections); err != nil {
				return scope, err
			}
		}
	}
	return scope, nil
}

func (c *designCheck) validateStep(step flowStep, sections map[string]bool) error {
	if cond := step.Condition; cond != nil {
		if !sections[cond.SectionID] || (cond.State != "visible" && cond.State != "hidden") {
			return errors.New("交互条件须指定本页容器及其显示或隐藏状态。")
		}
	}
	switch step.Action {
	case "show", "hide", "toggle", "scroll", "refresh":
		if !sections[step.Target] {
			return errors.New("显隐、滚动或数据刷新动作的目标须为本页容器。")
		}
	case "navigate":
		if !c.pages[step.Target] {
			return errors.New("跳转目标须为本项目的页面标识。")
		}
	case "notice":
		if !validRequiredText(step.Target, 120) {
			return errors.New("提示内容不能为空且最多 120 个字符。")
		}
	default:
		return errors.New("交互动作类型无效。")
	}
	return nil
}

// 变体标识仅在源组件内唯一。样式复用通用取值规则，但不能改写布局或交互。
// 实例投影使用源动效。时间为整数毫秒，零延迟合法，缺少延迟则拒绝。
func (m *nodeMotion) valid(kind string) bool {
	if kind == "instance" || m.Trigger == "click" && kind != "button" ||
		!slices.Contains([]string{"enter", "scroll", "reenter", "scroll-pair", "hover", "click"}, m.Trigger) {
		return false
	}
	if m.Clips == nil || len(m.Clips) > maxMotionClips ||
		len(m.Clips) == 0 && (m.Transition == nil || m.Trigger != "enter") {
		return false
	}
	timing := func(ms, max float64, easing string) bool {
		return ms >= 80 && ms <= max && math.Trunc(ms) == ms &&
			slices.Contains([]string{"ease-out", "ease-in-out", "ease-in", "linear"}, easing)
	}
	for _, clip := range m.Clips {
		// 控制点限定在单位正方形内，保证缩放与透明度不会因过冲超出设计范围。
		if clip.Curve != nil && (len(clip.Curve) != 4 || slices.ContainsFunc(clip.Curve, func(v float64) bool {
			return v < 0 || v > 1
		})) {
			return false
		}
		if !slices.Contains([]string{"fade", "rise", "slide", "zoom", "pulse", "float"}, clip.Effect) ||
			!timing(clip.Duration, 3000, clip.Easing) || clip.Delay == nil ||
			*clip.Delay < 0 || *clip.Delay > 2000 || math.Trunc(*clip.Delay) != *clip.Delay {
			return false
		}
	}
	t := m.Transition
	return t == nil || timing(t.Duration, 1000, t.Easing) &&
		slices.Contains([]string{"inherit", "lift", "grow", "dim"}, t.Effect)
}

func validVariants(variants []componentVariant) bool {
	ids, names := make(map[string]bool), make(map[string]bool)
	for _, v := range variants {
		name := trimDesignText(v.Name)
		if !variantKey.MatchString(v.ID) || ids[v.ID] || !validRequiredText(v.Name, 32) || names[name] || len(v.Style) == 0 {
			return false
		}
		ids[v.ID], names[name] = true, true
		for key, value := range v.Style {
			switch key {
			case "background", "color", "borderColor", "borderWidth", "radius", "opacity", "shadow", "fontSize":
				if !validStyleValue(key, value) {
					return false
				}
			default:
				return false
			}
		}
	}
	return true
}

func (c *designCheck) validateInstances() error {
	scopes := make(map[string]expansionScope, len(c.instances))
	for id, instances := range c.instances {
		source := c.sources[id]
		if source == nil {
			return errors.New("关联实例须指向本项目的可复用源图层。")
		}
		scope, err := c.validateScope([]designNode{*source})
		if err != nil {
			return errors.New("被引用源图层的显隐目标、交互动作和条件只能引用源内部的容器。")
		}
		scopes[id] = scope
		for _, instance := range instances {
			if instance.VariantID == nil || *instance.VariantID == "" {
				continue
			}
			found := false
			for _, v := range source.Variants {
				if v.ID == *instance.VariantID {
					found = true
					break
				}
			}
			if !found {
				return errors.New("实例须引用所属源组件的变体。")
			}
		}
	}
	// 未被引用的源也必须保证属性定义有效。
	for id, source := range c.sources {
		if err := validateComponentOverrides(source, c.instances[id]); err != nil {
			return err
		}
	}
	return c.validateExpansion(scopes)
}

func (c *designCheck) validateExpansion(scopes map[string]expansionScope) error {
	// 每次进入源至少消耗一个根节点，因此即使多层重复引用，遍历次数也受全局预算限制。
	remaining := maxExpandedNodes
	var expand func(string, []string) error
	expand = func(id string, path []string) error {
		if slices.Contains(path, id) {
			return errors.New("关联实例不能循环引用源组件。")
		}
		if len(path) >= maxInstanceDepth {
			return errors.New("关联实例的源组件引用路径不能超过 5 层。")
		}
		scope := scopes[id]
		remaining -= scope.size
		if remaining < 0 {
			return errors.New("全项目的关联实例展开后不能超过 3000 个节点。")
		}
		path = append(path, id)
		for _, nested := range scope.nested {
			if err := expand(nested, path); err != nil {
				return err
			}
		}
		return nil
	}
	// 源内的真实实例自身也会渲染，与它随外层实例产生的副本分别计数。
	for id, instances := range c.instances {
		for range instances {
			if err := expand(id, nil); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateComponentOverrides(source *designNode, instances []*designNode) error {
	// 属性和旧文案覆盖共用真实图层索引，不沿实例引用进入另一个源。
	targets := make(map[string]string)
	if len(source.Props) > 0 || slices.ContainsFunc(instances, func(n *designNode) bool { return len(n.TextOverrides) > 0 }) {
		collectPropTargets(source, targets)
	}
	props := make(map[string]componentProp, len(source.Props))
	names := make(map[string]bool, len(source.Props))
	defined := make(map[string]bool, len(source.Props))
	for _, prop := range source.Props {
		name := trimDesignText(prop.Name)
		if !variantKey.MatchString(prop.ID) || props[prop.ID].ID != "" || !validRequiredText(prop.Name, 32) || names[name] {
			return errors.New("组件属性的标识或名称无效或重复。")
		}
		if defined[prop.TargetID] || prop.Kind == "" || targets[prop.TargetID] != prop.Kind ||
			prop.Kind == "visible" && prop.TargetID == source.ID {
			return errors.New("组件属性须指向源内可编辑的文案或子容器，且目标不能重复。")
		}
		props[prop.ID], names[name] = prop, true
		defined[prop.TargetID] = true
	}
	for _, instance := range instances {
		if len(instance.TextOverrides) == 0 && len(instance.PropValues) == 0 {
			continue
		}
		seen := make(map[string]bool)
		if instance.CustomText != nil && *instance.CustomText != "" {
			seen[source.ID] = true
		}
		for _, item := range instance.TextOverrides {
			if trimDesignText(item.ID) == "" || seen[item.ID] {
				return errors.New("同一实例的文案覆盖目标不能为空或重复。")
			}
			seen[item.ID] = true
			if !validRequiredText(item.Text, 500) {
				return errors.New("子层文案须为 1 至 500 个字符且不能全为空白，清空时请移除该项。")
			}
			if item.ID == source.ID || targets[item.ID] != "text" {
				return errors.New("文案覆盖目标须为源组件内可编辑的子层。删除、移出或更改该子层类型前，请先重置相关实例的文案覆盖。")
			}
		}
		for _, item := range instance.PropValues {
			prop, ok := props[item.ID]
			// 同一源每个目标只允许一个属性，按目标去重同时排除重复属性和旧覆盖冲突。
			if !ok || seen[prop.TargetID] {
				return errors.New("实例属性须属于对应源组件，不能重复或与已有文案覆盖冲突。")
			}
			seen[prop.TargetID] = true
			switch prop.Kind {
			case "text":
				value, _ := item.Value.(string)
				if !validRequiredText(value, 500) {
					return errors.New("实例文案属性须为 1 至 500 个字符且不能全为空白。")
				}
			case "visible":
				if _, ok := item.Value.(bool); !ok {
					return errors.New("实例显隐属性须为布尔值。")
				}
			}
		}
	}
	return nil
}

func collectPropTargets(node *designNode, targets map[string]string) {
	switch node.Kind {
	case "section":
		targets[node.ID] = "visible"
		for i := range node.Children {
			collectPropTargets(&node.Children[i], targets)
		}
	case "heading", "text", "button", "image", "form", "widget":
		targets[node.ID] = "text"
	}
}

func (c *designCheck) validateWidget(widget *widgetConfig) error {
	if !slices.Contains([]string{"tabs", "accordion", "carousel", "chart", "table"}, widget.Kind) {
		return errors.New("互动组件类型无效。")
	}
	// 仅分页数据组件放宽存储行数；单页渲染量仍不超过普通组件的条目上限。
	limit := maxWidgetItems
	if data := widget.Dataset; data != nil {
		if data.Feed != nil && !publicFeed.MatchString(*data.Feed) {
			return errors.New("公开数据源标识无效。")
		}
		if (widget.Kind != "table" && widget.Kind != "chart") ||
			!validRequiredText(data.Label, 32) || !validRequiredText(data.Value, 32) ||
			strings.IndexFunc(data.Label+data.Value, unicode.IsControl) >= 0 || data.Label == data.Value ||
			data.PageSize < 1 || data.PageSize > maxWidgetItems || data.Searchable == nil || data.Sortable == nil {
			return errors.New("数据集列名或分页配置无效。")
		}
		limit = maxDatasetRows
	}
	if len(widget.Items) < 1 || len(widget.Items) > limit {
		return errors.New("互动组件条目数量无效。")
	}
	for _, item := range widget.Items {
		if !validRequiredText(item.Label, 60) {
			return errors.New("组件条目名称不能为空且最多 60 个字符。")
		}
		if item.Value == nil || utf8.RuneCountInString(*item.Value) > 500 {
			return errors.New("组件条目值须为不超过 500 个字符的字符串。")
		}
		if widget.Kind == "chart" && !chartValue.MatchString(*item.Value) {
			return errors.New("图表数值须为 1 至 7 位半角数字。")
		}
		if item.Asset != nil && (!validAsset(*item.Asset) || !c.resolvesAsset(*item.Asset)) {
			return errors.New("组件条目引用的素材无效。")
		}
	}
	return nil
}

func (form *formConfig) validate() error {
	if r := form.Records; r != nil {
		if !validRequiredText(r.Name, 40) || strings.IndexFunc(r.Name, unicode.IsControl) >= 0 ||
			(r.Access != "staff" && r.Access != "owner") || (r.Workflow != "receipt" && r.Workflow != "review") {
			return errors.New("表单记录集名称、读取权限或处理流程无效。")
		}
	}
	if len(form.Fields) < 1 || len(form.Fields) > maxFormFields {
		return errors.New("表单须包含 1 至 8 个字段。")
	}
	if !validRequiredText(form.Submit, 20) || !validRequiredText(form.Success, 200) {
		return errors.New("提交按钮文案和成功提示不能为空，分别最多 20 和 200 个字符。")
	}
	ids := make(map[string]bool, len(form.Fields))
	for _, field := range form.Fields {
		if trimDesignText(field.ID) == "" || ids[field.ID] {
			return errors.New("同一表单内的字段标识不能为空或重复。")
		}
		ids[field.ID] = true
		if !validRequiredText(field.Label, 40) {
			return errors.New("表单字段名称不能为空且最多 40 个字符。")
		}
		if !slices.Contains([]string{"text", "email", "textarea"}, field.Kind) || field.Required == nil {
			return errors.New("请设置有效的表单字段类型和必填标记。")
		}
	}
	return nil
}

func validRequiredText(value string, limit int) bool {
	return trimDesignText(value) != "" && utf8.RuneCountInString(value) <= limit
}

var (
	uploadPrefix = regexp.MustCompile(`(?i)^upload-`)
	uploadID     = regexp.MustCompile(`^upload-[a-f0-9-]{36}$`)
	chartValue   = regexp.MustCompile(`^[0-9]{1,7}$`)
	publicFeed   = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)
	variableKey  = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,31}$`)
	assetKey     = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]*$`)
	hexColor     = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	variantKey   = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
	unsafeHref   = regexp.MustCompile(`[\p{Z}\p{Cc}\x{FEFF}<>"'\\]|%0[aAdD]`)
	pageHref     = regexp.MustCompile(`^#[\p{L}\p{N}_.~-]+$`)
	mailHref     = regexp.MustCompile(`^(?i:mailto):[\w.+-]+@[\w-]+(\.[\w-]+)+(\?[^#]*)?$`)
	ipv4Number   = regexp.MustCompile(`^([0-9]+|0[xX][0-9a-fA-F]*)$`)
)

func validAsset(key string) bool {
	// 前端通过本地素材表查找键，不允许命中 Object.prototype 的属性。
	switch key {
	case "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf":
		return false
	}
	return assetKey.MatchString(key)
}

func validHref(href string) bool {
	if href == "" || href == "#" {
		return true
	}
	// 同 engine.ts：先检查原文，避免 URL 解析器自动修正控制字符和反斜杠。
	if unsafeHref.MatchString(href) {
		return false
	}
	switch href[0] {
	case '#':
		return pageHref.MatchString(href)
	case '/':
		return !strings.HasPrefix(href, "//")
	}
	if mailHref.MatchString(href) {
		return true
	}
	scheme, authority, ok := strings.Cut(href, "://")
	if !ok || strings.ToLower(scheme) != "https" {
		return false
	}
	// 浏览器允许路径出现单独的百分号，只对主机和端口做结构检查。
	if i := strings.IndexAny(authority, "/?#"); i >= 0 {
		authority = authority[:i]
	}
	// 浏览器会解码域名中的百分号转义，但不允许由此改变主机边界、端口或 IPv6 地址。
	if strings.Contains(authority, "%") {
		rawHost, port, _ := strings.Cut(authority, ":")
		host, err := url.PathUnescape(rawHost)
		if err != nil || !utf8.ValidString(host) || strings.ContainsAny(host, "%:/?#@[]") || strings.Contains(port, "%") {
			return false
		}
		authority = host + authority[len(rawHost):]
	}
	u, err := url.Parse("https://" + authority)
	if err != nil || u.Hostname() == "" || u.User != nil {
		return false
	}
	if port := u.Port(); port != "" {
		if _, err := strconv.ParseUint(port, 10, 16); err != nil {
			return false
		}
	}
	if strings.HasPrefix(u.Host, "[") {
		addr, err := netip.ParseAddr(u.Hostname())
		return err == nil && addr.Is6() && addr.Zone() == ""
	}
	return validDomainOrIPv4(u.Hostname())
}

// 浏览器把末段为数字的主机当作 IPv4 而非普通域名。缩写形式的末段可占剩余字节。
func validDomainOrIPv4(host string) bool {
	parts := strings.Split(strings.TrimSuffix(host, "."), ".")
	if !ipv4Number.MatchString(parts[len(parts)-1]) {
		return true
	}
	if len(parts) > 4 {
		return false
	}
	for i, part := range parts {
		if !ipv4Number.MatchString(part) {
			return false
		}
		if part == "0x" || part == "0X" {
			continue
		}
		bits := 8
		if i == len(parts)-1 {
			bits = 32 - 8*i
		}
		if _, err := strconv.ParseUint(part, 0, bits); err != nil {
			return false
		}
	}
	return true
}

func validStyle(style map[string]any) bool {
	for key, value := range style {
		if !validStyleValue(key, value) {
			return false
		}
	}
	return true
}

// 附加色标按数组整体覆盖，允许空数组关闭继承及同位置硬边，不接受原始 CSS。
func validGradientStops(value any) bool {
	stops, ok := value.([]any)
	if !ok || len(stops) > maxGradientStops {
		return false
	}
	previous := 0.0
	for _, item := range stops {
		stop, ok := item.(map[string]any)
		if !ok || len(stop) != 2 || !validStyleValue("color", stop["color"]) {
			return false
		}
		position, ok := stop["position"].(float64)
		if !ok || !(position >= previous && position <= 100) {
			return false
		}
		previous = position
	}
	return true
}

func validShadowLayers(value any) bool {
	layers, ok := value.([]any)
	if !ok || len(layers) > maxShadowLayers {
		return false
	}
	inRange := func(value any, min, max float64) bool {
		n, ok := value.(float64)
		return ok && n >= min && n <= max
	}
	for _, item := range layers {
		layer, ok := item.(map[string]any)
		if !ok || len(layer) != 7 {
			return false
		}
		_, inset := layer["inset"].(bool)
		if !inset || !validStyleValue("color", layer["color"]) || !validStyleValue("opacity", layer["opacity"]) ||
			!inRange(layer["x"], -200, 200) || !inRange(layer["y"], -200, 200) ||
			!inRange(layer["blur"], 0, 120) || !inRange(layer["spread"], -100, 100) {
			return false
		}
	}
	return true
}

func validStyleValue(key string, value any) bool {
	s, isString := value.(string)
	n, number := value.(float64)
	integer := number && n >= 0 && math.Trunc(n) == n
	switch key {
	case "imageFit":
		return s == "cover" || s == "contain" || s == "fill"
	case "imageFocusX", "imageFocusY":
		return number && n >= 0 && n <= 100
	case "imageZoom":
		return number && n >= 100 && n <= 400
	case "shapeMask":
		return s == "none" || s == "circle" || s == "ellipse" || s == "rounded" || s == "diamond" || s == "polygon"
	case "shapeRadius":
		return number && n >= 0 && n <= 50
	case "shapePoints":
		return validShapePoints(value)
	case "direction":
		return s == "row" || s == "column"
	case "align", "self":
		return s == "start" || s == "center" || s == "end" || s == "stretch" || (key == "self" && s == "auto")
	case "justify":
		return s == "start" || s == "center" || s == "end" || s == "space-between"
	case "textAlign":
		return s == "left" || s == "center" || s == "right"
	case "buttonMode":
		return s == "normal" || s == "toggle" || s == "selected" || s == "disabled"
	case "color", "background", "borderColor", "hoverBackground", "hoverColor", "selectedBackground", "selectedColor", "disabledBackground", "disabledColor":
		return hexColor.MatchString(s)
	case "gradientStops":
		return validGradientStops(value)
	case "gradientOpacity", "overlayOpacity", "overlayEndOpacity", "overlayX", "overlayY", "overlayEndX", "overlayEndY":
		return number && n >= 0 && n <= 100
	case "gradientEnd", "gradientMiddle", "gradientStart", "overlayColor", "overlayEnd":
		return isString && (s == "" || hexColor.MatchString(s))
	case "overlayType":
		return s == "linear" || s == "radial" || s == "solid" || s == "mesh"
	case "gradientType", "mask":
		return s == "linear" || s == "radial" || (key == "mask" && s == "none")
	case "blendMode", "backgroundBlendMode":
		switch s {
		case "normal", "multiply", "screen", "overlay", "darken", "lighten", "soft-light", "difference":
			return true
		}
		return false
	case "fontStyle":
		return s == "normal" || s == "italic"
	case "textDecoration":
		return s == "none" || s == "underline" || s == "line-through"
	case "textTransform":
		return s == "none" || s == "uppercase" || s == "lowercase" || s == "capitalize"
	case "letterSpacing":
		return number && n >= -5 && n <= 32
	case "wordSpacing":
		return number && n >= 0 && n <= 64
	case "saturation":
		return number && n >= 0 && n <= 300
	case "shadows":
		return validShadowLayers(value)
	case "position":
		return s == "flow" || s == "absolute" || s == "sticky"
	case "widthMode", "heightMode":
		return s == "fixed" || s == "hug" || s == "fill" ||
			(key == "widthMode" && s == "percent") || (key == "heightMode" && s == "auto")
	case "widthPx", "heightPx":
		return number && n >= 1 && n <= 3200
	case "rotation":
		return number && n >= -360 && n <= 360
	case "originX", "originY":
		return number && n >= 0 && n <= 100
	case "aspectRatio":
		// 0 在断点上显式取消继承的首选比例，不等同于缺省。
		return number && (n == 0 || n >= 0.01 && n <= 100)
	case "resizeAnchor":
		return s == "auto" || s == "center" || s == "left" || s == "right" || s == "top" || s == "bottom" ||
			s == "top-left" || s == "top-right" || s == "bottom-left" || s == "bottom-right"
	case "marginTop", "marginRight", "marginBottom", "marginLeft", "stickyTop":
		return integer && n <= 320
	// 列数随断点变化，暂时不可见的轨道仍保留比例。只接收数值，不能传入 CSS 表达式。
	case "track1", "track2", "track3", "track4", "track5", "track6":
		return integer && n >= 1 && n <= 100
	case "fontFamily":
		return s == "sans" || s == "serif" || s == "mono" || s == "kai" || s == "fangsong"
	case "hover":
		return s == "none" || s == "lift" || s == "grow" || s == "dim"
	case "x", "opacity", "gradientStop", "gradientX", "gradientY", "maskStart", "grayscale":
		return number && n >= 0 && n <= 100
	case "y", "freeX", "freeY":
		return number && n >= 0 && n <= 3200
	case "lineHeight":
		return number && n >= 1 && n <= 3
	case "gradientAngle", "maskAngle", "overlayAngle":
		return number && n >= 0 && n <= 360
	case "blur", "filterBlur":
		return number && n >= 0 && n <= 32
	case "columns":
		return integer && n <= 6
	// 跨列保留原值；当前断点的父列数可能更少，由画布按实际列数收窄。
	case "columnSpan":
		return integer && n >= 1 && n <= 6
	case "rowSpan":
		return integer && n >= 1 && n <= 12
	case "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor":
		return isString && hexColor.MatchString(s)
	case "borderTopStyle", "borderRightStyle", "borderBottomStyle", "borderLeftStyle":
		return s == "solid" || s == "dashed" || s == "dotted" || s == "double"
	case "hueRotate":
		return number && n >= -180 && n <= 180
	case "sepia", "invert":
		return number && n >= 0 && n <= 100
	case "borderWidth", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth":
		return integer && n <= 12
	case "wrap", "freeLayout", "lockAspect":
		_, ok := value.(bool)
		return ok
	case "paddingTop", "paddingRight", "paddingBottom", "paddingLeft":
		return integer && n <= 160
	case "rowGap", "columnGap":
		return integer && n <= 120
	case "grow":
		return integer && n <= 10
	case "maxWidth":
		return integer && n <= 2560
	case "zIndex":
		return integer && n <= 99
	case "shadow":
		return s == "none" || s == "sm" || s == "md"
	case "backgroundImage":
		return validAsset(s)
	case "weight":
		return n == 400 || n == 500 || n == 600 || n == 700
	case "gap", "padding", "radius", "radiusTopLeft", "radiusTopRight", "radiusBottomLeft", "radiusBottomRight",
		"brightness", "contrast":
		return number && n >= 0 && n <= 200
	case "fontSize":
		return number && n >= 10 && n <= 128
	case "minHeight":
		return number && n >= 0 && n <= 1600
	case "width":
		return number && n >= 1 && n <= 100
	default:
		return false
	}
}
