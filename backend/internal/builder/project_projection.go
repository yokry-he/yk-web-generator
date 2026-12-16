package builder

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"strings"
)

// ExpandProjectInstances 返回访客专用副本。先校验引用和展开预算，再复制节点，
// 使未使用的定义、字段标签、实例参数和草稿对象始终留在编辑端。
func ExpandProjectInstances(document Document, registry *Registry) (Document, error) {
	owned, err := CloneDocument(document)
	if err != nil {
		return Document{}, err
	}
	if len(owned.ProjectComponents) > 0 {
		if err := validVisitorInput(owned, registry); err != nil {
			return Document{}, err
		}
	}
	for i := range owned.Pages {
		stack := []**Node{&owned.Pages[i].Root}
		for len(stack) > 0 {
			location := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			n := *location
			if n == nil {
				return Document{}, fmt.Errorf("visitor document contains an empty node")
			}
			if n.ComponentType == projectInstanceType {
				if raw, exists := n.Props["repeat"]; exists && raw != "" {
					return Document{}, fmt.Errorf("业务列表需要先解析查询结果")
				}
				id, _ := n.Props["definitionId"].(string)
				def, ok := owned.ProjectComponents[id]
				if !ok {
					return Document{}, fmt.Errorf("visitor document is missing a project component")
				}
				expanded, err := expandProjectInstance(n, def)
				if err != nil {
					return Document{}, err
				}
				*location = expanded
				continue
			}
			for _, children := range n.Children {
				for j := range children {
					stack = append(stack, &children[j])
				}
			}
		}
	}
	owned.ProjectComponents = nil
	return owned, nil
}

// 输入草稿已通过完整校验。空查询可以清空原本需要放置至少一个模板的插槽，
// 编辑端仍按注册表强制子节点下限，其余访客校验亦照常执行。
func validVisitorInput(doc Document, registry *Registry) error {
	for _, issue := range ValidateDocument(doc, registry) {
		if doc.businessMaterialized && issue.Code == "slot_min_violation" {
			continue
		}
		return fmt.Errorf("visitor document is invalid (%s at %s)", issue.Code, issue.Path)
	}
	return nil
}

func expandProjectInstance(instance *Node, def ProjectComponent) (*Node, error) {
	overrides, err := projectOverrides(instance.Props["values"])
	if err != nil {
		return nil, err
	}
	root, err := cloneNodeTreeAllocated(def.Root)
	if err != nil {
		return nil, err
	}
	fields := map[string]map[string]string{}
	for _, f := range def.Fields {
		if value, ok := overrides[f.Key]; ok {
			if fields[f.NodeID] == nil {
				fields[f.NodeID] = map[string]string{}
			}
			fields[f.NodeID][f.Property] = value
		}
	}
	nodes := []*Node{root}
	for len(nodes) > 0 {
		n := nodes[len(nodes)-1]
		nodes = nodes[:len(nodes)-1]
		for property, value := range fields[n.ID] {
			if n.Props == nil {
				n.Props = map[string]any{}
			}
			n.Props[property] = value
			delete(n.Bindings, property)
		}
		if n == root {
			n.ID = instance.ID
		} else {
			n.ID = projectDescendantID(instance.ID, n.ID)
		}
		for _, children := range n.Children {
			nodes = append(nodes, children...)
		}
	}
	if len(instance.Styles) > 0 {
		if root.Styles == nil {
			root.Styles = map[string]ResponsiveValue{}
		}
		maps.Copy(root.Styles, instance.Styles)
	}
	if len(instance.Responsive) > 0 {
		if root.Responsive == nil {
			root.Responsive = map[string]ResponsiveValue{}
		}
		maps.Copy(root.Responsive, instance.Responsive)
	}
	root.Visibility = combinedProjectVisibility(root.Visibility, instance.Visibility)
	return root, nil
}

// 定义与实例的可见性都按移动优先规则继承，再逐断点合并。
func combinedProjectVisibility(a, b ResponsiveValue) ResponsiveValue {
	visible := func(value any) bool { hidden, ok := value.(bool); return !ok || hidden }
	av, bv := a.Base, b.Base
	out := ResponsiveValue{Base: visible(av) && visible(bv)}
	if a.HasTablet() {
		av = a.Tablet
	}
	if b.HasTablet() {
		bv = b.Tablet
	}
	if a.HasTablet() || b.HasTablet() {
		_ = out.Set(BreakpointTablet, visible(av) && visible(bv))
	}
	if a.HasDesktop() {
		av = a.Desktop
	}
	if b.HasDesktop() {
		bv = b.Desktop
	}
	if a.HasDesktop() || b.HasDesktop() {
		_ = out.Set(BreakpointDesktop, visible(av) && visible(bv))
	}
	return out
}

// 生成与 JavaScript JSON.stringify 一致的字符串对，避免分隔符碰撞。
var projectJSSeparators = strings.NewReplacer(`\\`, `\\`, `\u2028`, "\u2028", `\u2029`, "\u2029")

func projectDescendantID(instance, local string) string {
	var b bytes.Buffer
	encoder := json.NewEncoder(&b)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode([2]string{instance, local})
	return projectJSSeparators.Replace(strings.TrimSuffix(b.String(), "\n"))
}
