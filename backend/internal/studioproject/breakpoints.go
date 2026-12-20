package studioproject

import "math"

// 旧文档省略 breakpoints。与编辑器一致，接受整数值的 JSON 数字，三个设备各留至少一个画布宽度。
type breakpoints struct {
	Mobile  float64  `json:"mobile"`
	Tablet  float64  `json:"tablet"`
	StackAt *float64 `json:"stackAt"`
}

func (b breakpoints) valid() bool {
	return b.Mobile >= 320 && b.Mobile < b.Tablet && b.Tablet <= 2559 &&
		math.Trunc(b.Mobile) == b.Mobile && math.Trunc(b.Tablet) == b.Tablet &&
		(b.StackAt == nil || (*b.StackAt >= 120 && *b.StackAt <= 2560 && math.Trunc(*b.StackAt) == *b.StackAt))
}
