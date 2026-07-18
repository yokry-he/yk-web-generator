package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"yk-web-generator/backend/internal/authn"
)

type middlewareAuthorizerStub struct {
	result authn.AuthorizedApplicationRequest
	err    error
	calls  int
	token  string
	csrf   string
	mutate bool
}

func (s *middlewareAuthorizerStub) AuthorizeApplicationRequest(_ context.Context, token, csrf string, mutation bool) (authn.AuthorizedApplicationRequest, error) {
	s.calls++
	s.token, s.csrf, s.mutate = token, csrf, mutation
	return s.result, s.err
}

func TestPublicEndpointClassifierUsesExactMethodAndPathTemplates(t *testing.T) {
	public := []struct{ method, path string }{
		{http.MethodGet, "/api/health"},
		{http.MethodGet, "/api/auth/config"},
		{http.MethodPost, "/api/auth/password"},
		{http.MethodPost, "/api/login"},
		{http.MethodPost, "/api/auth/exchange"},
		{http.MethodGet, "/api/auth/session"},
		{http.MethodPost, "/api/auth/logout"},
		{http.MethodPost, "/api/auth/otp/request"},
		{http.MethodPost, "/api/auth/otp/verify"},
		{http.MethodGet, "/api/auth/dev/inbox"},
		{http.MethodGet, "/api/auth/oauth/google/callback"},
		{http.MethodGet, "/api/auth/oauth/github/callback"},
		{http.MethodGet, "/api/auth/brand/assets/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"},
	}
	for _, test := range public {
		r := httptest.NewRequest(test.method, test.path, nil)
		if !isPublicEndpoint(r) {
			t.Errorf("expected public: %s %s", test.method, test.path)
		}
	}

	private := []struct{ method, path string }{
		{http.MethodPost, "/api/health"},
		{http.MethodGet, "/api/health/"},
		{http.MethodGet, "/api/healthcheck"},
		{http.MethodGet, "/api/auth/config/extra"},
		{http.MethodGet, "/api/auth/brand"},
		{http.MethodPost, "/api/auth/password-reset/request"},
		{http.MethodGet, "/api/auth/otp/request"},
		{http.MethodGet, "/api/auth/otp/verify"},
		{http.MethodPost, "/api/auth/dev/inbox"},
		{http.MethodGet, "/api/auth/dev/inbox/"},
		{http.MethodPost, "/api/auth/password/reset/request"},
		{http.MethodPost, "/api/auth/password/reset/verify"},
		{http.MethodPost, "/api/auth/password/reset/confirm"},
		{http.MethodGet, "/api/auth/oauth/google/start"},
		{http.MethodGet, "/api/auth/oauth/github/start"},
		{http.MethodGet, "/api/auth/oauth/evil/start"},
		{http.MethodPost, "/api/auth/oauth/google/start"},
		{http.MethodGet, "/api/auth/brand/assets/not-a-hash"},
		{http.MethodGet, "/api/auth/brand/assets/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/extra"},
		{http.MethodGet, "/api/%68ealth"},
		{http.MethodGet, "/api/projects"},
		{http.MethodGet, "/api/unknown"},
	}
	for _, test := range private {
		r := httptest.NewRequest(test.method, test.path, nil)
		if isPublicEndpoint(r) {
			t.Errorf("unexpected public: %s %s rawPath=%q", test.method, test.path, r.URL.RawPath)
		}
	}
}

func TestApplicationSessionMiddlewareRejectsCredentialsAndInjectsTypedActor(t *testing.T) {
	actor := authn.NewApplicationActor("user-1", "session-1", authn.RoleSnapshot{ID: "role-1", Name: "creator"}, []authn.PermissionSnapshot{{Code: "builder.read"}})
	stub := &middlewareAuthorizerStub{result: authn.AuthorizedApplicationRequest{Actor: actor, ExpiresAt: time.Now().Add(time.Hour)}}
	nextCalls := 0
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		nextCalls++
		got, ok := authn.ApplicationActorFromContext(r.Context())
		if !ok || got.UserID != "user-1" || !got.HasPermission("builder.read") {
			t.Fatalf("actor missing from context: %+v ok=%v", got, ok)
		}
		w.WriteHeader(http.StatusNoContent)
	})
	handler := requireApplicationSession(next, applicationSessionConfig{Authorizer: stub, CookieName: authSessionCookieName, SameOrigin: func(*http.Request) bool { return true }})

	request := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
	request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie-secret"})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || nextCalls != 1 || stub.calls != 1 || stub.token != "cookie-secret" || stub.mutate {
		t.Fatalf("code=%d next=%d stub=%+v", response.Code, nextCalls, stub)
	}

	for _, test := range []struct {
		name       string
		path       string
		cookie     bool
		authorize  string
		serviceErr error
		want       int
		wantNext   int
	}{
		{name: "missing cookie", path: "/api/projects", want: http.StatusUnauthorized},
		{name: "bearer on business", path: "/api/projects", cookie: true, authorize: "Bearer legacy", want: http.StatusUnauthorized},
		{name: "mixed credentials", path: "/api/projects", cookie: true, authorize: "Bearer legacy", want: http.StatusUnauthorized},
		{name: "invalid cookie", path: "/api/projects", cookie: true, serviceErr: authn.ErrUnauthorized, want: http.StatusUnauthorized},
	} {
		t.Run(test.name, func(t *testing.T) {
			stub.err, stub.calls = test.serviceErr, 0
			r := httptest.NewRequest(http.MethodGet, test.path, nil)
			if test.cookie {
				r.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie-secret"})
			}
			r.Header.Set("Authorization", test.authorize)
			before := nextCalls
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != test.want || nextCalls != before {
				t.Fatalf("code=%d next delta=%d", w.Code, nextCalls-before)
			}
		})
	}
}

func TestApplicationSessionMiddlewareEnforcesOriginAndCSRFFirstOnMutations(t *testing.T) {
	stub := &middlewareAuthorizerStub{err: authn.ErrCSRFRejected}
	nextCalled := false
	handler := requireApplicationSession(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { nextCalled = true }), applicationSessionConfig{Authorizer: stub, CookieName: authSessionCookieName, SameOrigin: func(r *http.Request) bool { return r.Header.Get("Origin") == "https://app.example" }})

	for _, test := range []struct {
		name, origin, csrf string
		want               int
		wantCalls          int
	}{
		{name: "missing origin", csrf: "csrf", want: http.StatusForbidden},
		{name: "null origin", origin: "null", csrf: "csrf", want: http.StatusForbidden},
		{name: "cross origin", origin: "https://evil.example", csrf: "csrf", want: http.StatusForbidden},
		{name: "wrong csrf", origin: "https://app.example", csrf: "wrong", want: http.StatusForbidden, wantCalls: 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			stub.calls = 0
			r := httptest.NewRequest(http.MethodPost, "/api/projects/generate", nil)
			r.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie"})
			r.Header.Set("Origin", test.origin)
			r.Header.Set("X-CSRF-Token", test.csrf)
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != test.want || stub.calls != test.wantCalls || nextCalled {
				t.Fatalf("code=%d calls=%d next=%v", w.Code, stub.calls, nextCalled)
			}
		})
	}
}

func TestApplicationSessionMiddlewareRejectsDuplicateSessionCookiesBeforeAuthorization(t *testing.T) {
	stub := &middlewareAuthorizerStub{}
	nextCalled := false
	handler := requireApplicationSession(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { nextCalled = true }), applicationSessionConfig{Authorizer: stub, CookieName: authSessionCookieName, SameOrigin: func(*http.Request) bool { return true }})
	request := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
	request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "one"})
	request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "two"})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized || stub.calls != 0 || nextCalled {
		t.Fatalf("status=%d authorizer=%d next=%v", response.Code, stub.calls, nextCalled)
	}
}

func TestApplicationSessionMiddlewarePublicRoutesNeverSelectAuthorizationIdentity(t *testing.T) {
	stub := &middlewareAuthorizerStub{}
	handler := requireApplicationSession(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }), applicationSessionConfig{Authorizer: stub, CookieName: authSessionCookieName, SameOrigin: func(*http.Request) bool { return true }})

	request := httptest.NewRequest(http.MethodGet, "/api/auth/config", nil)
	request.Header.Set("Authorization", "Bearer legacy")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized || stub.calls != 0 {
		t.Fatalf("code=%d authorizer calls=%d", response.Code, stub.calls)
	}

	stub.err = errors.New("must not be called")
	request = httptest.NewRequest(http.MethodGet, "/api/auth/config", nil)
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || stub.calls != 0 {
		t.Fatalf("code=%d authorizer calls=%d", response.Code, stub.calls)
	}
}

func TestPublicHTTPHeadersCannotInjectAnApplicationActor(t *testing.T) {
	stub := &middlewareAuthorizerStub{}
	nextCalled := false
	handler := requireApplicationSession(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		nextCalled = true
		if _, ok := authn.ApplicationActorFromContext(r.Context()); ok {
			t.Fatal("HTTP headers injected an application actor")
		}
		w.WriteHeader(http.StatusNoContent)
	}), applicationSessionConfig{Authorizer: stub, CookieName: authSessionCookieName, SameOrigin: func(*http.Request) bool { return true }})
	request := httptest.NewRequest(http.MethodGet, "/api/auth/config", nil)
	request.Header.Set("X-Application-Actor", "admin")
	request.Header.Set("X-Application-Session", "session")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || !nextCalled || stub.calls != 0 {
		t.Fatalf("status=%d next=%v authorizer=%d", response.Code, nextCalled, stub.calls)
	}
}
