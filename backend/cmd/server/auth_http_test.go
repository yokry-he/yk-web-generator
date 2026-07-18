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
	issued      authn.IssuedSession
	err         error
	logoutErr   error
	logoutCalls int
}

func (s authHTTPServiceStub) PasswordLogin(context.Context, authn.NormalizedContact, []byte) (authn.IssuedSession, error) {
	return s.issued, s.err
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
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/auth/password", strings.NewReader(body)))
		if response.Code != http.StatusBadRequest {
			t.Fatalf("body=%q status=%d response=%s", body, response.Code, response.Body)
		}
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/auth/password", strings.NewReader(`{"contact":"a@b.co","password":"wrong"}`)))
	if response.Code != http.StatusUnauthorized || !strings.Contains(response.Body.String(), "invalid_credentials") {
		t.Fatalf("status=%d body=%s", response.Code, response.Body)
	}
}

func TestAuthHTTPPasswordReturnsSafe500ForPersistenceFailure(t *testing.T) {
	handler, _ := NewAuthHTTP(&authHTTPServiceStub{err: errors.Join(authn.ErrPersistence, errors.New("secret database detail"))}, AuthHTTPConfig{})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/password", strings.NewReader(`{"contact":"a@b.co","password":"password"}`)))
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
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if cookies := response.Result().Cookies(); len(cookies) != 1 || cookies[0].Secure {
		t.Fatalf("cookies=%+v", cookies)
	}
}
