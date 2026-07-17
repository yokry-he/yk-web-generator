package personalsite

import (
	"strings"
	"testing"
)

func TestValidateSVGAssetRejectsHostileXML(t *testing.T) {
	asset := PackageAsset{ID: "test", Width: 100, Height: 50, MIMEType: "image/svg+xml"}
	cases := map[string]string{
		"doctype entity":         `<!DOCTYPE svg [<!ENTITY payload "url(https://evil.test/a)">]><svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="&payload;" d="M0 0"/></svg>`,
		"processing instruction": `<?xml-stylesheet href="https://evil.test/a.css"?><svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"/>`,
		"foreign namespace":      `<svg xmlns="https://evil.test/svg" width="100" height="50" viewBox="0 0 100 50"/>`,
		"prefixed script":        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><x:script>bad()</x:script></svg>`,
		"foreign object":         `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><foreignObject/></svg>`,
		"style":                  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><style>.x{fill:red}</style></svg>`,
		"animation":              `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><animate attributeName="x"/></svg>`,
		"set":                    `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><set attributeName="x"/></svg>`,
		"event":                  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50" onload="bad()"/>`,
		"href":                   `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path href="#x" d="M0 0"/></svg>`,
		"xlink href":             `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="50" viewBox="0 0 100 50"><path xlink:href="#x" d="M0 0"/></svg>`,
		"external url":           `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="https://evil.test/a" d="M0 0"/></svg>`,
		"data url":               `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="data:image/svg+xml,bad" d="M0 0"/></svg>`,
		"css url":                `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="url( #paint )" d="M0 0"/></svg>`,
		"invalid xml":            `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path></svg>`,
		"duplicate attr":         `<svg xmlns="http://www.w3.org/2000/svg" width="100" width="100" height="50" viewBox="0 0 100 50"/>`,
	}
	for name, raw := range cases {
		t.Run(name, func(t *testing.T) {
			if err := validateSVGAsset([]byte(raw), asset); err == nil {
				t.Fatal("hostile SVG was accepted")
			}
		})
	}
}

func TestValidateSVGAssetAcceptsMinimalSafeSVGAndLocksDimensions(t *testing.T) {
	asset := PackageAsset{ID: "test", Width: 100, Height: 50, MIMEType: "image/svg+xml"}
	safe := `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50" role="img" aria-labelledby="title desc"><title id="title">Safe</title><desc id="desc">Safe art</desc><rect width="100" height="50" fill="#fff"/></svg>`
	if err := validateSVGAsset([]byte(safe), asset); err != nil {
		t.Fatalf("safe SVG rejected: %v", err)
	}
	asset.Width = 101
	if err := validateSVGAsset([]byte(safe), asset); err == nil || !strings.Contains(err.Error(), "dimensions") {
		t.Fatalf("dimension mismatch error = %v", err)
	}
}

func TestValidateSVGAssetRestrictsPaintToExactHexOrNone(t *testing.T) {
	asset := PackageAsset{ID: "test", Width: 100, Height: 50, MIMEType: "image/svg+xml"}
	wrap := func(paint string) string {
		return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="` + paint + `" stroke="#A1b2C3d4" d="M0 0"/></svg>`
	}
	for _, paint := range []string{`\75rl(/evil.svg)`, `u\72l(/evil.svg)`, `u/**/rl(/evil.svg)`, `currentColor`, `rgb(0,0,0)`, ` #fff`, `#fff `, `#12`, `#123456789`} {
		if err := validateSVGAsset([]byte(wrap(paint)), asset); err == nil {
			t.Fatalf("unsafe paint %q was accepted", paint)
		}
	}
	for _, paint := range []string{"none", "#fff", "#A1b2C3", "#A1b2C3d4"} {
		if err := validateSVGAsset([]byte(wrap(paint)), asset); err != nil {
			t.Fatalf("safe paint %q rejected: %v", paint, err)
		}
	}
}
