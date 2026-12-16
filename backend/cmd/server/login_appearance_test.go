package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/authn"
)

type appearanceTestStore struct{ snapshot authn.LoginAppearance }

func (s *appearanceTestStore) ReadLoginAppearance(context.Context) (authn.LoginAppearance, error) {
	return s.snapshot, nil
}
func (s *appearanceTestStore) PublishLoginAppearance(_ context.Context, p authn.LoginAppearance) (authn.LoginAppearance, error) {
	if !p.ValidFor(authn.DefaultLoginAppearance()) {
		return authn.LoginAppearance{}, authn.ErrInvalidLoginAppearance
	}
	if p.Revision != s.snapshot.Revision {
		return authn.LoginAppearance{}, authn.ErrLoginAppearanceConflict
	}
	p.Revision++
	s.snapshot = p
	return p, nil
}

type appearanceTestAuth struct{ serverTestAuthHandler }

func (s *appearanceTestAuth) applicationSessionConfig() applicationSessionConfig {
	return applicationSessionConfig{Authorizer: s, SameOrigin: func(r *http.Request) bool { return r.Header.Get("Origin") == "http://example.com" }}
}
func (s *appearanceTestAuth) AuthorizeApplicationRequest(_ context.Context, _ string, csrf string, mutation bool) (authn.AuthorizedApplicationRequest, error) {
	if mutation && csrf != "csrf" {
		return authn.AuthorizedApplicationRequest{}, authn.ErrCSRFRejected
	}
	return authn.AuthorizedApplicationRequest{Actor: s.actor}, nil
}

func TestLoginAppearancePublicationHTTP(t *testing.T) {
	store := &appearanceTestStore{snapshot: authn.DefaultLoginAppearance()}
	auth := &appearanceTestAuth{}
	auth.actor = authn.NewApplicationActor("creator", "session", authn.RoleSnapshot{}, nil)
	h := newServerHTTPHandler(slog.Default(), builderRuntime{handler: disabledBuilderHandler(), authHandler: auth, loginAppearance: store})
	request := func(method, path, body string, cookie bool, origin, csrf string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if cookie {
			r.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "session"})
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		r.Header.Set("X-CSRF-Token", csrf)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	read := func(want authn.LoginAppearance) {
		t.Helper()
		w := request("GET", "/api/auth/login-appearance", "", false, "", "")
		var got authn.LoginAppearance
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || !reflect.DeepEqual(got, want) {
			t.Fatalf("公开快照 %d %s，错误 %v", w.Code, w.Body, err)
		}
	}
	read(authn.DefaultLoginAppearance())
	const publish = "/api/settings/login-appearance"
	const body = `{"enabledIds":["login-paper","login-ink"],"defaultId":"login-ink","revision":0}`
	if w := request("PUT", publish, body, true, "http://example.com", "csrf"); w.Code != 403 || !strings.Contains(w.Body.String(), "permission_denied") {
		t.Fatalf("无设置权限的账号发布结果 %d %s", w.Code, w.Body)
	}
	auth.actor = authn.NewApplicationActor("admin", "session", authn.RoleSnapshot{}, permissionSnapshots("settings.manage"))
	for _, c := range []struct {
		cookie       bool
		origin, csrf string
		want         int
	}{
		{false, "http://example.com", "csrf", 401},
		{true, "", "csrf", 403},
		{true, "http://example.com", "", 403},
	} {
		if w := request("PUT", publish, body, c.cookie, c.origin, c.csrf); w.Code != c.want {
			t.Fatalf("权限校验 %+v: %d %s", c, w.Code, w.Body)
		}
	}
	for _, invalid := range []string{
		`{}`,
		`{"enabledIds":[],"defaultId":"login-ink","revision":0}`,
		`{"enabledIds":["login-paper","login-paper"],"defaultId":"login-paper","revision":0}`,
		`{"enabledIds":["unknown"],"defaultId":"unknown","revision":0}`,
		`{"enabledIds":["login-ink"],"defaultId":"login-paper","revision":0}`,
		`{"enabledIds":["login-ink"],"defaultId":"login-ink"}`,
		body + "{}",
	} {
		if w := request("PUT", publish, invalid, true, "http://example.com", "csrf"); w.Code != 400 {
			t.Fatalf("无效输入 %s: %d %s", invalid, w.Code, w.Body)
		}
	}
	read(authn.DefaultLoginAppearance())
	w := request("PUT", publish, body, true, "http://example.com", "csrf")
	want := authn.LoginAppearance{EnabledIDs: []string{"login-paper", "login-ink"}, DefaultID: "login-ink", Revision: 1}
	var got authn.LoginAppearance
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || w.Code != 200 || !reflect.DeepEqual(got, want) {
		t.Fatalf("发布返回 %d %s，错误 %v", w.Code, w.Body, err)
	}
	if w = request("PUT", publish, body, true, "http://example.com", "csrf"); w.Code != 409 {
		t.Fatalf("过期版本 %d %s", w.Code, w.Body)
	}
	read(want)
}
