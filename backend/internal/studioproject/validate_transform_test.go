package studioproject

import (
	"fmt"
	"strings"
	"testing"
)

func TestStudioTransform(t *testing.T) {
	for _, device := range []string{"style", "tablet", "mobile"} {
		t.Run(device, func(t *testing.T) {
			check := func(fields string, valid bool) {
				t.Helper()
				props := fmt.Sprintf(`"%s":{%s}`, device, fields)
				if device != "style" {
					props += `,"style":{}`
				}
				checkDocument(t, withDesign(strings.Replace(testForm, `"style":{}`, props, 1)), valid)
			}
			check(`"rotation":-22.5,"originX":0,"originY":100,"lockAspect":true,"resizeAnchor":"bottom-left","aspectRatio":1.5`, true)
			check(`"rotation":360,"lockAspect":false,"resizeAnchor":"auto","aspectRatio":0`, true)
			for _, invalid := range []string{
				`"rotation":-361`, `"rotation":"1deg"`, `"originX":-0.1`, `"originY":101`, `"originX":null`,
				`"lockAspect":1`, `"resizeAnchor":"left top"`, `"aspectRatio":0.001`, `"aspectRatio":101`,
			} {
				check(invalid, false)
			}
		})
	}
}
