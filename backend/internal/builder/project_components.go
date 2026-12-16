package builder

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"reflect"
	"regexp"
	"slices"
	"strings"
)

const (
	projectInstanceType     = "project.instance"
	maxProjectDefinitions   = 64
	maxProjectFields        = 32
	maxProjectNodes         = 128
	maxExpandedProjectBytes = 10 << 20
)

type ProjectComponents map[string]ProjectComponent

type ProjectComponent struct {
	Name   string         `json:"name"`
	Root   *Node          `json:"root"`
	Fields []ProjectField `json:"fields"`
}

type ProjectField struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	NodeID   string `json:"nodeId"`
	Property string `json:"property"`
}

func (d *ProjectComponents) UnmarshalJSON(data []byte) error {
	if err := rejectDuplicateTopLevelJSONKeys(data); err != nil {
		return err
	}
	type wire ProjectComponents
	var definitions wire
	if err := unmarshalJSONUseNumber(data, &definitions); err != nil {
		return err
	}
	*d = ProjectComponents(definitions)
	return nil
}

func (d *ProjectComponent) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "project component", "name", "root", "fields"); err != nil {
		return err
	}
	if err := rejectDuplicateTopLevelJSONKeys(data); err != nil {
		return err
	}
	type wire ProjectComponent
	var definition wire
	if err := unmarshalJSONUseNumber(data, &definition); err != nil {
		return err
	}
	*d = ProjectComponent(definition)
	return nil
}

func (f *ProjectField) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "project component field", "key", "label", "nodeId", "property"); err != nil {
		return err
	}
	if err := rejectDuplicateTopLevelJSONKeys(data); err != nil {
		return err
	}
	type wire ProjectField
	var field wire
	if err := unmarshalJSONUseNumber(data, &field); err != nil {
		return err
	}
	*f = ProjectField(field)
	return nil
}

func (state *clonePreflight) projectComponent(def ProjectComponent, path *clonePath) error {
	fields := path.field("fields")
	if err := state.consumeValues(len(def.Fields), fields); err != nil {
		return err
	}
	if err := state.claimSlice(reflect.ValueOf(def.Fields), fields); err != nil {
		return err
	}
	return state.nodeTree(def.Root, path.field("root"))
}

func cloneProjectComponentAllocated(def ProjectComponent) (ProjectComponent, error) {
	var err error
	def.Root, err = cloneNodeTreeAllocated(def.Root)
	def.Fields = cloneSlice(def.Fields)
	return def, err
}

var projectKeyPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,63}$`)

func validProjectKey(key string) bool {
	return projectKeyPattern.MatchString(key) && key != "constructor" && key != "prototype"
}

type checkedProjectDefinition struct {
	rootType             string
	fields               map[string]PropertySchema
	businessFields       map[string]PropertySchema
	nodeCount, byteCount int
}

type projectValidation struct {
	businessQueries                      map[string]bool
	definitions                          map[string]checkedProjectDefinition
	instances, addedNodes, expandedBytes int
}

// 字段只引用定义内部的节点。不同定义和草稿页面各自拥有独立的节点 ID 空间。
func validateProjectDefinitions(defs ProjectComponents, r *Registry, known map[string]bool, errs *[]ValidationError) *projectValidation {
	result := &projectValidation{businessQueries: make(map[string]bool), definitions: make(map[string]checkedProjectDefinition)}
	if len(defs) > maxProjectDefinitions {
		addErr(errs, "project_components_limit", "projectComponents", "Too many project components.")
		return result
	}
	for _, id := range slices.Sorted(maps.Keys(defs)) {
		path := "projectComponents." + id
		checked, err := checkProjectDefinition(defs[id], r)
		if err != nil || !validProjectKey(id) || !known[projectInstanceType] {
			addErr(errs, "project_component_invalid", path, "Invalid project component definition.")
			continue
		}
		validateNodeTree(defs[id].Root, path+".root", r, known, map[string]bool{}, nil, false, errs)
		result.definitions[id] = checked
	}
	return result
}

func checkProjectDefinition(def ProjectComponent, r *Registry) (checkedProjectDefinition, error) {
	result := checkedProjectDefinition{fields: map[string]PropertySchema{}, businessFields: map[string]PropertySchema{}}
	labelSchema := PropertySchema{Kind: PropertyText, Required: true, MaxLength: 80}
	if !propertyValueMatches(labelSchema, def.Name) || def.Root == nil || def.Root.Kind == NodePageRoot || def.Fields == nil || len(def.Fields) > maxProjectFields {
		return result, fmt.Errorf("invalid project component")
	}
	nodes := map[string]*Node{}
	stack := []*Node{def.Root}
	for len(stack) > 0 {
		n := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if n == nil || nodes[n.ID] != nil || len(nodes) >= maxProjectNodes || n.ComponentType == projectInstanceType || n.Kind == NodePageRoot {
			return result, fmt.Errorf("invalid definition subtree")
		}
		nodes[n.ID] = n
		for _, children := range n.Children {
			stack = append(stack, children...)
		}
	}
	targets := map[[2]string]bool{}
	for _, f := range def.Fields {
		n := nodes[f.NodeID]
		pair := [2]string{f.NodeID, f.Property}
		if n == nil || targets[pair] || !validProjectKey(f.Key) || !propertyValueMatches(labelSchema, f.Label) {
			return result, fmt.Errorf("invalid exposed field")
		}
		if _, ok := result.fields[f.Key]; ok {
			return result, fmt.Errorf("duplicate exposed key")
		}
		descriptor, _ := r.Get(n.ComponentType, n.ComponentVersion)
		schema := descriptor.PropertySchemas[f.Property]
		if _, ok := n.Props[f.Property].(string); !ok || (schema.Kind != PropertyText && schema.Kind != PropertyAsset && schema.Kind != PropertyEnum) {
			return result, fmt.Errorf("unsupported exposed property")
		}
		result.fields[f.Key] = schema
		if businessFieldAllowed(f.Property, schema) {
			result.businessFields[f.Key] = schema
		}
		targets[pair] = true
	}
	// 定义可能来自 Go 调用方。在测量序列化大小前先拒绝循环及自定义 Marshaler。
	state := newClonePreflight()
	if err := state.projectComponent(def, rootClonePath("definition")); err != nil {
		return result, err
	}
	if err := state.finalizeSlices(); err != nil {
		return result, err
	}
	raw, err := json.Marshal(def.Root)
	if err != nil {
		return result, err
	}
	result.rootType, result.nodeCount, result.byteCount = def.Root.ComponentType, len(nodes), len(raw)
	return result, nil
}

// 使用原属性 schema 校验字符串覆盖值。显式 null 不得被 Go 解码为合法空字符串。
func projectOverrides(raw any) (map[string]string, error) {
	value, ok := raw.(string)
	if !ok || len(value) > 4*262144 {
		return nil, fmt.Errorf("invalid project overrides")
	}
	decoder := json.NewDecoder(strings.NewReader(value))
	first, err := decoder.Token()
	if err != nil || first != json.Delim('{') {
		return nil, fmt.Errorf("expected project overrides object")
	}
	overrides := map[string]string{}
	for decoder.More() {
		token, err := decoder.Token()
		key, ok := token.(string)
		if err != nil || !ok || !validProjectKey(key) || len(overrides) >= maxProjectFields {
			return nil, fmt.Errorf("invalid project override key")
		}
		if _, duplicate := overrides[key]; duplicate {
			return nil, fmt.Errorf("duplicate project override")
		}
		token, err = decoder.Token()
		text, ok := token.(string)
		if err != nil || !ok {
			return nil, fmt.Errorf("expected project override string")
		}
		overrides[key] = text
	}
	closing, err := decoder.Token()
	if err != nil || closing != json.Delim('}') {
		return nil, fmt.Errorf("invalid project overrides object")
	}
	if _, err := decoder.Token(); err != io.EOF {
		return nil, fmt.Errorf("unexpected data after project overrides")
	}
	return overrides, nil
}

func (p *projectValidation) validateInstance(n *Node, f validationFrame, r *Registry, errs *[]ValidationError) {
	p.instances++
	id, _ := n.Props["definitionId"].(string)
	def, ok := p.definitions[id]
	if ok {
		p.addedNodes += def.nodeCount - 1
		// 后代节点 ID 带有实例 ID，计入预算以限制极长 ID 的放大。
		p.expandedBytes += def.byteCount + len(n.ID)*(def.nodeCount-1)
	}
	repeat, repeatErr := checkedRepeat(n, def)
	if repeat != nil {
		p.businessQueries[repeat.QueryID] = true
	}
	if !ok || repeatErr != nil || len(n.Bindings) > 0 || f.parent == nil || !r.CanPlace(def.rootType, f.parent.Type, f.slotName) || !validInstanceOverrides(n.Props["values"], def.fields, r) {
		addErr(errs, "project_instance_invalid", pathString(f.path, ""), "Invalid project component instance.")
	}
}

func validInstanceOverrides(raw any, fields map[string]PropertySchema, r *Registry) bool {
	overrides, err := projectOverrides(raw)
	if err != nil {
		return false
	}
	for key, value := range overrides {
		schema, ok := fields[key]
		if !ok || !propertyValueMatches(schema, value, r) {
			return false
		}
	}
	return true
}

func saveProjectComponent(doc *Document, c Command) error {
	if c.Definition == nil || !validProjectKey(c.DefinitionID) {
		return fmt.Errorf("invalid project component definition")
	}
	owned, err := CloneCommands([]Command{c})
	if err != nil {
		return err
	}
	def := owned[0].Definition
	if c.SourceNodeID != "" {
		loc, ok := locate(doc, c.SourceNodeID)
		_, exists := doc.ProjectComponents[c.DefinitionID]
		if !ok || loc.parent == nil || loc.node.Editor.Locked || loc.parent.Editor.Locked || loc.node.ComponentType == projectInstanceType || exists || def.Root == nil || def.Root.ID != c.SourceNodeID {
			return fmt.Errorf("invalid project component capture source")
		}
		if !sameCaptureSource(loc.node, def.Root) {
			return fmt.Errorf("project component capture source has changed")
		}
		def.Root = loc.node
		loc.parent.Children[loc.slot][loc.index] = node(loc.node.ID, NodeComponent, projectInstanceType, map[string]any{"definitionId": c.DefinitionID, "values": "{}"}, map[string][]*Node{}, "")
	} else if _, ok := doc.ProjectComponents[c.DefinitionID]; !ok {
		return fmt.Errorf("project component to update does not exist")
	}
	if doc.ProjectComponents == nil {
		doc.ProjectComponents = ProjectComponents{}
	}
	doc.ProjectComponents[c.DefinitionID] = *def
	return nil
}

// 浏览器读写 JSON 数字时可能发生小数规范化或精度舍入。按浏览器可见值
// 检查同一子树，实际捕获仍取事务内的服务端对象，保留原数值、绑定和元数据。
func sameCaptureSource(source, requested *Node) bool {
	original, err := json.Marshal(source)
	if err != nil {
		return false
	}
	candidate, err := json.Marshal(requested)
	if err != nil {
		return false
	}
	if bytes.Equal(original, candidate) {
		return true
	}
	var before, after any
	return json.Unmarshal(original, &before) == nil && json.Unmarshal(candidate, &after) == nil && reflect.DeepEqual(before, after)
}
