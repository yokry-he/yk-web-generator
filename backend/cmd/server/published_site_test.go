package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

func TestPublishedSiteServesOnlyVisitorContent(t *testing.T) {
	doc := builder.FixtureDocument()
	doc.TemplatePackageID, doc.TemplatePackageVersion = "personal-site", "1.0.0"
	doc.ID = "site-test"
	root := doc.Pages[0].Root
	root.Editor.Label = "internal editorial note"
	root.Props["heading"] = "placeholder"
	root.Bindings["heading"] = builder.DataBinding{SourceID: "private-source", Path: "people.0.name"}
	doc.DataSources["private-source"] = map[string]any{"people": []any{map[string]any{"name": "A & <B>"}}, "extra": "unbound value"}
	snapshot, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	readSnapshot := func(_ context.Context, id string) (builder.Document, error) {
		if id != doc.ID {
			return builder.Document{}, builderapp.ErrNotFound
		}
		var result builder.Document
		err := json.Unmarshal(snapshot, &result)
		return result, err
	}
	runtime := fstest.MapFS{visitorTemplateName: &fstest.MapFile{Data: []byte(
		`<html><script id="site-document" type="application/json">__SITE_DOCUMENT__</script><script>window.ready=true;</script></html>`)}}
	site := &publishedSite{readDocument: readSnapshot, files: fstest.MapFS{}}
	if err := site.prepare(); err == nil {
		t.Fatal("missing runtime was accepted")
	}
	site.files = runtime
	mux := http.NewServeMux()
	mux.Handle("GET /s/{documentID}", site)
	handler := requireApplicationSession(mux, applicationSessionConfig{})

	for _, tc := range []struct {
		method, path string
		status       int
	}{
		{"GET", "/s/site-test", 200}, {"HEAD", "/s/site-test", 200}, {"GET", "/s/unpublished", 404},
		{"GET", "/api/builder/documents/site-test/publication", 401}, {"PUT", "/s/site-test", 401},
	} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, nil))
		if w.Code != tc.status {
			t.Fatalf("%s %s: got %d", tc.method, tc.path, w.Code)
		}
		if w.Code != 200 {
			continue
		}
		if !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox allow-scripts") || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("visitor response isolation or freshness missing")
		}
		if tc.method == "HEAD" && w.Body.Len() != 0 {
			t.Fatal("HEAD returned a body")
		}
		if tc.method == "HEAD" {
			continue
		}
		body := w.Body.String()
		for _, private := range []string{"private-source", "unbound value", "internal editorial note", "__SITE_DOCUMENT__", "A & <B>", doc.ProjectID} {
			if strings.Contains(body, private) {
				t.Fatalf("public HTML includes %q", private)
			}
		}
		if !strings.Contains(body, `"heading":"A \u0026 \u003cB\u003e"`) {
			t.Fatal("bound text missing")
		}
	}
}

func TestSiteResolvesOnlyPublishedRowsOnEachVisit(t *testing.T) {
	doc := builder.FixtureDocument()
	doc.TemplatePackageID, doc.TemplatePackageVersion = "personal-site", "1.0.0"
	group := doc.Pages[0].Root.Children["default"][0].Children["default"][0]
	hero := group.Children["default"][0]
	def := builder.ProjectComponent{Name: "测试卡", Root: group, Fields: []builder.ProjectField{{Key: "name", Label: "商品名称", NodeID: hero.ID, Property: "heading"}}}
	doc, _, err := builder.ApplyCommand(doc, builder.PersonalSiteRegistry(), builder.Command{Type: builder.CommandSaveProjectComponent, DefinitionID: "card", SourceNodeID: group.ID, Definition: &def})
	if err != nil {
		t.Fatal(err)
	}
	instance := doc.Pages[0].Root.Children["default"][0].Children["default"][0]
	instance.Props["repeat"] = `{"queryId":"query_products","fields":{"name":{"column":"title","format":"text"}}}`
	requests := 0
	name := "独立图录"
	site := &publishedSite{readDocument: func(context.Context, string) (builder.Document, error) { return doc, nil }, files: fstest.MapFS{visitorTemplateName: &fstest.MapFile{Data: []byte("<script>__SITE_DOCUMENT__</script><script>0</script>")}}, resolveQuery: func(_ context.Context, d, q string, pub bool) ([]map[string]string, error) {
		if d != doc.ID || q != "query_products" || !pub {
			t.Fatal("匿名查询越过发布边界")
		}
		requests++
		return []map[string]string{{"title": name, "other": "不应公开的商品字段"}}, nil
	}}
	for _, value := range []string{"独立图录", "更新图录"} {
		name = value
		w := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/s/example", nil)
		req.SetPathValue("documentID", doc.ID)
		site.ServeHTTP(w, req)
		if w.Code != 200 || !strings.Contains(w.Body.String(), value) || strings.Contains(w.Body.String(), "不应公开") || strings.Contains(w.Body.String(), "query_products") {
			t.Fatalf("访客投影异常 HTTP %d", w.Code)
		}
	}
	if requests != 2 {
		t.Fatal("刷新后没有重新查询")
	}
}
