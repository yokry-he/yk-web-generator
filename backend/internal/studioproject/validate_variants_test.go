package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

func TestComponentVariants(t *testing.T) {
	const variant = `{"id":"blue","name":"蓝色","style":{"background":"#abcDEF","fontSize":18}}`
	src := func(items string) string {
		return strings.Replace(flowBox, `"style":`, `"reusable":true,"variants":[`+items+`],"style":`, 1)
	}
	instance := strings.Replace(flowInstance, `"style":`, `"variantId":"blue","style":`, 1)
	checkDocument(t, twoPages(instance, src(variant)), true)
	checkDocument(t, twoPages(strings.Replace(instance, "blue", "", 1), src("")), true)
	checkDocument(t, twoPages(instance, src("")), false)
	checkDocument(t, withDesign(strings.Replace(src(variant), "true", "false", 1)), false)
	checkDocument(t, withDesign(strings.Replace(flowBox, `"style":`, `"variantId":"","style":`, 1)), false)
	for _, bad := range []string{
		variant + "," + strings.Replace(variant, "blue", "new", 1),
		variant + "," + strings.Replace(variant, "蓝色", "深色", 1),
		strings.Replace(variant, "blue", "!", 1),
		strings.Replace(variant, "蓝色", strings.Repeat("字", 33), 1),
		strings.Replace(variant, "fontSize", "width", 1),
		strings.Replace(variant, "18", "180", 1),
		`{"id":"x","name":"白色","style":{}}`,
	} {
		checkDocument(t, withDesign(src(bad)), false)
	}
	items := []string{}
	for i := 0; i < 9; i++ {
		items = append(items, fmt.Sprintf(`{"id":"v%d","name":"样式%d","style":{"opacity":0}}`, i, i))
		checkDocument(t, withDesign(src(strings.Join(items, ","))), i < 8)
	}
}

func TestDesignButtonStates(t *testing.T) {
	node := strings.Replace(testNode, `"padding":0`, `"buttonMode":"toggle","hoverBackground":"#000000","hoverColor":"#ffffff","disabledBackground":"#dddddd","disabledColor":"#555555","selectedBackground":"#008800","selectedColor":"#ffffff"`, 1)
	for _, mode := range []string{"normal", "selected", "toggle", "disabled"} {
		checkDocument(t, withDesign(strings.Replace(node, "toggle", mode, 1)), true)
	}
	checkDocument(t, withDesign(strings.Replace(node, "toggle", "hidden", 1)), false)
	checkDocument(t, withDesign(strings.Replace(node, "#555555", "red", 1)), false)
}
