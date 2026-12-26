// Package cms 在工作台保存和独立工程启动时校验同一份集合定义。
package cms

import (
	"bytes"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"
)

type Collection struct {
	Key     string      `json:"key"`
	Name    string      `json:"name"`
	Fields  []Field     `json:"fields"`
	Publish *Projection `json:"publish,omitempty"`
}

type Field struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	Kind     string `json:"kind"`
	Target   string `json:"target,omitempty"`
	Required bool   `json:"required"`
}

type Projection struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

func (f *Field) UnmarshalJSON(data []byte) error {
	var v struct {
		Key      string  `json:"key"`
		Label    string  `json:"label"`
		Kind     string  `json:"kind"`
		Target   *string `json:"target"`
		Required *bool   `json:"required"`
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if d.Decode(&v) != nil || v.Required == nil || (v.Target != nil) != (v.Kind == "ref") {
		return errors.New("字段类型或必填标志无效")
	}
	*f = Field{Key: v.Key, Label: v.Label, Kind: v.Kind, Required: *v.Required}
	if v.Target != nil {
		f.Target = *v.Target
	}
	return nil
}

var keyPattern = regexp.MustCompile("^[a-z][a-z0-9-]{0,39}$")

func validKey(k string) bool {
	return keyPattern.MatchString(k) && k != "id" && k != "constructor" && k != "prototype"
}
func validTitle(s string) bool {
	return s != "" && strings.TrimSpace(s) == s && utf8.RuneCountInString(s) <= 40
}

func Validate(items []Collection) error {
	if len(items) > 12 {
		return errors.New("数据集合最多 12 个")
	}
	refs := map[string][]string{}
	for _, c := range items {
		if _, ok := refs[c.Key]; ok || !validKey(c.Key) || !validTitle(c.Name) || len(c.Fields) < 2 || len(c.Fields) > 8 {
			return errors.New("数据集合名称、标识或字段数无效")
		}
		refs[c.Key] = nil
		fields := map[string]bool{}
		for _, f := range c.Fields {
			if _, ok := fields[f.Key]; ok || !validKey(f.Key) || !validTitle(f.Label) {
				return errors.New("数据字段名称或标识无效")
			}
			switch f.Kind {
			case "ref":
				refs[c.Key] = append(refs[c.Key], f.Target)
			case "number", "text", "body", "date":
				if f.Target != "" {
					return errors.New("非关联字段不能设置目标")
				}
			default:
				return errors.New("未知数据类型")
			}
			fields[f.Key] = f.Kind != "ref"
		}
		if p := c.Publish; p != nil && (!fields[p.Label] || !fields[p.Value] || p.Label == p.Value) {
			return errors.New("公开列必须是两个不同的非关联字段")
		}
	}
	state := map[string]int{}
	var visit func(string) bool
	visit = func(k string) bool {
		children, ok := refs[k]
		if !ok || state[k] == 1 {
			return false
		}
		if state[k] == 2 {
			return true
		}
		state[k] = 1
		for _, child := range children {
			if !visit(child) {
				return false
			}
		}
		state[k] = 2
		return true
	}
	for k := range refs {
		if !visit(k) {
			return errors.New("数据集合关系存在循环或目标缺失")
		}
	}
	return nil
}
