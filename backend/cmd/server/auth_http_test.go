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
	issued    authn.IssuedSession
	err       error
	logoutErr error
}

func (s authHTTPServiceStub) PasswordLogin(context.Context, authn.NormalizedContact, []byte) (authn.IssuedSession, error) {
	return s.issued, s.err
}
func (s authHTTPServiceStub) Authenticate(context.Context, string) (authn.IssuedSession, error) {
	return s.issued, s.err
}
func (s authHTTPServiceStub) Logout(context.Context, string, string) error { return s.logoutErr }

func TestAuthHTTPPasswordSetsSecureServerCookieAndReturnsNoSessionSecret(t *testing.T) {
	issued := authn.IssuedSession{SessionToken: "private-session", Session: authn.PublicSession{User: authn.User{ID: "u", DisplayName: "YK", Status: authn.UserStatusActive}, CSRFToken: "csrf", ExpiresAt: time.Now().Add(time.Hour)}}
	handler, err := NewAuthHTTP(authHTTPServiceStub{issued: issued}, AuthHTTPConfig{CookieName: "yk_session", CookieMaxAge: time.Hour})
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
	handler, _ := NewAuthHTTP(authHTTPServiceStub{err: authn.ErrInvalidCredentials}, AuthHTTPConfig{})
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

func TestAuthHTTPLogoutRequiresCSRFAndClearsCookie(t *testing.T) {
	handler, _ := NewAuthHTTP(authHTTPServiceStub{logoutErr: authn.ErrCSRFRejected}, AuthHTTPConfig{CookieName: "yk_session"})
	request := httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/logout", nil)
	request.AddCookie(&http.Cookie{Name: "yk_session", Value: "token"})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("status=%d body=%s", response.Code, response.Body)
	}

	handler, _ = NewAuthHTTP(authHTTPServiceStub{}, AuthHTTPConfig{CookieName: "yk_session"})
	request = httptest.NewRequest(http.MethodPost, "https://example.com/api/auth/logout", nil)
	request.Header.Set("X-CSRF-Token", "csrf")
	request.AddCookie(&http.Cookie{Name: "yk_session", Value: "token"})
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || len(response.Result().Cookies()) != 1 || response.Result().Cookies()[0].MaxAge >= 0 {
		t.Fatalf("status=%d cookies=%+v", response.Code, response.Result().Cookies())
	}
}

func TestAuthHTTPConfigAndSessionStableJSON(t *testing.T) {
	handler, _ := NewAuthHTTP(authHTTPServiceStub{err: authn.ErrUnauthorized}, AuthHTTPConfig{})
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
