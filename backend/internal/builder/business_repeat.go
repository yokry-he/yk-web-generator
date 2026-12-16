package builder

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const (
	maxBusinessRows    = 100
	maxBusinessQueries = 16
)

var (
	businessQueryKey  = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`)
	businessColumn    = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]{0,63}$`)
	businessCents     = regexp.MustCompile(`^-?[0-9]{1,20}$`)
	errBusinessRepeat = errors.New("业务列表配置无效")
	errBusinessBudget = errors.New("业务列表超出页面展开上限")
)

type businessField struct {
	Column string
	Format string
}
type businessRepeat struct {
	QueryID string
	Fields  map[string]businessField
}

// 允许列表仅包含插值文案和注册表支持的图片。链接、布局、事件和表达式没有数据入口。
func businessFieldAllowed(property string, schema PropertySchema) bool {
	if schema.Kind == PropertyAsset {
		return len(schema.Kinds) == 1 && schema.Kinds[0] == "image"
	}
	if schema.Kind != PropertyText {
		return false
	}
	switch property {
	case "text", "heading", "eyebrow", "title", "label", "alt", "avatarAlt", "imageAlt", "posterAlt", "brand", "copyright", "name", "role", "summary", "outcome", "message":
		return true
	}
	return false
}

func repeatObject(raw []byte) (map[string]json.RawMessage, error) {
	if rejectDuplicateTopLevelJSONKeys(raw) != nil {
		return nil, errBusinessRepeat
	}
	var object map[string]json.RawMessage
	if json.Unmarshal(raw, &object) != nil {
		return nil, errBusinessRepeat
	}
	return object, nil
}

func checkedRepeat(n *Node, def checkedProjectDefinition) (*businessRepeat, error) {
	raw, exists := n.Props["repeat"]
	if !exists || raw == "" {
		return nil, nil
	}
	source, ok := raw.(string)
	if !ok || len(source) > 16384 {
		return nil, errBusinessRepeat
	}
	root, err := repeatObject([]byte(source))
	if err != nil || len(root) != 2 {
		return nil, errBusinessRepeat
	}
	config := &businessRepeat{Fields: map[string]businessField{}}
	if json.Unmarshal(root["queryId"], &config.QueryID) != nil || !businessQueryKey.MatchString(config.QueryID) {
		return nil, errBusinessRepeat
	}
	fields, err := repeatObject(root["fields"])
	if err != nil || len(fields) == 0 || len(fields) > maxProjectFields {
		return nil, errBusinessRepeat
	}
	for key, data := range fields {
		pair, err := repeatObject(data)
		schema, ok := def.businessFields[key]
		var field businessField
		if !ok || err != nil || len(pair) != 2 || json.Unmarshal(pair["column"], &field.Column) != nil || !businessColumn.MatchString(field.Column) || json.Unmarshal(pair["format"], &field.Format) != nil || !(field.Format == "text" || field.Format == "cnyCents" && schema.Kind == PropertyText) {
			return nil, errBusinessRepeat
		}
		config.Fields[key] = field
	}
	return config, nil
}

type businessPlan struct {
	configs     map[*Node]*businessRepeat
	definitions map[string]checkedProjectDefinition
	columns     map[string]map[string]bool
	ids         map[string]bool
}

// 在访问外部服务前收集所有引用。零行结果也必须校验映射中的列和目标字段。
func planBusinessLists(document Document, registry *Registry) (businessPlan, error) {
	plan := businessPlan{
		configs: make(map[*Node]*businessRepeat), definitions: make(map[string]checkedProjectDefinition),
		columns: make(map[string]map[string]bool), ids: make(map[string]bool),
	}
	collectStaticDefinitions := registry != nil
	var pending []*Node
	for _, page := range document.Pages {
		pending = append(pending, page.Root)
	}
	for len(pending) > 0 {
		n := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		if n == nil || plan.ids[n.ID] || len(plan.ids) >= MaxCloneNodes {
			return plan, errBusinessBudget
		}
		plan.ids[n.ID] = true
		raw, hasRepeat := n.Props["repeat"]
		if n.ComponentType == projectInstanceType && (collectStaticDefinitions || hasRepeat && raw != "") {
			if registry == nil {
				registry = PersonalSiteRegistry()
			}
			id, _ := n.Props["definitionId"].(string)
			def, ok := plan.definitions[id]
			if !ok {
				var err error
				def, err = checkProjectDefinition(document.ProjectComponents[id], registry)
				if err != nil {
					return plan, err
				}
				plan.definitions[id] = def
			}
			config, err := checkedRepeat(n, def)
			if err != nil {
				return plan, err
			}
			if config != nil {
				plan.configs[n] = config
				if plan.columns[config.QueryID] == nil {
					if len(plan.columns) >= maxBusinessQueries {
						return plan, errors.New("每个文档最多使用十六个业务查询")
					}
					plan.columns[config.QueryID] = map[string]bool{}
				}
				for _, field := range config.Fields {
					plan.columns[config.QueryID][field.Column] = true
				}
			}
		}
		for _, group := range n.Children {
			pending = append(pending, group...)
		}
	}
	return plan, nil
}

// BusinessQueryColumns 返回独立的查询标识与有序列名，供发布权限和查询契约校验。
func BusinessQueryColumns(document Document) (map[string][]string, error) {
	plan, err := planBusinessLists(document, nil)
	if err != nil {
		return nil, err
	}
	result := make(map[string][]string, len(plan.columns))
	for id, columns := range plan.columns {
		result[id] = slices.Sorted(maps.Keys(columns))
	}
	return result, nil
}
func BusinessQueryIDs(document Document) ([]string, error) {
	columns, err := BusinessQueryColumns(document)
	if err != nil {
		return nil, err
	}
	return slices.Sorted(maps.Keys(columns)), nil
}

// 直接按十进制字符串移动小数点，保留 BIGINT 在浏览器安全整数以外的精度。
func formatBusinessCents(raw string) (string, error) {
	if !businessCents.MatchString(raw) {
		return "", errors.New("价格字段必须为整数分")
	}
	digits := strings.TrimLeft(strings.TrimPrefix(raw, "-"), "0")
	sign := ""
	if strings.HasPrefix(raw, "-") && digits != "" {
		sign = "-"
	}
	if len(digits) < 3 {
		digits = strings.Repeat("0", 3-len(digits)) + digits
	}
	return "¥" + sign + digits[:len(digits)-2] + "." + digits[len(digits)-2:], nil
}

func businessRowValues(base map[string]string, row map[string]string, config *businessRepeat, def checkedProjectDefinition, registry *Registry) (string, error) {
	values := maps.Clone(base)
	for key, field := range config.Fields {
		value, ok := row[field.Column]
		if !ok {
			return "", errors.New("业务查询未返回所需的列")
		}
		if field.Format == "cnyCents" {
			var err error
			value, err = formatBusinessCents(value)
			if err != nil {
				return "", err
			}
		}
		if !propertyValueMatches(def.businessFields[key], value, registry) {
			return "", errors.New("业务字段与组件属性不匹配")
		}
		values[key] = value
	}
	var encoded strings.Builder
	encoder := json.NewEncoder(&encoded)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(values); err != nil {
		return "", err
	}
	result := projectJSSeparators.Replace(strings.TrimSuffix(encoded.String(), "\n"))
	if !propertyValueMatches(PropertySchema{Kind: PropertyText, Required: true, MaxLength: 262144}, result) {
		return "", errors.New("业务行超出组件实例的属性覆盖上限")
	}
	return result, nil
}

type businessProjection struct {
	plan         businessPlan
	registry     *Registry
	templates    ProjectComponents
	rows         map[string][]map[string]string
	nodes, bytes int
}

func (p *businessProjection) charge(nodes, bytes int) error {
	p.nodes += nodes
	p.bytes += bytes
	if p.nodes > MaxCloneNodes || p.bytes > maxExpandedProjectBytes {
		return errBusinessBudget
	}
	return nil
}

// 普通节点只计自身的 JSON 和子节点之间的逗号，以支持几千层的页面树。
func (p *businessProjection) chargeParent(n *Node) error {
	shallow := *n
	shallow.Children = make(map[string][]*Node, len(n.Children))
	separators := 0
	for slot, group := range n.Children {
		shallow.Children[slot] = []*Node{}
		if len(group) > 0 {
			separators += len(group) - 1
		}
	}
	encoded, err := json.Marshal(shallow)
	if err != nil {
		return err
	}
	return p.charge(1, len(encoded)+separators)
}

// 同一组件可以重复使用多个大属性或带转义字符的 ID，按实际渲染子树计费。
// 临时子树的节点数已由定义校验限制为 128，且同一时刻只测量一条记录。
func (p *businessProjection) chargeInstance(n *Node, id string) error {
	def := p.plan.definitions[id]
	if p.nodes+def.nodeCount > MaxCloneNodes || len(n.ID)*def.nodeCount > maxExpandedProjectBytes {
		return errBusinessBudget
	}
	expanded, err := expandProjectInstance(n, p.templates[id])
	if err != nil {
		return err
	}
	encoded, err := json.Marshal(expanded)
	if err != nil {
		return err
	}
	return p.charge(def.nodeCount, len(encoded))
}

func (p *businessProjection) instances(n *Node) ([]*Node, error) {
	id, _ := n.Props["definitionId"].(string)
	config := p.plan.configs[n]
	if config == nil {
		return []*Node{n}, p.chargeInstance(n, id)
	}
	records, ok := p.rows[config.QueryID]
	if !ok {
		return nil, errors.New("业务查询未执行")
	}
	if len(records) > maxBusinessRows {
		return nil, errBusinessBudget
	}
	base, err := projectOverrides(n.Props["values"])
	if err != nil {
		return nil, err
	}
	result := make([]*Node, 0, len(records))
	for i, row := range records {
		// 访客的节点标识只使用实例和访问期序号，避免公开未映射的行主键。
		key := "repeat:" + strconv.Itoa(len(n.ID)) + ":" + n.ID + ":" + strconv.Itoa(i)
		if p.plan.ids[key] {
			return nil, errors.New("业务列表生成的节点标识发生冲突")
		}
		p.plan.ids[key] = true
		values, err := businessRowValues(base, row, config, p.plan.definitions[id], p.registry)
		if err != nil {
			return nil, err
		}
		clone, err := cloneNodeTreeAllocated(n)
		if err != nil {
			return nil, err
		}
		clone.ID = key
		clone.Props["values"] = values
		delete(clone.Props, "repeat")
		if err := p.chargeInstance(clone, id); err != nil {
			return nil, err
		}
		result = append(result, clone)
	}
	return result, nil
}

// MaterializeBusinessLists 在独立副本上把每条数据转成普通实例。数据库 NULL 由执行器
// 以空字符串传递，仅允许写入可选文案；必填文案、图片、价格或缺少列均使整个投影失败。
func MaterializeBusinessLists(document Document, rows map[string][]map[string]string) (Document, error) {
	owned, err := CloneDocument(document)
	if err != nil {
		return Document{}, err
	}
	registry := PersonalSiteRegistry()
	plan, err := planBusinessLists(owned, registry)
	if err != nil {
		return Document{}, err
	}
	if len(plan.configs) == 0 {
		return owned, nil
	}
	if err = validInput(owned, registry, "业务列表文档"); err != nil {
		return Document{}, err
	}
	projection := businessProjection{plan: plan, registry: registry, templates: owned.ProjectComponents, rows: rows}
	pending := make([]*Node, 0, len(owned.Pages))
	for _, page := range owned.Pages {
		pending = append(pending, page.Root)
	}
	for len(pending) > 0 {
		parent := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		for slot, group := range parent.Children {
			output := make([]*Node, 0, len(group))
			for _, n := range group {
				if n.ComponentType != projectInstanceType {
					output = append(output, n)
					pending = append(pending, n)
					continue
				}
				instances, err := projection.instances(n)
				if err != nil {
					return Document{}, err
				}
				output = append(output, instances...)
			}
			parent.Children[slot] = output
		}
		if err := projection.chargeParent(parent); err != nil {
			return Document{}, err
		}
	}
	owned.businessMaterialized = true
	if err := validVisitorInput(owned, registry); err != nil {
		return Document{}, fmt.Errorf("业务列表展开失败: %w", err)
	}
	return owned, nil
}
