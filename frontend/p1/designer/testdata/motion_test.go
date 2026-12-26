package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

func TestStudioMotion(t *testing.T) {
	const clip = `{"effect":"rise","duration":3000,"delay":0,"easing":"ease-out"}`
	const state = `{"effect":"inherit","duration":1000,"easing":"linear"}`
	const motion = `"motion":{"trigger":"enter","clips":[` + clip + `],"transition":` + state + `}`
	check := func(fields string, valid bool) {
		t.Helper()
		checkDocument(t, withDesign(flowButton(fields)), valid)
	}
	for _, trigger := range []string{"enter", "scroll", "reenter", "scroll-pair", "hover", "click"} {
		check(strings.Replace(motion, "enter", trigger, 1), true)
	}
	check(strings.Replace(motion, clip, "", 1), true)
	check(strings.Replace(motion, clip, strings.Repeat(clip+",", 7)+clip, 1), true)
	for _, bad := range []string{
		`"motion":null`, `"motion":{}`, `"motion":[]`, `"motion":{"trigger":"enter","clips":[]}`,
		motion + "," + motion, strings.Replace(motion, "motion", "Motion", 1),
		strings.Replace(motion, "enter", "script", 1),
		strings.Replace(motion, clip, strings.Repeat(clip+",", 8)+clip, 1),
		strings.Replace(motion, clip, "null", 1), strings.Replace(motion, "rise", "url(x)", 1),
		strings.Replace(motion, "inherit", "rise", 1), strings.Replace(motion, "linear", "var(--x)", 1),
		strings.Replace(motion, "1000", "1001", 1), strings.Replace(motion, "delay", "id", 1),
		strings.Replace(motion, `,"delay":0`, "", 1),
		strings.Replace(motion, `"delay":0`, `"delay":0,"delay":1`, 1),
	} {
		check(bad, false)
	}
	for _, bad := range []string{"79", "3001", "100.2", `"100"`, "false"} {
		check(strings.Replace(motion, "3000", bad, 1), false)
	}
	for _, bad := range []string{"-1", "2001", "0.5", `"0"`, "false"} {
		check(strings.Replace(motion, `"delay":0`, `"delay":`+bad, 1), false)
	}
	add := func(node, fields string) string {
		return strings.Replace(node, `"style":`, fields+`,"style":`, 1)
	}
	checkDocument(t, withDesign(add(testImage, strings.Replace(motion, "enter", "click", 1))), false)
	checkDocument(t, withDesign(flowSource("")+","+add(flowInstance, motion)), false)
	tree := add(testImage, motion)
	for depth := 2; depth <= 10; depth++ {
		tree = fmt.Sprintf(`{"id":"s%d","kind":"section","text":"","style":{},"children":[%s]}`, depth, tree)
	}
	checkDocument(t, withDesign(tree), true)
}
