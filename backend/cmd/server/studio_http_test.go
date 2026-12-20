package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/studioproject"
)

const (
	studioTestPath   = "/api/studio/projects/p-1"
	studioTestDoc    = `{"name":"官网","kind":"品牌官网","cover":"form","goal":"","pages":["首页"],"roles":["访客"],"rules":"","data":[],"favorite":false,"archived":false,"version":""}`
	studioTestCreate = `{"revision":0,"document":` + studioTestDoc + `}`
)

type studioTestStore struct {
	owner  string
	record studioproject.Record
	calls  int
	err    error
}

func (s *studioTestStore) List(_ context.Context, owner string) ([]studioproject.Record, error) {
	s.calls++
	if owner != s.owner {
		return nil, s.err
	}
	return []studioproject.Record{s.record}, s.err
}

func (s *studioTestStore) Get(_ context.Context, owner, id string) (studioproject.Record, error) {
	s.calls++
	if owner != s.owner || id != s.record.ID {
		return studioproject.Record{}, fmt.Errorf("读取失败: %w", studioproject.ErrNotFound)
	}
	return s.record, s.err
}

func (s *studioTestStore) Save(_ context.Context, owner, id string, expected int64, doc json.RawMessage) (studioproject.Record, error) {
	s.calls++
	if s.err != nil {
		return studioproject.Record{}, s.err
	}
	if s.owner != "" && owner != s.owner {
		return studioproject.Record{}, studioproject.ErrNotFound
	}
	if expected != s.record.Revision {
		return studioproject.Record{}, fmt.Errorf("保存失败: %w", studioproject.ErrConflict)
	}
	s.owner = owner
	s.record = studioproject.Record{ID: id, Revision: expected + 1, Updated: 1234, Document: doc}
	return s.record, nil
}

func studioRequest(h http.Handler, owner, permissions, method, path, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if owner != "" {
		actor := authn.NewApplicationActor(owner, "session", authn.RoleSnapshot{}, permissionSnapshots(strings.Fields(permissions)...))
		r = r.WithContext(authn.ContextWithApplicationActor(r.Context(), actor))
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestStudioStaleAccount(t *testing.T) {
	store := &studioTestStore{}
	h := withStudioRoutes(http.NotFoundHandler(), store)
	r := httptest.NewRequest("GET", studioProjectsPath, nil)
	actor := authn.NewApplicationActor("bob", "session", authn.RoleSnapshot{}, permissionSnapshots("builder.read"))
	r = r.WithContext(authn.ContextWithApplicationActor(r.Context(), actor))
	r.Header.Set("X-Studio-Account", "alice")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusUnauthorized || store.calls != 0 {
		t.Fatal("账号已切换的旧窗口不得读取新账号的项目")
	}
}

func TestStudioOwnerAndCAS(t *testing.T) {
	store := &studioTestStore{}
	h := withStudioRoutes(http.NotFoundHandler(), store)
	check := func(owner, method, path, body string, status int, want string) {
		t.Helper()
		w := studioRequest(h, owner, "builder.read builder.edit", method, path+"?owner=alice", body)
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" || !strings.Contains(w.Body.String(), want) {
			t.Fatalf("%s %s %s: %d %s", owner, method, path, w.Code, w.Body)
		}
	}
	check("alice", "GET", studioProjectsPath, "", 200, `{"projects":[]}`)
	check("alice", "PUT", studioTestPath, studioTestCreate, 200, `"revision":1`)
	if store.calls != 2 || store.owner != "alice" || store.record.ID != "p-1" || string(store.record.Document) != studioTestDoc {
		t.Fatalf("创建入参错误：%+v", store)
	}
	check("alice", "PUT", studioTestPath, studioTestCreate, 409, "revision_conflict")
	check("bob", "GET", studioProjectsPath, "", 200, `{"projects":[]}`)
	check("bob", "GET", studioTestPath, "", 404, "project_not_found")
	update := `{"document":` + strings.Replace(studioTestDoc, "官网", "新官网", 1) + `,"revision":1}`
	check("bob", "PUT", studioTestPath, update, 404, "project_not_found")
	check("alice", "PUT", studioTestPath, update, 200, `"revision":2`)
	check("alice", "GET", studioTestPath, "", 200, `"document":{"name":"新官网"`)
	check("alice", "GET", studioProjectsPath, "", 200, `{"projects":[{"id":"p-1","revision":2,"updated":1234,`)
}

func TestStudioAuthorization(t *testing.T) {
	store := &studioTestStore{}
	h := withStudioRoutes(http.NotFoundHandler(), store)
	for _, tc := range []struct {
		actor, permissions, method, path string
		status                           int
	}{
		{"", "", "GET", studioProjectsPath, 401},
		{"", "", "PUT", studioTestPath, 401},
		{"alice", "builder.edit", "GET", studioTestPath, 403},
		{"alice", "settings.manage", "GET", studioProjectsPath, 403},
		{"alice", "builder.read builder.write", "PUT", studioTestPath, 403},
		{"alice", "builder.edit", "PUT", studioProjectsPath, 405},
		{"alice", "builder.read", "DELETE", studioTestPath, 405},
		{"alice", "builder.read", "GET", studioProjectsPath + "/bad.id", 400},
		{"alice", "builder.read", "GET", studioTestPath + "/extra", 404},
	} {
		w := studioRequest(h, tc.actor, tc.permissions, tc.method, tc.path, studioTestCreate)
		if w.Code != tc.status || store.calls != 0 {
			t.Errorf("%+v: %d %s，存储调用 %d", tc, w.Code, w.Body, store.calls)
		}
	}

	auth := &appearanceTestAuth{}
	auth.actor = authn.NewApplicationActor("alice", "session", authn.RoleSnapshot{}, permissionSnapshots("builder.edit"))
	protected := requireApplicationSession(h, auth.applicationSessionConfig())
	for _, tc := range []struct {
		cookie       bool
		origin, csrf string
		status       int
	}{
		{false, "http://example.com", "csrf", 401},
		{true, "", "csrf", 403},
		{true, "http://example.com", "", 403},
		{true, "http://example.com", "csrf", 200},
	} {
		r := httptest.NewRequest("PUT", studioTestPath, strings.NewReader(studioTestCreate))
		if tc.cookie {
			r.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "session"})
		}
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("X-CSRF-Token", tc.csrf)
		w := httptest.NewRecorder()
		protected.ServeHTTP(w, r)
		if w.Code != tc.status || tc.status != 200 && store.calls != 0 {
			t.Fatalf("会话校验 %+v: %d %s", tc, w.Code, w.Body)
		}
	}
}

func TestStudioInputAndLimits(t *testing.T) {
	store := &studioTestStore{}
	h := withStudioRoutes(http.NotFoundHandler(), store)
	for _, body := range []string{
		"", "null", "{}", studioTestCreate + "{}", studioTestCreate + "!",
		`{"revision":0}`, `{"revision":0,"document":[]}`,
		`{"document":` + studioTestDoc + `}`,
		`{"owner":"bob",` + studioTestCreate[1:],
		`{"revision":2,` + studioTestCreate[1:],
		strings.Replace(studioTestCreate, "0", "null", 1),
		strings.Replace(studioTestCreate, "0", "-1", 1),
		strings.Replace(studioTestCreate, "0", "1.2", 1),
		strings.Replace(studioTestCreate, "0", "9223372036854775808", 1),
	} {
		w := studioRequest(h, "alice", "builder.edit", "PUT", studioTestPath, body)
		if w.Code != 400 || store.calls != 0 || !json.Valid(w.Body.Bytes()) {
			t.Errorf("无效请求 %q: %d %s", body, w.Code, w.Body)
		}
	}
	full := studioTestCreate + strings.Repeat(" ", (1<<20)-len(studioTestCreate))
	if w := studioRequest(h, "alice", "builder.edit", "PUT", studioTestPath, full+" "); w.Code != 413 || store.calls != 0 {
		t.Fatalf("超限请求: %d %s", w.Code, w.Body)
	}
	if w := studioRequest(h, "alice", "builder.edit", "PUT", studioTestPath, full); w.Code != 200 || store.calls != 1 {
		t.Fatalf("恰好 1 MiB: %d %s", w.Code, w.Body)
	}
}

func TestStudioDesignSave(t *testing.T) {
	store := &studioTestStore{}
	h := withStudioRoutes(http.NotFoundHandler(), store)
	const design = `,"design":{"schemaVersion":1,"pages":[{"id":"home","name":"首页","nodes":[{"id":"go","kind":"button","href":"","text":"前往","style":{},"children":[]}]},{"id":"other","name":"其他","nodes":[]}]}}`
	doc := strings.Replace(strings.TrimSuffix(studioTestDoc, "}"), `["首页"]`, `["首页","其他"]`, 1) + design
	for _, tc := range []struct {
		revision int
		href     string
		status   int
	}{
		{0, "", 200},
		{1, "other", 400},
		{1, "#other", 200},
	} {
		document := strings.Replace(doc, `"href":""`, `"href":"`+tc.href+`"`, 1)
		body := fmt.Sprintf(`{"revision":%d,"document":%s}`, tc.revision, document)
		w := studioRequest(h, "alice", "builder.edit", "PUT", studioTestPath, body)
		if w.Code != tc.status {
			t.Fatalf("链接 %q 返回 %d: %s", tc.href, w.Code, w.Body)
		}
		if tc.status == 400 {
			if store.calls != 1 || !strings.Contains(w.Body.String(), "invalid_document") {
				t.Fatal("无效链接应在调用存储前被拒绝")
			}
		} else if string(store.record.Document) != document {
			t.Fatal("保存时应保留原始链接")
		}
	}
}

func TestStudioStoreFailure(t *testing.T) {
	h := withStudioRoutes(http.NotFoundHandler(), nil)
	if w := studioRequest(h, "alice", "builder.read", "GET", studioProjectsPath, ""); w.Code != 503 {
		t.Fatalf("未装配存储: %d", w.Code)
	}
	h = withStudioRoutes(http.NotFoundHandler(), &studioTestStore{err: errors.New("内部详情")})
	if w := studioRequest(h, "alice", "builder.edit", "PUT", studioTestPath, studioTestCreate); w.Code != 500 || strings.Contains(w.Body.String(), "内部详情") {
		t.Fatalf("存储错误: %d %s", w.Code, w.Body)
	}
}
