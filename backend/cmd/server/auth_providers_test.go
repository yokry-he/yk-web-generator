package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/authn"
)

func TestOTPProviderRuntimeSelectionFailsClosed(t *testing.T) {
	validPepper := "0123456789abcdef0123456789abcdef"
	for _, test := range []struct {
		name    string
		values  map[string]string
		email   bool
		sms     bool
		inbox   bool
		wantErr bool
	}{
		{name: "disabled by default"},
		{name: "unknown provider", values: map[string]string{"AUTH_EMAIL_PROVIDER": "smtp"}, wantErr: true},
		{name: "dev provider without explicit inbox flag", values: map[string]string{"AUTH_RUNTIME_ENV": "development", "AUTH_EMAIL_PROVIDER": "development_inbox", "AUTH_OTP_PEPPER": validPepper}, wantErr: true},
		{name: "dev inbox forbidden in production", values: map[string]string{"AUTH_RUNTIME_ENV": "production", "AUTH_DEV_INBOX_ENABLED": "true", "AUTH_EMAIL_PROVIDER": "development_inbox", "AUTH_OTP_PEPPER": validPepper}, wantErr: true},
		{name: "pepper required", values: map[string]string{"AUTH_RUNTIME_ENV": "development", "AUTH_DEV_INBOX_ENABLED": "true", "AUTH_EMAIL_PROVIDER": "development_inbox"}, wantErr: true},
		{name: "short pepper rejected", values: map[string]string{"AUTH_RUNTIME_ENV": "development", "AUTH_DEV_INBOX_ENABLED": "true", "AUTH_EMAIL_PROVIDER": "development_inbox", "AUTH_OTP_PEPPER": "short"}, wantErr: true},
		{name: "both dev providers explicit", values: map[string]string{"AUTH_RUNTIME_ENV": "development", "AUTH_DEV_INBOX_ENABLED": "true", "AUTH_EMAIL_PROVIDER": "development_inbox", "AUTH_SMS_PROVIDER": "development_inbox", "AUTH_OTP_PEPPER": validPepper}, email: true, sms: true, inbox: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			runtime, err := otpProviderRuntimeFromEnv(func(key string) string { return test.values[key] }, time.Now)
			if (err != nil) != test.wantErr {
				t.Fatalf("runtime=%+v err=%v", runtime, err)
			}
			if err == nil && ((runtime.email != nil) != test.email || (runtime.sms != nil) != test.sms || (runtime.inbox != nil) != test.inbox) {
				t.Fatalf("runtime=%+v", runtime)
			}
		})
	}
}

func TestDevelopmentInboxIsBoundedAndNeverReturnsAnotherTarget(t *testing.T) {
	now := time.Date(2026, 7, 19, 2, 0, 0, 0, time.UTC)
	clockNow := now
	inbox := newDevelopmentOTPInbox(func() time.Time { return clockNow }, 2)
	sender := developmentOTPSender{provider: authn.ProviderEmail, inbox: inbox}
	if err := sender.SendCode(t.Context(), authn.ChallengePurposeLogin, "first@example.com", "111111"); err != nil {
		t.Fatal(err)
	}
	if err := sender.SendCode(t.Context(), authn.ChallengePurposeLogin, "second@example.com", "222222"); err != nil {
		t.Fatal(err)
	}
	if err := sender.SendCode(t.Context(), authn.ChallengePurposeLogin, "third@example.com", "333333"); err != nil {
		t.Fatal(err)
	}
	if _, ok := inbox.Latest(authn.ProviderEmail, "first@example.com"); ok {
		t.Fatal("bounded inbox retained the oldest message")
	}
	message, ok := inbox.Latest(authn.ProviderEmail, "third@example.com")
	if !ok || message.Code != "333333" || message.Target != "third@example.com" || message.Provider != authn.ProviderEmail {
		t.Fatalf("message=%+v ok=%v", message, ok)
	}
	if _, ok := inbox.Latest(authn.ProviderSMS, "third@example.com"); ok {
		t.Fatal("provider isolation failed")
	}
	clockNow = now.Add(10*time.Minute + time.Nanosecond)
	if _, ok := inbox.Latest(authn.ProviderEmail, "third@example.com"); ok {
		t.Fatal("expired development code remained readable")
	}
}

type devInboxHTTPService struct {
	*otpHTTPServiceStub
	authorized authn.AuthorizedApplicationRequest
	authErr    error
}

func (s *devInboxHTTPService) AuthorizeApplicationRequest(context.Context, string, string, bool) (authn.AuthorizedApplicationRequest, error) {
	return s.authorized, s.authErr
}

func TestDevelopmentInboxHTTPRequiresExplicitEnableAndLoopbackOrAdmin(t *testing.T) {
	now := time.Date(2026, 7, 19, 2, 0, 0, 0, time.UTC)
	inbox := newDevelopmentOTPInbox(func() time.Time { return now }, 10)
	_ = (developmentOTPSender{provider: authn.ProviderEmail, inbox: inbox}).SendCode(t.Context(), authn.ChallengePurposeLogin, "user@example.com", "654321")
	service := &devInboxHTTPService{otpHTTPServiceStub: newOTPHTTPServiceStub()}
	request := func(remote string, cookie bool) *http.Request {
		r := httptest.NewRequest(http.MethodGet, "http://localhost/api/auth/dev/inbox?provider=email&target=user%40example.com", nil)
		r.RemoteAddr = remote
		if cookie {
			r.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "admin-session"})
		}
		return r
	}

	disabled, _ := NewAuthHTTP(service, AuthHTTPConfig{})
	response := httptest.NewRecorder()
	disabled.ServeHTTP(response, request("127.0.0.1:1234", false))
	if response.Code != http.StatusNotFound || strings.Contains(response.Body.String(), "654321") {
		t.Fatalf("disabled status=%d body=%s", response.Code, response.Body)
	}

	handler, _ := NewAuthHTTP(service, AuthHTTPConfig{DevelopmentInbox: inbox})
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request("127.0.0.1:1234", false))
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "654321") {
		t.Fatalf("loopback status=%d body=%s", response.Code, response.Body)
	}
	if response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("development inbox cache-control=%q", response.Header().Get("Cache-Control"))
	}

	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request("203.0.113.8:1234", false))
	if response.Code != http.StatusUnauthorized || strings.Contains(response.Body.String(), "654321") {
		t.Fatalf("remote status=%d body=%s", response.Code, response.Body)
	}

	service.authErr = nil
	service.authorized = authn.AuthorizedApplicationRequest{Actor: authn.NewApplicationActor("admin", "session", authn.RoleSnapshot{ID: "admin", Name: "admin"}, []authn.PermissionSnapshot{{Code: "settings.manage"}})}
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request("203.0.113.8:1234", true))
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "654321") {
		t.Fatalf("admin status=%d body=%s", response.Code, response.Body)
	}

	service.authorized = authn.AuthorizedApplicationRequest{Actor: authn.NewApplicationActor("creator", "session", authn.RoleSnapshot{ID: "basic-creator", Name: "creator"}, nil)}
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request("203.0.113.8:1234", true))
	if response.Code != http.StatusForbidden || strings.Contains(response.Body.String(), "654321") {
		t.Fatalf("creator status=%d body=%s", response.Code, response.Body)
	}

	service.authErr = errors.Join(authn.ErrPersistence, errors.New("private detail"))
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request("203.0.113.8:1234", true))
	if response.Code != http.StatusServiceUnavailable || strings.Contains(response.Body.String(), "private detail") || strings.Contains(response.Body.String(), "654321") {
		t.Fatalf("outage status=%d body=%s", response.Code, response.Body)
	}
}
