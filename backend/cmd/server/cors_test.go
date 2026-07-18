package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCORSExactConfiguredOriginSupportsCredentialedRequestsAndPreflight(t *testing.T) {
	nextCalls := 0
	handler := cors(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		nextCalls++
		w.WriteHeader(http.StatusOK)
	}), corsPolicy{AllowedOrigin: "https://app.example"})

	preflight := httptest.NewRequest(http.MethodOptions, "https://api.internal/api/projects", nil)
	preflight.Header.Set("Origin", "https://app.example")
	preflight.Header.Set("Access-Control-Request-Method", http.MethodPatch)
	preflight.Header.Set("Access-Control-Request-Headers", "X-CSRF-Token, Content-Type, If-Match, Idempotency-Key")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, preflight)
	if response.Code != http.StatusNoContent || nextCalls != 0 {
		t.Fatalf("preflight status=%d next=%d body=%s", response.Code, nextCalls, response.Body.String())
	}
	if response.Header().Get("Access-Control-Allow-Origin") != "https://app.example" || response.Header().Get("Access-Control-Allow-Credentials") != "true" || !headerTokenContains(response.Header().Values("Vary"), "Origin") {
		t.Fatalf("credentialed CORS headers=%v", response.Header())
	}
	for _, method := range []string{"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
		if !headerListContains(response.Header().Get("Access-Control-Allow-Methods"), method) {
			t.Errorf("allowed methods missing %s: %s", method, response.Header().Get("Access-Control-Allow-Methods"))
		}
	}
	for _, header := range []string{"X-CSRF-Token", "Content-Type", "If-Match", "Idempotency-Key"} {
		if !headerListContains(response.Header().Get("Access-Control-Allow-Headers"), header) {
			t.Errorf("allowed headers missing %s: %s", header, response.Header().Get("Access-Control-Allow-Headers"))
		}
	}

	request := httptest.NewRequest(http.MethodGet, "https://api.internal/api/projects", nil)
	request.Header.Set("Origin", "https://app.example")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || nextCalls != 1 || response.Header().Get("Access-Control-Allow-Origin") != "https://app.example" || response.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("regular status=%d next=%d headers=%v", response.Code, nextCalls, response.Header())
	}
}

func TestCORSFailsClosedForUntrustedOrAmbiguousOriginsAndPreflights(t *testing.T) {
	for _, test := range []struct {
		name, configured, target string
		origins                  []string
		method, requestedMethod  string
		requestedHeaders         string
		wantNext                 bool
	}{
		{name: "configured exact only", configured: "https://app.example", target: "https://api.internal/api/projects", origins: []string{"https://app.example:443"}, method: http.MethodGet},
		{name: "cross origin", configured: "https://app.example", target: "https://api.internal/api/projects", origins: []string{"https://evil.example"}, method: http.MethodGet},
		{name: "null", configured: "https://app.example", target: "https://api.internal/api/projects", origins: []string{"null"}, method: http.MethodGet},
		{name: "multiple", configured: "https://app.example", target: "https://api.internal/api/projects", origins: []string{"https://app.example", "https://evil.example"}, method: http.MethodGet},
		{name: "unconfigured same origin", target: "https://api.internal/api/projects", origins: []string{"https://api.internal"}, method: http.MethodGet, wantNext: true},
		{name: "unconfigured cross origin", target: "https://api.internal/api/projects", origins: []string{"https://app.example"}, method: http.MethodGet},
		{name: "preflight missing origin", configured: "https://app.example", target: "https://api.internal/api/projects", method: http.MethodOptions, requestedMethod: http.MethodPost},
		{name: "preflight bad method", configured: "https://app.example", target: "https://api.internal/api/projects", origins: []string{"https://app.example"}, method: http.MethodOptions, requestedMethod: "TRACE"},
		{name: "preflight bad header", configured: "https://app.example", target: "https://api.internal/api/projects", origins: []string{"https://app.example"}, method: http.MethodOptions, requestedMethod: http.MethodPost, requestedHeaders: "X-Unsafe"},
		{name: "preflight empty header token", configured: "https://app.example", target: "https://api.internal/api/projects", origins: []string{"https://app.example"}, method: http.MethodOptions, requestedMethod: http.MethodPost, requestedHeaders: "X-CSRF-Token,,Content-Type"},
	} {
		t.Run(test.name, func(t *testing.T) {
			nextCalls := 0
			handler := cors(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { nextCalls++; w.WriteHeader(http.StatusOK) }), corsPolicy{AllowedOrigin: test.configured})
			request := httptest.NewRequest(test.method, test.target, nil)
			for _, origin := range test.origins {
				request.Header.Add("Origin", origin)
			}
			if test.requestedMethod != "" {
				request.Header.Set("Access-Control-Request-Method", test.requestedMethod)
			}
			if test.requestedHeaders != "" {
				request.Header.Set("Access-Control-Request-Headers", test.requestedHeaders)
			}
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			if test.wantNext {
				if response.Code != http.StatusOK || nextCalls != 1 || response.Header().Get("Access-Control-Allow-Origin") != "" {
					t.Fatalf("same-origin status=%d next=%d headers=%v", response.Code, nextCalls, response.Header())
				}
				return
			}
			if response.Code != http.StatusForbidden || nextCalls != 0 || response.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Fatalf("denial status=%d next=%d headers=%v", response.Code, nextCalls, response.Header())
			}
		})
	}
}

func headerListContains(raw, want string) bool {
	for _, value := range strings.Split(raw, ",") {
		if strings.EqualFold(strings.TrimSpace(value), want) {
			return true
		}
	}
	return false
}

func headerTokenContains(values []string, want string) bool {
	for _, value := range values {
		if headerListContains(value, want) {
			return true
		}
	}
	return false
}
