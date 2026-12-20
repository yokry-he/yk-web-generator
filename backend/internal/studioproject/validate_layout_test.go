package studioproject

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestStudioLayout(t *testing.T) {
	// 与 Vue 画布、交付测试读取同一棵树，覆盖模式切换和窄屏跨度收窄。
	tree, err := os.ReadFile("testdata/layout.json")
	if err != nil {
		t.Fatal(err)
	}
	checkDocument(t, strings.Replace(withDesign(string(tree)), `"schemaVersion":1`, `"schemaVersion":2`, 1), true)
	for _, device := range []string{"style", "tablet", "mobile"} {
		t.Run(device, func(t *testing.T) {
			document := func(fields string) string {
				props := fmt.Sprintf(`"%s":{%s}`, device, fields)
				if device != "style" {
					props += `,"style":{}`
				}
				return withDesign(strings.Replace(testForm, `"style":{}`, props, 1))
			}
			for _, valid := range []string{
				`"freeLayout":false,"freeX":0,"freeY":3200,"columnSpan":1,"rowSpan":12`,
				`"freeLayout":true,"freeX":3200,"freeY":0.125,"columnSpan":6,"rowSpan":1`,
			} {
				checkDocument(t, document(valid), true)
			}
			for _, invalid := range []string{
				`"freeLayout":1`, `"freeLayout":"false"`, `"freeLayout":null`, `"freeLayout":true,"freeLayout":false`,
				`"freeX":-0.1`, `"freeX":3200.1`, `"freeX":"20px"`, `"freeY":true`, `"freeY":-1`, `"freeY":3201`,
				`"columnSpan":0`, `"columnSpan":7`, `"columnSpan":1.5`, `"rowSpan":"2"`, `"rowSpan":13`, `"rowSpan":0`,
			} {
				checkDocument(t, document(invalid), false)
			}
		})
	}
}
