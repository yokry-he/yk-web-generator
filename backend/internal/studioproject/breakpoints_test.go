package studioproject

import (
	"strings"
	"testing"
)

func TestBreakpoints(t *testing.T) {
	check := func(raw string, valid bool) {
		t.Helper()
		checkDocument(t, strings.Replace(withDesign(testNode), `"schemaVersion":1`, `"schemaVersion":2,"breakpoints":`+raw, 1), valid)
	}
	checkDocument(t, withDesign(testNode), true)
	check(`{"mobile":320,"tablet":321,"stackAt":120}`, true)
	check(`{"mobile":2558,"tablet":2559,"stackAt":2560}`, true)
	check(`{"mobile":640.0,"tablet":900}`, true)
	for _, raw := range []string{
		`null`, `{}`, `[]`, `{"mobile":640}`, `{"mobile":319,"tablet":900}`, `{"mobile":640,"tablet":2560}`,
		`{"mobile":900,"tablet":900}`, `{"mobile":901,"tablet":900}`, `{"mobile":640.2,"tablet":900}`,
		`{"mobile":"640","tablet":900}`, `{"mobile":640,"tablet":900.1}`, `{"mobile":640,"tablet":900,"stackAt":119}`,
		`{"mobile":640,"tablet":900,"stackAt":2561}`, `{"mobile":640,"tablet":900,"stackAt":480.5}`,
		`{"mobile":640,"tablet":900,"stackAt":null}`, `{"mobile":640,"tablet":900,"desktop":1200}`,
	} {
		check(raw, false)
	}
}
