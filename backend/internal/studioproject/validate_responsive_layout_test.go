package studioproject

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestResponsiveLayout(t *testing.T) {
	tree, err := os.ReadFile("testdata/responsive_layout.json")
	if err != nil {
		t.Fatal(err)
	}
	checkDocument(t, withDesign(string(tree)), true)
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
			check(`"widthMode":"hug","heightMode":"fixed","widthPx":1,"heightPx":3200,"marginLeft":0,"marginRight":320`, true)
			check(`"position":"sticky","stickyTop":320,"track1":1,"track2":2,"track3":3,"track4":4,"track5":5,"track6":100`, true)
			for _, invalid := range []string{
				`"widthMode":"auto"`, `"heightMode":"percent"`, `"heightMode":false`, `"widthMode":null`,
				`"widthPx":0`, `"heightPx":3200.1`, `"heightPx":"40px"`, `"stickyTop":-1`, `"stickyTop":321`,
				`"position":"fixed"`, `"marginTop":-1`, `"marginLeft":1.5`, `"marginBottom":321`, `"marginRight":false`,
				`"track1":0`, `"track2":1.1`, `"track3":"2fr"`, `"track4":null`, `"track5":[]`, `"track6":101`, `"track7":1`,
			} {
				check(invalid, false)
			}
		})
	}
}
