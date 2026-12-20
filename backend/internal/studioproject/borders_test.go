package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

func TestStudioBorderEffects(t *testing.T) {
	for _, scope := range []string{"style", "tablet", "mobile"} {
		t.Run(scope, func(t *testing.T) {
			check := func(fields string, valid bool) {
				t.Helper()
				props := fmt.Sprintf(`"%s":{%s}`, scope, fields)
				if scope != "style" {
					props += `,"style":{"borderWidth":4}`
				}
				checkDocument(t, withDesign(strings.Replace(testForm, `"style":{}`, props, 1)), valid)
			}
			check(`"hueRotate":-180,"invert":0,"sepia":100,"brightness":150.2,"contrast":89.5,"shadows":[`+studioShadow+`]`, true)
			check(`"hueRotate":180,"invert":100,"sepia":0`, true)
			for _, side := range []string{"Top", "Right", "Bottom", "Left"} {
				for _, line := range []string{"solid", "dashed", "dotted", "double"} {
					check(fmt.Sprintf(`"border%[1]sWidth":12,"border%[1]sColor":"#Ff3210","border%[1]sStyle":"%[2]s"`, side, line), true)
				}
				for _, bad := range []string{`Width":13`, `Width":-1`, `Width":0.5`, `Width":"2"`, `Color":"red"`, `Color":false`, `Style":"inherit"`, `Style":null`} {
					check(`"border`+side+bad, false)
				}
			}
			for _, invalid := range []string{
				`"hueRotate":-181`, `"hueRotate":181`, `"sepia":101`, `"invert":-1`, `"invert":"100%"`,
				`"borderTop":"1px solid red"`, `"borderBottomColor":"#123456;url(x)"`, `"borderTopStyle":"constructor"`,
			} {
				check(invalid, false)
			}
		})
	}
}
