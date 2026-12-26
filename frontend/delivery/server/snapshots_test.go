package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const sampleRows = `[{"编号":"A1","状态":"在库"}]`
const sampleFeeds = `{"devices":` + sampleRows + `,"internal":[{"a":"不可返回","b":"内部"}]}`

func TestPublicSnapshots(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	for _, enabled := range []string{"", "devices"} {
		handler, err := withSnapshots(next, []byte(sampleFeeds), enabled)
		if err != nil {
			t.Fatal(err)
		}
		check := func(method, path string, status int) {
			t.Helper()
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, httptest.NewRequest(method, path, nil))
			if res.Code != status || strings.Contains(res.Body.String(), "不可返回") {
				t.Fatalf("%s %s: %d", method, path, res.Code)
			}
			if status == 200 && (res.Body.String() != sampleRows || res.Header().Get("Cache-Control") != "no-store" ||
				res.Header().Get("Content-Type") != "application/json; charset=utf-8") {
				t.Fatal("快照响应与绑定数据或读取协议不符")
			}
		}
		check("POST", "/api/forms", 204)
		check("GET", "/healthz", 204)
		for _, id := range []string{"", "unknown", "internal", "../forms.json", "%2e%2e%2fdevices", "%64evices",
			"devices/", "devices?url=https://example.invalid", "devices%2Fother", "devices%00", "https://example.invalid"} {
			check("GET", snapshotPrefix+id, 404)
		}
		if enabled == "" {
			check("GET", snapshotPrefix+"devices", 404)
		} else {
			check("GET", snapshotPrefix+"devices", 200)
			for _, method := range []string{"HEAD", "POST", "PUT", "DELETE", "OPTIONS"} {
				check(method, snapshotPrefix+"devices", 405)
			}
		}
	}
}

func TestMultiplePublicSnapshots(t *testing.T) {
	data := []byte(`{"devices":` + sampleRows + `,"other-2":[{"a":"3","b":"4"}]}`)
	handler, err := withSnapshots(http.NotFoundHandler(), data, "devices,other-2")
	if err != nil {
		t.Fatal(err)
	}
	for id, expected := range map[string]string{"devices": sampleRows, "other-2": `[{"a":"3","b":"4"}]`} {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest("GET", snapshotPrefix+id, nil))
		if res.Code != 200 || res.Body.String() != expected || res.Header().Get("Cross-Origin-Resource-Policy") != "same-origin" {
			t.Fatal("不同标识必须独立返回对应的同源快照")
		}
	}
}

func TestInvalidSnapshotsFailClosed(t *testing.T) {
	for _, id := range []string{"*", "../devices", "unknown", "devices,unknown", "devices,", "devices,devices", "Devices", strings.Repeat("a", 41)} {
		if _, err := withSnapshots(http.NotFoundHandler(), []byte(sampleFeeds), id); err == nil {
			t.Fatal("不能接受错误白名单")
		}
	}
	for _, body := range []string{`null`, `[]`, `[{}]`, `[{"a":null,"b":"2"}]`, `[{"a":"1","b":"2","secret":"3"}]`,
		`[{"a":"1","b":"2"},{"x":"3","y":"4"}]`, `[{"a":"1","b":"` + strings.Repeat("大", 90000) + `"}]`,
		"[" + strings.Repeat(`{"a":"1","b":"2"},`, 100) + `{"a":"1","b":"2"}]`} {
		if _, err := withSnapshots(http.NotFoundHandler(), []byte(`{"devices":`+body+`}`), "devices"); err == nil {
			t.Fatal("不能提供格式错误或超限的快照")
		}
	}
}
