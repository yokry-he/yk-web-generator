package studioproject

import (
	"math"
	"regexp"
	"unicode/utf8"
)

const maxTextRuns = 64

type textRun struct {
	Start *float64       `json:"start"`
	End   *float64       `json:"end"`
	Style map[string]any `json:"style"`
}

// 与 bindings.ts 保持同一占位符语法，包括 JS 空白字符和 BOM。
var textBinding = regexp.MustCompile(`\{\{[\s\v\p{Z}\x{FEFF}]*[A-Za-z][A-Za-z0-9_]{0,31}[\s\v\p{Z}\x{FEFF}]*\}\}`)

func validTextRuns(kind, text string, runs []textRun) bool {
	switch kind {
	case "heading", "text", "button", "form", "widget":
	default:
		return false
	}
	if len(runs) == 0 || len(runs) > maxTextRuns {
		return false
	}
	// 按有序边界单向读取 UTF-8。浏览器范围按 UTF-16 计数，补充平面字符占两格；
	// 一次跨过完整变量，既不允许边界落在变量中，也不依赖当前变量值的长度。
	offset, units := 0, 0
	next := textBinding.FindStringIndex(text)
	advance := func(target float64) bool {
		if target != math.Trunc(target) || target > float64(len(text)) || target < float64(units) {
			return false
		}
		for units < int(target) && offset < len(text) {
			if next != nil && offset == next[0] {
				// 变量名与可选空白都在基本多文种平面内。
				units += utf8.RuneCountInString(text[offset:next[1]])
				offset = next[1]
				next = textBinding.FindStringIndex(text[offset:])
				if next != nil {
					next[0] += offset
					next[1] += offset
				}
				continue
			}
			r, size := utf8.DecodeRuneInString(text[offset:])
			offset += size
			units++
			if r > 0xffff {
				units++
			}
		}
		return units == int(target)
	}
	for _, run := range runs {
		if run.Start == nil || run.End == nil || *run.Start >= *run.End || !advance(*run.Start) || !advance(*run.End) || len(run.Style) == 0 {
			return false
		}
		for field, value := range run.Style {
			switch field {
			case "fontFamily", "fontSize", "weight", "fontStyle", "textDecoration", "color", "background":
				if !validStyleValue(field, value) {
					return false
				}
			default:
				return false
			}
		}
	}
	return true
}
