package studioproject

import "testing"

func TestOverlayStyle(t *testing.T) {
	for key, pair := range map[string][2]any{
		"overlayColor":      {"#ffbbcc", "url(/other)"},
		"overlayEnd":        {"#114477", "url(/other)"},
		"overlayEndOpacity": {0.0, 101.0},
		"overlayX":          {100.0, -1.0},
		"overlayY":          {50.0, "50%"},
		"overlayOpacity":    {100.0, -1.0},
		"overlayAngle":      {360.0, 361.0},
		"overlayType":       {"mesh", "inherit"},
		"overlayEndX":       {0.0, 101.0},
		"overlayEndY":       {100.0, -2.0},
	} {
		if !validStyleValue(key, pair[0]) || validStyleValue(key, pair[1]) {
			t.Errorf("叠加背景字段校验错误: %s", key)
		}
	}
	if !validStyleValue("overlayColor", "") {
		t.Fatal("小屏必须能显式关闭继承的叠加背景")
	}
}
