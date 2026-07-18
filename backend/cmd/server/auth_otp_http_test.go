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

type otpHTTPServiceStub struct {
	*authHTTPServiceStub
	enabled       map[authn.ProviderID]bool
	requestResult authn.OTPRequestResult
	requestErr    error
	verifyResult  authn.IssuedSession
	verifyErr     error
	requests      []authn.OTPRequest
	verifications []authn.OTPVerifyRequest
}

func newOTPHTTPServiceStub() *otpHTTPServiceStub {
	return &otpHTTPServiceStub{authHTTPServiceStub: &authHTTPServiceStub{}, enabled: map[authn.ProviderID]bool{}}
}

func (s *otpHTTPServiceStub) OTPProviderEnabled(provider authn.ProviderID) bool {
	return s.enabled[provider]
}
func (s *otpHTTPServiceStub) RequestOTP(_ context.Context, request authn.OTPRequest) (authn.OTPRequestResult, error) {
	s.requests = append(s.requests, request)
	return s.requestResult, s.requestErr
}
func (s *otpHTTPServiceStub) VerifyOTP(_ context.Context, request authn.OTPVerifyRequest) (authn.IssuedSession, error) {
	s.verifications = append(s.verifications, request)
	return s.verifyResult, s.verifyErr
}

func TestAuthHTTPOTPRequestIsGenericSecretFreeAndUsesServerNetworkContext(t *testing.T) {
	service := newOTPHTTPServiceStub()
	service.enabled[authn.ProviderEmail] = true
	service.requestResult = authn.OTPRequestResult{ChallengeID: "challenge-public", RetryAfter: 60 * time.Second}
	handler, err := NewAuthHTTP(service, AuthHTTPConfig{})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "https://app.example/api/auth/otp/request", strings.NewReader(`{"provider":"email","target":"user@example.com"}`))
	request.RemoteAddr = "203.0.113.19:4567"
	request.Header.Set("Origin", "https://app.example")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("User-Agent", "Browser Secret-Free")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusAccepted {
		t.Fatalf("status=%d body=%s", response.Code, response.Body)
	}
	if len(service.requests) != 1 || service.requests[0].Context.IP != "203.0.113.19" || service.requests[0].Context.Network != "203.0.113.0/24" || service.requests[0].Context.DeviceID == "" {
		t.Fatalf("request context=%+v", service.requests)
	}
	if strings.Contains(response.Body.String(), "123456") || strings.Contains(response.Body.String(), "user@example.com") || !strings.Contains(response.Body.String(), "challenge-public") || !strings.Contains(response.Body.String(), "accepted") {
		t.Fatalf("unsafe/non-generic response=%s", response.Body)
	}
	cookies := response.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != authDeviceCookieName || cookies[0].Path != "/api/auth" || cookies[0].MaxAge != 30*24*60*60 || !cookies[0].HttpOnly || !cookies[0].Secure || cookies[0].SameSite != http.SameSiteLaxMode {
		t.Fatalf("device cookie=%+v", cookies)
	}
	if response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("cache-control=%q", response.Header().Get("Cache-Control"))
	}
}

func TestAuthHTTPOTPRequestFailClosedOriginProviderRateAndDelivery(t *testing.T) {
	service := newOTPHTTPServiceStub()
	handler, _ := NewAuthHTTP(service, AuthHTTPConfig{})
	request := func(origin string) *http.Request {
		r := httptest.NewRequest(http.MethodPost, "https://app.example/api/auth/otp/request", strings.NewReader(`{"provider":"email","target":"user@example.com"}`))
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "application/json")
		return r
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request("https://evil.example"))
	if response.Code != http.StatusForbidden || len(service.requests) != 0 {
		t.Fatalf("origin status=%d calls=%d", response.Code, len(service.requests))
	}
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request("https://app.example"))
	if response.Code != http.StatusServiceUnavailable || len(service.requests) != 0 || !strings.Contains(response.Body.String(), "provider_unavailable") {
		t.Fatalf("disabled status=%d calls=%d body=%s", response.Code, len(service.requests), response.Body)
	}

	service.enabled[authn.ProviderEmail] = true
	for _, test := range []struct {
		name string
		err  error
		want int
		code string
	}{
		{name: "rate", err: authn.ErrRateLimited, want: http.StatusTooManyRequests, code: "rate_limited"},
		{name: "delivery", err: errors.Join(authn.ErrProviderUnavailable, errors.New("private provider detail")), want: http.StatusServiceUnavailable, code: "provider_unavailable"},
	} {
		t.Run(test.name, func(t *testing.T) {
			service.requestErr = test.err
			service.requestResult = authn.OTPRequestResult{RetryAfter: 42 * time.Second}
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request("https://app.example"))
			if response.Code != test.want || !strings.Contains(response.Body.String(), test.code) || strings.Contains(response.Body.String(), "private provider detail") {
				t.Fatalf("status=%d body=%s", response.Code, response.Body)
			}
			if test.err == authn.ErrRateLimited && response.Header().Get("Retry-After") != "42" {
				t.Fatalf("retry-after=%q", response.Header().Get("Retry-After"))
			}
		})
	}
}

func TestAuthHTTPOTPVerifySetsCookieAndMapsStableChallengeErrors(t *testing.T) {
	now := time.Date(2026, 7, 19, 2, 0, 0, 0, time.UTC)
	service := newOTPHTTPServiceStub()
	service.enabled[authn.ProviderSMS] = true
	service.verifyResult = authn.IssuedSession{SessionToken: "session-private", Session: authn.PublicSession{User: authn.User{ID: "user", Status: authn.UserStatusActive}, Role: authn.RoleSnapshot{ID: "basic-creator", Name: "基础创作者"}, CSRFToken: "csrf", ExpiresAt: now.Add(time.Hour)}}
	handler, _ := NewAuthHTTP(service, AuthHTTPConfig{})
	makeRequest := func() *http.Request {
		request := httptest.NewRequest(http.MethodPost, "https://app.example/api/auth/otp/verify", strings.NewReader(`{"provider":"sms","target":"+8613800138000","challengeId":"challenge-1","code":"123456"}`))
		request.Header.Set("Origin", "https://app.example")
		request.Header.Set("Content-Type", "application/json")
		request.AddCookie(&http.Cookie{Name: authDeviceCookieName, Value: "ZGV2aWNlLXByaXZhdGU"})
		return request
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, makeRequest())
	if response.Code != http.StatusOK || len(service.verifications) != 1 || service.verifications[0].Context.DeviceID != "ZGV2aWNlLXByaXZhdGU" {
		t.Fatalf("status=%d calls=%+v body=%s", response.Code, service.verifications, response.Body)
	}
	if cookies := response.Result().Cookies(); len(cookies) != 1 || cookies[0].Name != authSessionCookieName || cookies[0].Value != "session-private" {
		t.Fatalf("session cookies=%+v", response.Result().Cookies())
	}

	for _, test := range []struct {
		err  error
		want int
		code string
	}{
		{err: authn.ErrChallengeInvalid, want: http.StatusUnauthorized, code: "otp_invalid"},
		{err: authn.ErrChallengeExpired, want: http.StatusGone, code: "otp_expired"},
		{err: authn.ErrChallengeConsumed, want: http.StatusConflict, code: "otp_consumed"},
		{err: authn.ErrChallengeAttemptsExceeded, want: http.StatusTooManyRequests, code: "otp_attempts_exhausted"},
	} {
		service.verifyErr = test.err
		response = httptest.NewRecorder()
		handler.ServeHTTP(response, makeRequest())
		if response.Code != test.want || !strings.Contains(response.Body.String(), test.code) || len(response.Result().Cookies()) != 0 {
			t.Fatalf("err=%v status=%d body=%s cookies=%+v", test.err, response.Code, response.Body, response.Result().Cookies())
		}
	}
}

func TestAuthHTTPConfigEnablesOnlyConfiguredOTPProviders(t *testing.T) {
	service := newOTPHTTPServiceStub()
	service.enabled[authn.ProviderEmail] = true
	handler, _ := NewAuthHTTP(service, AuthHTTPConfig{})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/auth/config", nil))
	var body struct {
		Providers map[string]bool `json:"providers"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if !body.Providers["email"] || body.Providers["sms"] {
		t.Fatalf("providers=%v", body.Providers)
	}
}
