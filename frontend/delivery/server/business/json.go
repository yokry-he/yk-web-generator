package business

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"reflect"
	"strings"
	"unicode/utf8"
)

var errShape = errors.New("JSON 结构不符合约定")

// encoding/json 默认忽略字段大小写、合并重复键，并把 null 解为零值。
// 先按 DTO 的 json 标签核对原始键，再进行类型解码；仅 omitempty 字段可省略。
// fields 的动态 ID 是 map 键，保留原始大小写，由表单定义检查是否齐全。
func decodeStrict(data []byte, dst any) error {
	if !utf8.Valid(data) {
		return errShape
	}
	d := json.NewDecoder(bytes.NewReader(data))
	if err := checkValue(d, reflect.TypeOf(dst).Elem()); err != nil {
		return err
	}
	if _, err := d.Token(); err != io.EOF {
		return errShape
	}
	return json.Unmarshal(data, dst)
}

func checkValue(d *json.Decoder, t reflect.Type) error {
	// 可选嵌套配置允许省略，不允许显式传 null 或绕开内部字段白名单。
	if t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	token, err := d.Token()
	if err != nil || token == nil {
		return errShape
	}
	switch token {
	case json.Delim('{'):
		if t.Kind() != reflect.Struct && t.Kind() != reflect.Map {
			return errShape
		}
		seen := make(map[string]bool)
		for d.More() {
			k, err := d.Token()
			key, ok := k.(string)
			if err != nil || !ok || seen[key] {
				return errShape
			}
			seen[key] = true
			var field reflect.Type
			if t.Kind() == reflect.Map {
				field = t.Elem()
			} else {
				for i := range t.NumField() {
					f := t.Field(i)
					name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
					if name == key {
						field = f.Type
						break
					}
				}
			}
			if field == nil || checkValue(d, field) != nil {
				return errShape
			}
		}
		if t.Kind() == reflect.Struct {
			for i := range t.NumField() {
				name, option, _ := strings.Cut(t.Field(i).Tag.Get("json"), ",")
				if !seen[name] && option != "omitempty" {
					return errShape
				}
			}
		}
	case json.Delim('['):
		if t.Kind() != reflect.Slice {
			return errShape
		}
		for d.More() {
			if err := checkValue(d, t.Elem()); err != nil {
				return err
			}
		}
	default:
		return nil
	}
	_, err = d.Token()
	return err
}
