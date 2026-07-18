package builder

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestBuilderDynamicJSONNumbersPreserveLexicalPrecision(t *testing.T) {
	raw := bytes.Replace(canonicalDocumentFixture, []byte(`"dataSources": {}`), []byte(`"dataSources": {"big":900719925474099312345,"decimal":0.123456789012345678901}`), 1)
	raw = bytes.Replace(raw, []byte(`"props": {}`), []byte(`"props": {"big":900719925474099312345,"decimal":0.123456789012345678901}`), 1)
	var document Document
	if err := json.Unmarshal(raw, &document); err != nil {
		t.Fatal(err)
	}
	assertNumber := func(name string, value any, want string) {
		t.Helper()
		number, ok := value.(json.Number)
		if !ok || number.String() != want {
			t.Fatalf("%s lost precision: %#v (%T)", name, value, value)
		}
	}
	assertNumber("data source integer", document.DataSources["big"], "900719925474099312345")
	assertNumber("data source decimal", document.DataSources["decimal"], "0.123456789012345678901")
	assertNumber("props integer", document.Pages[0].Root.Props["big"], "900719925474099312345")
	assertNumber("props decimal", document.Pages[0].Root.Props["decimal"], "0.123456789012345678901")
	encoded, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"900719925474099312345", "0.123456789012345678901"} {
		if !strings.Contains(string(encoded), want) {
			t.Fatalf("round trip lost numeric token %s: %s", want, encoded)
		}
	}
}
