package cms

import (
	"os"
	"strings"
	"testing"
)

func TestExplicitGrants(t *testing.T) {
	for _, scope := range []string{"", `,"collections":null`, `,"collections":[]`, `,"collections":["unknown"]`, `,"collections":["posts","posts"]`} {
		if _, e := users(`[{"user":"demo","role":"admin","password":"`+strings.Repeat("x", 24)+`"`+scope+`}]`, recordModels()); e == nil {
			t.Fatal("未明确指定授权范围")
		}
	}
}
func TestBoundContent(t *testing.T) {
	dir := t.TempDir()
	s, e := OpenRecords(dir, recordModels(), "posts")
	if e != nil {
		t.Fatal(e)
	}
	a := recordClient{s, "站长", "admin", recordModels()}
	for _, bad := range []string{"", "1.5", "-1", "10000000"} {
		a.expect(t, "POST", "posts", recordPost(recordView{}, true, `"title":"一","price":"`+bad+`"`), 400)
	}
	a.expect(t, "POST", "posts", recordPost(recordView{}, true, `"title":"一","price":"100"`), 200)
	if err := os.Remove(s.path); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenRecords(dir, recordModels()); err == nil {
		t.Fatal("缺失文件不应自动重建")
	}
}
