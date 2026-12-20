package studioproject

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
)

func TestStudioImageShapes(t *testing.T) {
	data, err := os.ReadFile("testdata/shape.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases map[string][]json.RawMessage
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, device := range []string{"style", "tablet", "mobile"} {
		t.Run(device, func(t *testing.T) {
			for group, styles := range cases {
				for _, style := range styles {
					props := fmt.Sprintf(`"%s":%s`, device, style)
					if device != "style" {
						props += `,"style":{}`
					}
					node := `{"id":"shape","kind":"section","text":"","children":[],` + props + `}`
					checkDocument(t, withDesign(node), group == "valid")
				}
			}
		})
	}
}
