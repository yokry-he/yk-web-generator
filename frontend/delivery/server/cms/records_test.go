package cms

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func recordModels() []Collection {
	return []Collection{
		{Key: "posts", Name: "文章", Publish: &Projection{Label: "title", Value: "price"}, Fields: []Field{
			{Key: "title", Label: "标题", Kind: "text", Required: true},
			{Key: "price", Label: "价格", Kind: "number"},
			{Key: "date", Label: "日期", Kind: "date"},
			{Key: "secret", Label: "备注", Kind: "body"},
			{Key: "tag", Label: "标签", Kind: "ref", Target: "tags"},
		}},
		{Key: "tags", Name: "标签", Fields: []Field{
			{Key: "title", Label: "标签名", Kind: "text", Required: true},
			{Key: "desc", Label: "说明", Kind: "body"},
		}},
	}
}

func openRecordTest(t *testing.T, dir string) *Records {
	t.Helper()
	s, err := OpenRecords(dir, recordModels())
	if err != nil {
		t.Fatal(err)
	}
	return s
}

type recordClient struct {
	s          *Records
	user, role string
	models     []Collection
}

func (a recordClient) send(method, key, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "/cms/api/records/"+key, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json; charset=utf-8")
	r.Header.Set("X-Studio-CMS", "1")
	w := httptest.NewRecorder()
	a.s.Manage(w, r, a.user, a.role, a.models)
	return w
}

func (a recordClient) expect(t *testing.T, method, key, body string, status int) string {
	t.Helper()
	w := a.send(method, key, body)
	if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("%s %s: %d, 预期 %d，响应 %.200s", method, key, w.Code, status, w.Body.String())
	}
	if status >= 400 {
		var msg struct{ Message string }
		if json.Unmarshal(w.Body.Bytes(), &msg) != nil || msg.Message == "" || strings.Contains(w.Body.String(), a.s.path) {
			t.Fatal("错误响应无效或泄漏路径")
		}
	} else if method != "GET" && w.Body.String() != `{"ok":true}` {
		t.Fatal("写入响应错误")
	}
	return w.Body.String()
}

func (a recordClient) one(t *testing.T, key string) recordView {
	t.Helper()
	raw := a.expect(t, "GET", key, "", 200)
	var result struct{ Rows []recordView }
	if json.Unmarshal([]byte(raw), &result) != nil || len(result.Rows) != 1 || strings.Contains(raw, `"owner"`) {
		t.Fatal("记录条目或字段错误")
	}
	return result.Rows[0]
}

func (a recordClient) public(t *testing.T, key string, status int, want string) {
	t.Helper()
	w := httptest.NewRecorder()
	a.s.Public(w, httptest.NewRequest("GET", "/api/public/datasets/"+key, nil))
	if w.Code != status || status == 200 && w.Body.String() != want {
		t.Fatalf("公开列表错误 %d %.200s", w.Code, w.Body.String())
	}
}

func recordPost(row recordView, published bool, fields string) string {
	return fmt.Sprintf(`{"id":%q,"version":%d,"published":%t,"values":{%s}}`, row.ID, row.Version, published, fields)
}

func recordDelete(row recordView) string {
	return fmt.Sprintf(`{"id":%q,"version":%d}`, row.ID, row.Version)
}

func TestRecordsRolesPublicationAndRestart(t *testing.T) {
	dir := t.TempDir()
	s := openRecordTest(t, dir)
	editor := recordClient{s, "小林", "editor", recordModels()}
	other := recordClient{s, "小周", "editor", recordModels()}
	viewer := recordClient{s, "访客", "viewer", recordModels()}
	admin := recordClient{s, "站长", "admin", recordModels()}
	const fields = `"title":"商品","price":"1.20","secret":"内部","date":"2024-02-29"`
	create := recordPost(recordView{}, false, fields)
	viewer.expect(t, "POST", "posts", create, 403)
	editor.expect(t, "POST", "posts", recordPost(recordView{}, true, fields), 403)
	editor.expect(t, "POST", "posts", create, 200)
	first := editor.one(t, "posts")
	if !first.Editable || first.Version != 1 || first.Published || first.ID == "" || other.one(t, "posts").Editable || viewer.one(t, "posts").Editable {
		t.Fatal("草稿权限或初始版本错误")
	}
	admin.public(t, "posts", 200, "[]")
	admin.public(t, "tags", 404, "")
	admin.public(t, "posts?extra=1", 404, "")
	editor.expect(t, "DELETE", "posts", recordDelete(first), 403)
	other.expect(t, "POST", "posts", recordPost(first, false, fields), 403)
	editor.expect(t, "POST", "posts", recordPost(first, false, fields), 200)
	admin.expect(t, "DELETE", "posts", recordDelete(first), 409)
	admin.expect(t, "POST", "posts", recordPost(first, true, fields), 409)
	admin.expect(t, "POST", "posts", recordPost(editor.one(t, "posts"), true, fields), 200)
	s = openRecordTest(t, dir)
	editor.s, admin.s = s, s
	published := editor.one(t, "posts")
	if published.Editable || !published.Published || published.Version != 3 || !admin.one(t, "posts").Editable {
		t.Fatal("重启后发布状态错误")
	}
	editor.expect(t, "POST", "posts", recordPost(published, false, fields), 403)
	admin.public(t, "posts", 200, `[{"price":"1.20","title":"商品"}]`)
	admin.expect(t, "POST", "posts", recordPost(published, false, fields), 200)
	admin.public(t, "posts", 200, "[]")
	draft := editor.one(t, "posts")
	if !draft.Editable {
		t.Fatal("撤回后草稿归属丢失")
	}
	admin.expect(t, "DELETE", "posts", recordDelete(draft), 200)
	admin.expect(t, "DELETE", "posts", recordDelete(draft), 409)
	admin.s = openRecordTest(t, dir)
	if admin.expect(t, "GET", "posts", "", 200) != `{"rows":[]}` {
		t.Fatal("删除后未持久化空列表")
	}
}

func TestRecordsScopeAndReferences(t *testing.T) {
	dir := t.TempDir()
	a := recordClient{openRecordTest(t, dir), "站长", "admin", recordModels()}
	a.expect(t, "POST", "tags", recordPost(recordView{}, false, `"title":"标签"`), 200)
	tag := a.one(t, "tags")
	fields := `"title":"文章","tag":"` + tag.ID + `"`
	create := recordPost(recordView{}, false, fields)
	limited := recordClient{a.s, "作者", "admin", recordModels()[:1]}
	limited.expect(t, "GET", "tags", "", 403)
	limited.expect(t, "POST", "tags", create, 403)
	limited.expect(t, "POST", "posts", create, 403)
	a.expect(t, "POST", "posts", create, 200)
	a.expect(t, "DELETE", "tags", recordDelete(tag), 409)
	hidden := limited.one(t, "posts")
	if _, ok := hidden.Values["tag"]; ok {
		t.Fatal("泄漏无权读取的关联")
	}
	limited.expect(t, "POST", "posts", recordPost(hidden, false, `"title":"改","tag":""`), 200)
	a.s = openRecordTest(t, dir)
	post := a.one(t, "posts")
	if post.Values["tag"] != tag.ID {
		t.Fatal("隐藏关联被清空")
	}
	a.expect(t, "POST", "posts", recordPost(post, false, `"title":"改"`), 200)
	a.expect(t, "DELETE", "tags", recordDelete(tag), 200)
	a.expect(t, "POST", "posts", create, 400)
}

func TestRecordsInput(t *testing.T) {
	a := recordClient{openRecordTest(t, t.TempDir()), "站长", "admin", recordModels()}
	for _, fields := range []string{
		`"title":null`, `"title":123`, `"title":"  "`, `"title":"一","title":"二"`, `"unknown":""`,
		`"title":"一","date":"2025-02-29"`, `"title":"一","price":"NaN"`, `"title":"一","price":"0x1p3"`,
		`"title":"一","price":"1e309"`, `"title":"一","price":2`, `"title":"一","extra":""`,
	} {
		a.expect(t, "POST", "posts", recordPost(recordView{}, false, fields), 400)
	}
	create := recordPost(recordView{}, false, `"title":"一"`)
	for _, body := range []string{
		create + "{}", strings.Replace(create, `"id"`, `"ID"`, 1), strings.Replace(create, "false", "null", 1),
		strings.Replace(create, `"id"`, `"owner":"别人","id"`, 1), strings.Replace(create, "0", "1", 1),
		strings.Replace(create, `"id":""`, `"id":"", "id":""`, 1),
	} {
		a.expect(t, "POST", "posts", body, 400)
	}
	a.expect(t, "DELETE", "posts", create, 400)
	a.expect(t, "POST", "posts", strings.Repeat("a", recordBytes+1), 413)
	a.expect(t, "POST", "posts", recordPost(recordView{}, true, `"title":"`+strings.Repeat("<", 50000)+`"`), 413)
	a.expect(t, "GET", "%70osts", "", 404)
	a.expect(t, "PUT", "posts", create, 405)
	for _, header := range []string{"X-Studio-CMS", "Content-Type"} {
		r := httptest.NewRequest("POST", "/cms/api/records/posts", strings.NewReader(create))
		r.Header.Set("X-Studio-CMS", "1")
		r.Header.Set("Content-Type", "application/json")
		r.Header.Del(header)
		w := httptest.NewRecorder()
		a.s.Manage(w, r, a.user, a.role, a.models)
		if w.Code < 400 {
			t.Fatal("缺少写入请求头仍成功")
		}
	}
	if a.expect(t, "GET", "posts", "", 200) != `{"rows":[]}` {
		t.Fatal("非法请求改变了内容")
	}
}

func TestRecordsLimitAndConcurrentUpdate(t *testing.T) {
	a := recordClient{openRecordTest(t, t.TempDir()), "站长", "admin", recordModels()}
	body := recordPost(recordView{}, false, `"title":"一"`)
	a.expect(t, "POST", "posts", body, 200)
	update := recordPost(a.one(t, "posts"), true, `"title":"二"`)
	codes := make(chan int, 2)
	for range 2 {
		go func() { codes <- a.send("POST", "posts", update).Code }()
	}
	x, y := <-codes, <-codes
	if !(x == 200 && y == 409 || x == 409 && y == 200) {
		t.Fatalf("并发写入结果：%d %d", x, y)
	}
	for i := 1; i < 100; i++ {
		a.expect(t, "POST", "posts", body, 200)
	}
	a.expect(t, "POST", "posts", body, 409)
	a.public(t, "posts", 200, `[{"price":"","title":"二"}]`)
}

func TestRecordsStorageFailureAndCompatibility(t *testing.T) {
	dir := t.TempDir()
	a := recordClient{openRecordTest(t, dir), "站长", "admin", recordModels()}
	a.expect(t, "POST", "posts", recordPost(recordView{}, true, `"title":"原文","secret":"内部"`), 200)
	row := a.one(t, "posts")
	path := a.s.path
	// 目标为现有目录，rename 必然失败，不依赖运行测试的账号权限。
	a.s.path = dir
	a.expect(t, "POST", "posts", recordPost(row, false, `"title":"更改"`), 500)
	a.public(t, "posts", 200, `[{"price":"","title":"原文"}]`)
	a.s = openRecordTest(t, dir)
	a.public(t, "posts", 200, `[{"price":"","title":"原文"}]`)
	models := recordModels()
	models[0].Publish.Value = "secret"
	if _, err := OpenRecords(dir, models); err == nil {
		t.Fatal("未拒绝变更公开列")
	}
	models = recordModels()
	models[0].Name = "新名称"
	if _, err := OpenRecords(dir, models); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, broken := range []string{
		"{", `{"schemaVersion":2,"collections":{}}`, `{"schemaVersion":1,"collections":null}`,
		strings.Replace(string(raw), `"version":1`, `"version":0`, 1),
		strings.Replace(string(raw), `"title":"原文"`, `"title":null`, 1),
		strings.Replace(string(raw), `"title":"原文"`, `"tag":"missing","title":"原文"`, 1),
	} {
		if err := os.WriteFile(path, []byte(broken), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := OpenRecords(dir, recordModels()); err == nil {
			t.Fatal("未拒绝损坏快照")
		}
		after, err := os.ReadFile(path)
		if err != nil || string(after) != broken {
			t.Fatal("损坏快照被覆盖")
		}
	}
}
