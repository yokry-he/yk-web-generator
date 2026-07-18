package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/authn"
)

type authHTTPServiceStub struct {
	issued        authn.IssuedSession
	err           error
	logoutErr     error
	logoutCalls   int
	passwordCalls int
}

func (s *authHTTPServiceStub) PasswordLogin(context.Context, authn.NormalizedContact, []byte) (authn.IssuedSession, error) {
	s.passwordCalls++
	return s.issued, s.err
}

func TestAuthHTTPTrustedProxyClientIPSelectionAndPruning(t *testing.T) {
	if _, err := NewAuthHTTP(&authHTTPServiceStub{}, AuthHTTPConfig{TrustedProxyCIDRs: "not-a-cidr"}); err == nil {
		t.Fatal("invalid trusted proxy CIDR did not fail startup configuration")
	}
	now := time.Now().UTC()
	clockNow := now
	service := &authHTTPServiceStub{err: authn.ErrInvalidCredentials}
	handler, err := NewAuthHTTP(service, AuthHTTPConfig{LoginIPCapacity: 1, LoginIPWindow: time.Minute, Now: func() time.Time { return clockNow }, TrustedProxyCIDRs: "10.0.0.0/8, 2001:db8::/32"})
	if err != nil {
		t.Fatal(err)
	}
	request := func(contact, remote, xff string) *http.Request {
		r := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"contact":"`+contact+`","password":"x"}`))
		r.Header.Set("Origin", "https://example.com")
		r.Header.Set("Content-Type", "application/json")
		r.RemoteAddr = remote
		if xff != "" {
			r.Header.Set("X-Forwarded-For", xff)
		}
		return r
	}
	for _, r := range []*http.Request{request("a@example.com", "10.0.0.2:1234", "198.51.100.8, 10.0.0.3"), request("b@example.com", "10.0.0.2:1234", "198.51.100.8, 10.0.0.4")} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, r)
		if r.URL != nil && strings.Contains(r.Header.Get("X-Forwarded-For"), "10.0.0.4") && response.Code != 429 {
			t.Fatalf("trusted chain status=%d", response.Code)
		}
	}
	clockNow = clockNow.Add(2 * time.Minute)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request("c@example.com", "10.0.0.2:1234", "203.0.113.9"))
	if response.Code != 401 {
		t.Fatalf("post-prune status=%d", response.Code)
	}
	// An untrusted direct peer cannot spoof another client with XFF.
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request("d@example.com", "192.0.2.5:1234", "203.0.113.10"))
	if response.Code != 401 {
		t.Fatalf("untrusted remote status=%d", response.Code)
	}
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request("e@example.com", "192.0.2.5:1234", "203.0.113.11"))
	if response.Code != 429 {
		t.Fatalf("spoofed XFF bypass status=%d", response.Code)
	}
}
func (s authHTTPServiceStub) Authenticate(context.Context, string) (authn.IssuedSession, error) {
	return s.issued, s.err
}
func (s *authHTTPServiceStub) Logout(context.Context, string, string) error {
	s.logoutCalls++
	return s.logoutErr
}

func TestAuthHTTPPasswordSetsSecureServerCookieAndReturnsNoSessionSecret(t *testing.T) {
	issued := authn.IssuedSession{SessionToken: "private-session", Session: authn.PublicSession{User: authn.User{ID: "u", DisplayName: "YK", Status: authn.UserStatusActive}, CSRFToken: "csrf", ExpiresAt: time.Now().Add(time.Hour)}}
	handler, err := NewAuthHTTP(&authHTTPServiceStub{issued: issued}, AuthHTTPConfig{CookieName: "yk_session", CookieMaxAge: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"contact":"user@example.com","password":"secret"}`))
	request.Header.Set("Origin", "https://example.com")
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", response.Code, response.Body)
	}
	cookies := response.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Value != "private-session" || !cookies[0].HttpOnly || !cookies[0].Secure || cookies[0].SameSite != http.SameSiteLaxMode || cookies[0].Path != "/" {
		t.Fatalf("cookie=%+v", cookies)
	}
	if strings.Contains(response.Body.String(), "private-session") {
		t.Fatalf("response leaked session secret: %s", response.Body)
	}
}

func TestAuthHTTPStrictJSONAndGenericCredentialError(t *testing.T) {
	handler, _ := NewAuthHTTP(&authHTTPServiceStub{err: authn.ErrInvalidCredentials}, AuthHTTPConfig{})
	for _, body := range []string{`{"contact":"a@b.co","password":"x","extra":true}`, `{"contact":"a@b.co","password":"x"}{}`} {
		response := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(body))
		request.Header.Set("Origin", "https://example.com")
		request.Header.Set("Content-Type", "application/json")
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("body=%q status=%d response=%s", body, response.Code, response.Body)
		}
	}
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"contact":"a@b.co","password":"wrong"}`))
	request.Header.Set("Origin", "https://example.com")
	request.Header.Set("Content-Type", "application/json")
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized || !strings.Contains(response.Body.String(), "invalid_credentials") {
		t.Fatalf("status=%d body=%s", response.Code, response.Body)
	}
}

func TestAuthHTTPPasswordReturnsSafe500ForPersistenceFailure(t *testing.T) {
	handler, _ := NewAuthHTTP(&authHTTPServiceStub{err: errors.Join(authn.ErrPersistence, errors.New("secret database detail"))}, AuthHTTPConfig{})
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"contact":"a@b.co","password":"password"}`))
	request.Header.Set("Origin", "https://example.com")
	request.Header.Set("Content-Type", "application/json")
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusInternalServerError || strings.Contains(response.Body.String(), "secret database detail") {
		t.Fatalf("status=%d body=%s", response.Code, response.Body)
	}
}

func TestAuthHTTPLogoutRequiresCSRFAndClearsCookie(t *testing.T) {
	handler, _ := NewAuthHTTP(&authHTTPServiceStub{logoutErr: authn.ErrCSRFRejected}, AuthHTTPConfig{CookieName: "yk_session"})
	request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/logout", nil)
	request.Header.Set("Origin", "https://example.com")
	request.AddCookie(&http.Cookie{Name: "yk_session", Value: "token"})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("status=%d body=%s", response.Code, response.Body)
	}

	handler, _ = NewAuthHTTP(&authHTTPServiceStub{}, AuthHTTPConfig{CookieName: "yk_session"})
	request = httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/logout", nil)
	request.Header.Set("Origin", "https://example.com")
	request.Header.Set("X-CSRF-Token", "csrf")
	request.AddCookie(&http.Cookie{Name: "yk_session", Value: "token"})
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || len(response.Result().Cookies()) != 1 || response.Result().Cookies()[0].MaxAge >= 0 {
		t.Fatalf("status=%d cookies=%+v", response.Code, response.Result().Cookies())
	}
}

func TestAuthHTTPConfigAndSessionStableJSON(t *testing.T) {
	handler, _ := NewAuthHTTP(&authHTTPServiceStub{err: authn.ErrUnauthorized}, AuthHTTPConfig{})
	for _, path := range []string{"/api/auth/config", "/api/auth/session", "/api/auth/me"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if path == "/api/auth/config" && response.Code != http.StatusOK {
			t.Fatalf("config status=%d", response.Code)
		}
		if path != "/api/auth/config" && response.Code != http.StatusUnauthorized {
			t.Fatalf("%s status=%d", path, response.Code)
		}
		var payload map[string]any
		if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
	}
	_ = errors.Is
}

func TestAuthHTTPLogoutRequiresSameOriginBeforeService(t *testing.T) {
	tests := []struct {
		name, target, origin, referer string
		want                          int
	}{
		{name: "https origin", target: "https://example.com/api/auth/logout", origin: "https://example.com", want: http.StatusOK},
		{name: "default https port", target: "https://example.com/api/auth/logout", origin: "https://example.com:443", want: http.StatusOK},
		{name: "referer fallback", target: "http://example.com/api/auth/logout", referer: "http://example.com/account", want: http.StatusOK},
		{name: "IPv6 loopback", target: "http://[::1]:7173/api/auth/logout", origin: "http://[::1]:7173", want: http.StatusOK},
		{name: "missing", target: "https://example.com/api/auth/logout", want: http.StatusForbidden},
		{name: "null", target: "https://example.com/api/auth/logout", origin: "null", want: http.StatusForbidden},
		{name: "cross origin", target: "https://example.com/api/auth/logout", origin: "https://evil.example", want: http.StatusForbidden},
		{name: "cross port", target: "https://example.com:8443/api/auth/logout", origin: "https://example.com", want: http.StatusForbidden},
		{name: "malformed", target: "https://example.com/api/auth/logout", origin: "://bad", want: http.StatusForbidden},
		{name: "blank origin does not fall back", target: "https://example.com/api/auth/logout", origin: " ", referer: "https://example.com/account", want: http.StatusForbidden},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			service := &authHTTPServiceStub{}
			handler, _ := NewAuthHTTP(service, AuthHTTPConfig{CookieName: "yk_session"})
			request := httptest.NewRequest(http.MethodPost, test.target, nil)
			request.AddCookie(&http.Cookie{Name: "yk_session", Value: "token"})
			request.Header.Set("X-CSRF-Token", "csrf")
			if test.origin != "" {
				request.Header.Set("Origin", test.origin)
			}
			if test.referer != "" {
				request.Header.Set("Referer", test.referer)
			}
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			if response.Code != test.want {
				t.Fatalf("status=%d want=%d body=%s", response.Code, test.want, response.Body)
			}
			wantCalls := 0
			if test.want == http.StatusOK {
				wantCalls = 1
			}
			if service.logoutCalls != wantCalls {
				t.Fatalf("logout calls=%d want=%d", service.logoutCalls, wantCalls)
			}
		})
	}
}

func TestAuthHTTPCookieAllowsExplicitIPv6LoopbackDevelopment(t *testing.T) {
	issued := authn.IssuedSession{SessionToken: "token", Session: authn.PublicSession{ExpiresAt: time.Now().Add(time.Hour)}}
	handler, _ := NewAuthHTTP(&authHTTPServiceStub{issued: issued}, AuthHTTPConfig{AllowInsecureLoopback: true})
	request := httptest.NewRequest(http.MethodPost, "http://[::1]:7173/api/auth/password", strings.NewReader(`{"contact":"user@example.com","password":"secret"}`))
	request.Header.Set("Origin", "http://[::1]:7173")
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if cookies := response.Result().Cookies(); len(cookies) != 1 || cookies[0].Secure {
		t.Fatalf("cookies=%+v", cookies)
	}
}

func TestAuthHTTPPasswordValidatesOriginContentTypeAndJSONShape(t *testing.T) {
	handler, _ := NewAuthHTTP(&authHTTPServiceStub{err: authn.ErrInvalidCredentials}, AuthHTTPConfig{})
	tests := []struct {
		name, origin, contentType, body string
		want                            int
	}{
		{name: "missing origin", contentType: "application/json", body: `{"contact":"a@b.co","password":"x"}`, want: 403},
		{name: "wrong content type", origin: "https://example.com", contentType: "text/plain", body: `{"contact":"a@b.co","password":"x"}`, want: 415},
		{name: "duplicate key", origin: "https://example.com", contentType: "application/json", body: `{"contact":"a@b.co","contact":"b@b.co","password":"x"}`, want: 400},
		{name: "contact and email", origin: "https://example.com", contentType: "application/json", body: `{"contact":"a@b.co","email":"a@b.co","password":"x"}`, want: 400},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(test.body))
			request.Header.Set("Origin", test.origin)
			request.Header.Set("Content-Type", test.contentType)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			if response.Code != test.want {
				t.Fatalf("status=%d body=%s", response.Code, response.Body)
			}
		})
	}
}

func TestPasswordDecoderClearsParsedSecretWhenLaterFieldFails(t *testing.T) {
	target := passwordLoginRequest{}
	request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"password":"secret-value","unknown":"x"}`))
	response := httptest.NewRecorder()
	if err := decodePasswordLoginJSON(response, request, &target); err == nil {
		t.Fatal("expected unknown field error")
	}
	for index, value := range target.Password {
		if value != 0 {
			t.Fatalf("password byte %d retained after decode failure", index)
		}
	}

	service := &authHTTPServiceStub{err: authn.ErrInvalidCredentials}
	handler, _ := NewAuthHTTP(service, AuthHTTPConfig{})
	request = httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"password":"secret-value","unknown":"x"}`))
	request.Header.Set("Origin", "https://example.com")
	request.Header.Set("Content-Type", "application/json")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest || service.passwordCalls != 0 {
		t.Fatalf("status=%d passwordCalls=%d", response.Code, service.passwordCalls)
	}
}

func TestAuthHTTPPublicOriginSupportsTrustedReverseProxy(t *testing.T) {
	handler, err := NewAuthHTTP(&authHTTPServiceStub{err: authn.ErrInvalidCredentials}, AuthHTTPConfig{PublicOrigin: "https://public.example"})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8090/api/auth/password", strings.NewReader(`{"contact":"a@b.co","password":"x"}`))
	request.Header.Set("Origin", "https://public.example:443")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Forwarded-Host", "evil.example")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d body=%s", response.Code, response.Body)
	}
	if _, err := NewAuthHTTP(&authHTTPServiceStub{}, AuthHTTPConfig{PublicOrigin: "https://public.example/path"}); err == nil {
		t.Fatal("accepted PublicOrigin path")
	}
}

func TestAuthHTTPIPLimiterAndHasherSaturationReturn429(t *testing.T) {
	service := &authHTTPServiceStub{err: authn.ErrInvalidCredentials}
	handler, _ := NewAuthHTTP(service, AuthHTTPConfig{LoginIPCapacity: 1, LoginIPWindow: time.Hour})
	for i, contact := range []string{"a@example.com", "b@example.com"} {
		request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"contact":"`+contact+`","password":"x"}`))
		request.Header.Set("Origin", "https://example.com")
		request.Header.Set("Content-Type", "application/json")
		request.RemoteAddr = "192.0.2.1:1234"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if i == 1 && response.Code != http.StatusTooManyRequests {
			t.Fatalf("status=%d body=%s", response.Code, response.Body)
		}
	}
	handler, _ = NewAuthHTTP(&authHTTPServiceStub{err: authn.ErrRateLimited}, AuthHTTPConfig{})
	request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"contact":"a@example.com","password":"x"}`))
	request.Header.Set("Origin", "https://example.com")
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != 429 {
		t.Fatalf("status=%d", response.Code)
	}
}
