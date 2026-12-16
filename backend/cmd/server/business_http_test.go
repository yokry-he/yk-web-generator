package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/businessdata"
)

func TestBusinessRouteChecksOwnerAndAdminBeforeDataAccess(t *testing.T) {
	project := func(context.Context, string) (builderapp.DocumentProjectAccess, error) {
		return builderapp.DocumentProjectAccess{DocumentID: "doc_1", ProjectID: "project_1", ProjectCreatedBy: "owner"}, nil
	}
	h := withBusinessRoutes(http.NotFoundHandler(), nil, project, nil)
	for _, tc := range []struct {
		endpoint, who string
		want          int
	}{
		{"connections", "", 401}, {"connections", "owner", 403}, {"catalog", "stranger", 404}, {"actions/action_1/preview", "", 401}, {"actions/action_1/preview", "stranger", 404}, {"queries/unknown/preview", "stranger", 404},
	} {
		r := httptest.NewRequest("GET", "/api/builder/documents/doc_1/business/"+tc.endpoint, nil)
		if tc.who != "" {
			a := authn.NewApplicationActor(tc.who, "s", authn.RoleSnapshot{}, []authn.PermissionSnapshot{{Code: "builder.read"}})
			r = r.WithContext(authn.ContextWithApplicationActor(r.Context(), a))
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%s %q status %d want %d", tc.endpoint, tc.who, w.Code, tc.want)
		}
	}
}

func TestUnauthenticatedManagementAPIRequiresPlatformSession(t *testing.T) {
	h := withBusinessRoutes(http.NotFoundHandler(), nil, nil, nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/manage/doc_1/products", nil))
	if w.Code != 401 {
		t.Fatalf("匿名访问管理页返回 %d", w.Code)
	}
}

type productRuntimeFixture struct {
	access, after, next string
	reads, writes       int
}

func (f *productRuntimeFixture) Access(context.Context, string, string) (string, error) {
	return f.access, nil
}
func (f *productRuntimeFixture) Products(_ context.Context, _, _, after string) (businessdata.ProductPage, error) {
	f.after = after
	f.reads++
	return businessdata.ProductPage{Action: businessdata.Action{ID: "act", Name: "商品运营"}, Rows: []businessdata.Product{}, NextCursor: f.next}, nil
}
func (f *productRuntimeFixture) UpdateProduct(context.Context, string, string, businessdata.ProductUpdate) (businessdata.Product, error) {
	f.writes++
	return businessdata.Product{ID: "1", Title: "样例", PriceCents: "10", Revision: "2", Listed: true}, nil
}

func TestProductRuntimeEnforcesPublishedLayoutAndDocumentMembership(t *testing.T) {
	for _, tc := range []struct {
		name, access, permission, block, method, action string
		status                                          int
		writes, reads                                   int
	}{
		{"独立读者", "read", "", "business.table", "GET", "act", 200, 0, 1},
		{"编辑权限不授予项目成员身份", "none", "builder.edit", "business.edit-form", "POST", "act", 403, 0, 0},
		{"只读成员禁止写", "read", "", "business.edit-form", "POST", "act", 403, 0, 0},
		{"表格不可触发写入", "edit", "", "business.table", "POST", "act", 403, 0, 0},
		{"只含表单仍可读", "edit", "", "business.edit-form", "GET", "act", 200, 0, 1},
		{"只含表单仍可写", "edit", "", "business.edit-form", "POST", "act", 200, 1, 0},
		{"禁止替换发布动作", "edit", "", "business.edit-form", "POST", "other", 409, 0, 0},
		{"管理员访问未发布", "none", "settings.manage", "", "GET", "act", 404, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := &productRuntimeFixture{access: tc.access}
			mux := http.NewServeMux()
			mountProductRuntime(mux, f, func(context.Context, string) (string, []string, builder.ManagementColumns, error) {
				if tc.block == "" {
					return "", nil, builder.ManagementColumns{}, builderapp.ErrNotFound
				}
				return "act", []string{tc.block}, builder.ManagementColumns{Base: 1, Tablet: 1, Desktop: 2}, nil
			})
			path := "/api/manage/doc_1/products"
			if tc.method == "POST" {
				path += "/1"
			}
			r := httptest.NewRequest(tc.method, path, strings.NewReader(`{"actionId":"`+tc.action+`","expectedRevision":"1","priceCents":"10","listed":true}`))
			actor := authn.NewApplicationActor("user", "session", authn.RoleSnapshot{}, []authn.PermissionSnapshot{{Code: tc.permission}})
			r = r.WithContext(authn.ContextWithApplicationActor(r.Context(), actor))
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			if tc.method == "GET" && tc.status == 200 && !strings.Contains(w.Body.String(), `"columns":{"base":1,"tablet":1,"desktop":2}`) {
				t.Fatal("缺少已发布的响应式列数")
			}
			if w.Code != tc.status || f.reads != tc.reads || f.writes != tc.writes {
				t.Fatalf("HTTP %d, read=%d, write=%d", w.Code, f.reads, f.writes)
			}
		})
	}
}

func TestProductMutationRemainsBehindOriginAndCSRF(t *testing.T) {
	f := &productRuntimeFixture{access: "edit"}
	mux := http.NewServeMux()
	mountProductRuntime(mux, f, nil)
	verifier := &middlewareAuthorizerStub{err: authn.ErrCSRFRejected}
	h := requireApplicationSession(mux, applicationSessionConfig{Authorizer: verifier, SameOrigin: func(r *http.Request) bool { return r.Header.Get("Origin") == "https://workbench.test" }})
	for _, origin := range []string{"https://other.test", "https://workbench.test"} {
		r := httptest.NewRequest("POST", "/api/manage/doc/products/1", nil)
		r.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "session"})
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 403 || f.writes != 0 {
			t.Fatalf("origin=%s, http=%d, writes=%d", origin, w.Code, f.writes)
		}
	}
	if !verifier.mutate || verifier.calls != 1 {
		t.Fatalf("CSRF 检查次数 %d", verifier.calls)
	}
}

func TestActionPreviewRequiresMemberReadOrAdministrator(t *testing.T) {
	for _, tc := range []struct {
		access, permission string
		status, reads      int
	}{
		{"read", "builder.read", 200, 1}, {"edit", "builder.read", 200, 1}, {"none", "settings.manage", 200, 1}, {"none", "builder.edit", 403, 0},
	} {
		f := &productRuntimeFixture{access: tc.access}
		r := httptest.NewRequest("GET", "/", nil)
		r.SetPathValue("actionID", "act")
		actor := authn.NewApplicationActor("author", "session", authn.RoleSnapshot{}, []authn.PermissionSnapshot{{Code: tc.permission}})
		r = r.WithContext(authn.ContextWithApplicationActor(r.Context(), actor))
		w := httptest.NewRecorder()
		writeActionPreview(w, r, f, "doc_1")
		if w.Code != tc.status || f.reads != tc.reads || f.writes != 0 {
			t.Fatalf("账号 %s/%s 的预览返回 %d，读取 %d，写入 %d", tc.access, tc.permission, w.Code, f.reads, f.writes)
		}
	}
}

func TestProductRuntimeRejectsEmptyOrAmbiguousCursor(t *testing.T) {
	f := &productRuntimeFixture{access: "read"}
	mux := http.NewServeMux()
	mountProductRuntime(mux, f, func(context.Context, string) (string, []string, builder.ManagementColumns, error) {
		return "act", []string{"business.table"}, builder.ManagementColumns{}, nil
	})
	for _, query := range []string{"after=", "after=1&after=2", "after=%zz"} {
		r := httptest.NewRequest("GET", "/api/manage/doc_1/products?"+query, nil)
		actor := authn.NewApplicationActor("member", "s", authn.RoleSnapshot{}, nil)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r.WithContext(authn.ContextWithApplicationActor(r.Context(), actor)))
		if w.Code != 400 || f.reads != 0 {
			t.Fatalf("无效游标 %s 返回 %d，已读次数 %d", query, w.Code, f.reads)
		}
	}
}

func TestProductRuntimeForwardsAndReturnsExactCursor(t *testing.T) {
	f := &productRuntimeFixture{access: "read", next: "9007199254741993"}
	mux := http.NewServeMux()
	mountProductRuntime(mux, f, func(context.Context, string) (string, []string, builder.ManagementColumns, error) {
		return "act", []string{"business.table"}, builder.ManagementColumns{}, nil
	})
	r := httptest.NewRequest("GET", "/api/manage/doc/products?after=9007199254740993", nil)
	actor := authn.NewApplicationActor("member", "session", authn.RoleSnapshot{}, nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r.WithContext(authn.ContextWithApplicationActor(r.Context(), actor)))
	if w.Code != 200 || f.after != "9007199254740993" || !strings.Contains(w.Body.String(), `"nextCursor":"9007199254741993"`) {
		t.Fatalf("游标没有按原始字符串传递: %s %s", f.after, w.Body.String())
	}
}
