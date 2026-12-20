package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/platform"
	"yk-web-generator/backend/internal/studioai"
)

type studioAIStub func(context.Context, studioai.Request, func(string) error) (studioai.Usage, error)

func (f studioAIStub) Model() string { return "deepseek-flash" }
func (f studioAIStub) Stream(ctx context.Context, input studioai.Request, emit func(string) error) (studioai.Usage, error) {
	return f(ctx, input, emit)
}

type studioAIProStub struct{ studioAIStub }

func (studioAIProStub) Model() string { return "deepseek-v4-pro" }

func TestStudioAIModelSelection(t *testing.T) {
	service := platform.NewService(platform.Config{})
	t.Cleanup(setPlatformServiceForTest(service))
	cases := map[string]struct{ body, model string }{
		"omitted": {`{"prompt":"omitted"}`, "deepseek-v4-pro"},
		"flash":   {`{"model":"deepseek-flash","prompt":"flash"}`, "deepseek-flash"},
		"pro":     {`{"prompt":"pro","model":"deepseek-v4-pro"}`, "deepseek-v4-pro"},
	}
	h := &studioAIHandler{client: studioAIProStub{func(ctx context.Context, input studioai.Request, emit func(string) error) (studioai.Usage, error) {
		if input.Model != cases[input.Prompt].model {
			t.Error("提示词与所选模型不匹配")
		}
		return studioai.Usage{}, emit(`{"styles":[]}`)
	}}}
	start := make(chan struct{})
	results := make(chan int, len(cases))
	for user, tc := range cases {
		go func() {
			<-start
			results <- studioRequest(h, user, "builder.edit", "POST", "/api/studio/ai", tc.body).Code
		}()
	}
	close(start)
	for range cases {
		if code := <-results; code != 200 {
			t.Errorf("模型选择失败：%d", code)
		}
	}
	events := service.AuditEvents()
	if len(events) != len(cases) {
		t.Fatal("生成审计数量错误")
	}
	for _, event := range events {
		if event.ResourceID != cases[event.ActorID].model || len(event.Detail) != 0 {
			t.Fatal("审计应记录实际模型且不包含请求内容")
		}
	}
	w := studioRequest(h, "alice", "builder.read", "GET", "/api/studio/ai", "")
	if w.Code != 200 || strings.TrimSpace(w.Body.String()) != `{"enabled":true,"model":"deepseek-v4-pro","models":["deepseek-flash","deepseek-v4-pro"]}` {
		t.Fatal("单次选择不应影响默认模型和候选顺序")
	}
}

func TestStudioAIProtectedRoute(t *testing.T) {
	service := platform.NewService(platform.Config{})
	t.Cleanup(setPlatformServiceForTest(service))
	auth := &appearanceTestAuth{}
	calls := 0
	var w *httptest.ResponseRecorder
	client := studioAIStub(func(ctx context.Context, input studioai.Request, emit func(string) error) (studioai.Usage, error) {
		calls++
		if _, ok := ctx.Deadline(); !ok || input.Prompt != "请求原文" || input.Model != "deepseek-flash" {
			t.Fatal("提示词、默认模型或超时错误")
		}
		if err := emit("{\n"); err != nil || !w.Flushed || w.Body.String() != "{\"delta\":\"{\\n\"}\n" {
			t.Fatal("首帧未及时刷新")
		}
		return studioai.Usage{Input: 12, Output: 4}, emit(`"pages":[]}`)
	})
	h := newServerHTTPHandler(slog.Default(), builderRuntime{handler: http.NotFoundHandler(), authHandler: auth, studioAI: client})
	for _, tc := range []struct {
		method, permission, origin, csrf, account string
		status                                    int
	}{
		{"GET", "builder.read", "", "", "", 200},
		{"GET", "builder.edit", "", "", "", 403},
		{"POST", "", "http://example.com", "csrf", "", 401},
		{"POST", "builder.read", "http://example.com", "csrf", "", 403},
		{"POST", "builder.edit", "", "csrf", "", 403},
		{"POST", "builder.edit", "http://example.com", "", "", 403},
		{"POST", "builder.edit", "http://example.com", "csrf", "other", 401},
		{"POST", "builder.edit", "http://example.com", "csrf", "alice", 200},
	} {
		r := httptest.NewRequest(tc.method, "/api/studio/ai", strings.NewReader(`{"prompt":"请求原文"}`))
		if tc.permission != "" {
			auth.actor = authn.NewApplicationActor("alice", "session", authn.RoleSnapshot{}, permissionSnapshots(tc.permission))
			r.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "session"})
		}
		if tc.origin != "" {
			r.Header.Set("Origin", tc.origin)
		}
		r.Header.Set("X-CSRF-Token", tc.csrf)
		r.Header.Set("X-Studio-Account", tc.account)
		w = httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.status || tc.status != 200 && (calls != 0 || !json.Valid(w.Body.Bytes())) {
			t.Fatalf("请求 %+v: %d %s", tc, w.Code, w.Body)
		}
		if tc.status == 200 {
			if w.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("响应不能缓存")
			}
			if tc.method == "GET" && strings.TrimSpace(w.Body.String()) != `{"enabled":true,"model":"deepseek-flash","models":["deepseek-flash","deepseek-v4-pro"]}` {
				t.Fatal("读取配置失败")
			}
		}
	}
	want := `{"delta":"{\n"}
{"delta":"\"pages\":[]}"}
{"done":true,"usage":{"input":12,"output":4}}
`
	if calls != 1 || w.Header().Get("Content-Type") != "application/x-ndjson" || w.Body.String() != want {
		t.Fatalf("响应不符合协议：%s", w.Body)
	}
	events := service.AuditEvents()
	if len(events) != 1 || events[0].Outcome != "success" || len(events[0].Detail) != 0 {
		t.Fatal("审计异常")
	}
}

func TestStudioAIInputAndQuota(t *testing.T) {
	h := &studioAIHandler{}
	req := func(method, body string) *httptest.ResponseRecorder {
		return studioRequest(h, "alice", "builder.read builder.edit", method, "/api/studio/ai", body)
	}
	if w := req("GET", ""); w.Code != 200 || strings.TrimSpace(w.Body.String()) != `{"enabled":false}` {
		t.Fatal("默认应关闭")
	}
	if w := req("POST", ""); w.Code != 503 {
		t.Fatal("不应生成")
	}
	if w := req("DELETE", ""); w.Code != 405 || w.Header().Get("Allow") != "GET, POST" {
		t.Fatal("方法未限制")
	}
	h.client = studioAIStub(func(context.Context, studioai.Request, func(string) error) (studioai.Usage, error) {
		t.Fatal("不应发起请求")
		return studioai.Usage{}, nil
	})
	for _, body := range []string{
		"", "null", "{}", `{"prompt":1}`, `{"prompt":" "}`, `{"prompt":"a"}{}`, `{"prompt":"a","prompt":"a"}`, "\xff",
		`{"model":"deepseek-flash"}`, `{"prompt":"a","model":"x"}`, `{"prompt":"a","model":""}`,
		`{"prompt":"a","model":null}`, `{"prompt":"a","model":42}`, `{"prompt":"a","model":["deepseek-flash"]}`,
		`{"prompt":"a","model":" deepseek-flash"}`, `{"prompt":"a","model":"DEEPSEEK-FLASH"}`,
		`{"prompt":"a","Model":"deepseek-flash"}`, `{"prompt":"a","model":"deepseek-v4-pro","\u006dodel":"deepseek-flash"}`,
		`{"prompt":"a","model":"deepseek-flash","apiKey":"不回显"}`, `{"prompt":"a","url":"不回显"}`,
		`{"prompt":"a","model":"deepseek-flash\r\n不回显"}`,
	} {
		if w := req("POST", body); w.Code != 400 || strings.Contains(w.Body.String(), "不回显") {
			t.Errorf("%q: %d", body, w.Code)
		}
	}
	if len(h.recent) != 0 {
		t.Fatal("非法输入不应占用生成配额")
	}
	for _, body := range []string{strings.Repeat(" ", 65537), `{"prompt":"` + strings.Repeat("a", 32769) + `"}`} {
		if w := req("POST", body); w.Code != 413 {
			t.Fatal("未限制大小")
		}
	}
	now := time.Now()
	for i := range 60 {
		user := fmt.Sprintf("user%d", i/6)
		if i < 6 {
			user = "alice"
		}
		if !h.allow(user, now) {
			t.Fatal("过早限流")
		}
		if i == 5 {
			if w := req("POST", `{"prompt":"a"}`); w.Code != 429 || w.Header().Get("Retry-After") == "" {
				t.Fatal("账号限流失效")
			}
		}
	}
	if h.allow("bob", now) || !h.allow("alice", now.Add(time.Minute)) {
		t.Fatal("全局限流或过期异常")
	}
}

func TestStudioAIStreamErrors(t *testing.T) {
	service := platform.NewService(platform.Config{})
	t.Cleanup(setPlatformServiceForTest(service))
	for _, tc := range []struct {
		partial bool
		err     error
		status  int
	}{
		{false, studioai.ErrBusy, 429}, {false, context.DeadlineExceeded, 504}, {false, errors.New("内部信息"), 502},
		{true, errors.New("内部信息"), 200}, {true, fmt.Errorf("内部信息: %w", context.DeadlineExceeded), 200},
	} {
		h := &studioAIHandler{client: studioAIStub(func(ctx context.Context, input studioai.Request, emit func(string) error) (studioai.Usage, error) {
			if tc.partial {
				if err := emit("{"); err != nil {
					t.Fatal(err)
				}
			}
			return studioai.Usage{}, tc.err
		})}
		w := studioRequest(h, "alice", "builder.edit", "POST", "/api/studio/ai", `{"prompt":"私有原文"}`)
		body := w.Body.String()
		if w.Code != tc.status || strings.Contains(body, "内部信息") || strings.Contains(body, "私有原文") || strings.Contains(body, "done") {
			t.Fatalf("错误响应：%s", body)
		}
		if errors.Is(tc.err, context.DeadlineExceeded) && !strings.Contains(body, "超时") {
			t.Fatal("超时应返回明确的安全提示")
		}
		if tc.partial {
			if !strings.Contains(body, "\n{\"error\":\"创作") || strings.Count(body, "\n") != 2 {
				t.Fatalf("应发送错误终帧：%s", body)
			}
		} else if !json.Valid(w.Body.Bytes()) || !strings.Contains(body, `"code"`) {
			t.Fatal("应返回平台 JSON 错误")
		}
	}
	if events := service.AuditEvents(); len(events) != 5 {
		t.Fatal("每次失败应审计一次")
	} else {
		for _, event := range events {
			if event.Outcome != "failure" || len(event.Detail) != 0 {
				t.Fatal("失败审计不得包含请求或错误详情")
			}
		}
	}
}

func TestStudioAIUploadTimeout(t *testing.T) {
	r := httptest.NewRequest("POST", "/api/studio/ai", io.MultiReader(
		strings.NewReader(`{"prompt":"私有原文`), iotest.ErrReader(context.DeadlineExceeded)))
	w := httptest.NewRecorder()
	if _, ok := readStudioAIRequest(w, r); ok || w.Code != 408 || strings.Contains(w.Body.String(), "私有原文") {
		t.Fatal("超时的半份请求应返回 408，不得回显原文")
	}
}

func TestStudioAIConcurrentQuota(t *testing.T) {
	service := platform.NewService(platform.Config{})
	t.Cleanup(setPlatformServiceForTest(service))
	h := &studioAIHandler{client: studioAIStub(func(ctx context.Context, input studioai.Request, emit func(string) error) (studioai.Usage, error) {
		return studioai.Usage{Input: 1, Output: 2}, emit(`{"flows":[]}`)
	})}
	// 12 个账号各同时请求 10 次，分别触及账号和进程配额。
	results := make(chan int, 120)
	start := make(chan struct{})
	for i := range cap(results) {
		go func() {
			<-start
			w := studioRequest(h, fmt.Sprintf("user%d", i%12), "builder.edit", "POST", "/api/studio/ai", `{"prompt":"交互编排"}`)
			results <- w.Code
		}()
	}
	close(start)
	count := map[int]int{}
	for range cap(results) {
		count[<-results]++
	}
	events := service.AuditEvents()
	if count[200] != 60 || count[429] != 60 || len(events) != 60 {
		t.Fatalf("并发限流或调用次数异常：%v，审计 %d 次", count, len(events))
	}
	perUser := map[string]int{}
	for _, event := range events {
		perUser[event.ActorID]++
		if perUser[event.ActorID] > 6 || event.Outcome != "success" {
			t.Fatal("账号配额或流输出异常")
		}
	}
}
