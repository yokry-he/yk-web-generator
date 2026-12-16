package main

import (
	"context"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/builderapp"
)

type applicationRequestAuthorizer interface {
	AuthorizeApplicationRequest(context.Context, string, string, bool) (authn.AuthorizedApplicationRequest, error)
}

type applicationSessionConfig struct {
	Authorizer     applicationRequestAuthorizer
	CookieName     string
	SameOrigin     func(*http.Request) bool
	ExpectedOrigin string
}

// isPublicEndpoint is deliberately an allowlist of exact method/path shapes.
// RawPath is rejected so encoded aliases cannot bypass route protection.
func isPublicEndpoint(r *http.Request) bool {
	if r == nil || r.URL == nil || r.URL.RawPath != "" {
		return false
	}
	method, path := r.Method, r.URL.Path
	switch {
	case (method == http.MethodGet || method == http.MethodHead) && strings.HasPrefix(path, "/s/"):
		return builderapp.ValidRepositoryID(strings.TrimPrefix(path, "/s/"))
	case method == http.MethodGet && (path == "/api/health" || path == "/api/auth/config" || path == "/api/auth/login-appearance" || path == "/api/auth/session"):
		return true
	case method == http.MethodGet && path == "/api/auth/dev/inbox":
		return true
	case method == http.MethodPost && (path == "/api/auth/password" || path == "/api/login" || path == "/api/auth/exchange" || path == "/api/auth/logout" || path == "/api/auth/otp/request" || path == "/api/auth/otp/verify"):
		return true
	case method == http.MethodGet && publicOAuthPath(path):
		return true
	case method == http.MethodGet && publicBrandAssetPath(path):
		return true
	default:
		return false
	}
}

func publicOAuthPath(path string) bool {
	parts := strings.Split(strings.TrimPrefix(path, "/"), "/")
	if len(parts) != 5 || parts[0] != "api" || parts[1] != "auth" || parts[2] != "oauth" || (parts[3] != "google" && parts[3] != "github") {
		return false
	}
	return parts[4] == "callback"
}

func publicBrandAssetPath(path string) bool {
	const prefix = "/api/auth/brand/assets/"
	if !strings.HasPrefix(path, prefix) {
		return false
	}
	hash := strings.TrimPrefix(path, prefix)
	if len(hash) != 64 || strings.ToLower(hash) != hash {
		return false
	}
	_, err := hex.DecodeString(hash)
	return err == nil
}

func requireApplicationSession(next http.Handler, config applicationSessionConfig) http.Handler {
	if config.CookieName == "" {
		config.CookieName = authSessionCookieName
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isPublicEndpoint(r) {
			if r.Method == http.MethodPost && r.URL.Path == "/api/auth/exchange" {
				next.ServeHTTP(w, r)
				return
			}
			if len(r.Header.Values("Authorization")) != 0 {
				writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is not accepted on this public endpoint.")
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		if len(r.Header.Values("Authorization")) != 0 {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Cookie authentication is required.")
			return
		}
		sessionToken, _, cookieOK := exactSessionCookie(r, config.CookieName)
		if !cookieOK {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
			return
		}
		if config.Authorizer == nil {
			writeError(w, http.StatusServiceUnavailable, "authentication_unavailable", "Authentication is temporarily unavailable.")
			return
		}
		mutation := r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodPatch || r.Method == http.MethodDelete
		if mutation && (config.SameOrigin == nil || !config.SameOrigin(r)) {
			writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
			return
		}
		authorized, err := config.Authorizer.AuthorizeApplicationRequest(r.Context(), sessionToken, r.Header.Get("X-CSRF-Token"), mutation)
		if err != nil {
			switch {
			case errors.Is(err, authn.ErrUnauthorized):
				writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
			case errors.Is(err, authn.ErrCSRFRejected):
				writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
			default:
				writeError(w, http.StatusServiceUnavailable, "authentication_unavailable", "Authentication is temporarily unavailable.")
			}
			return
		}
		ctx := authn.ContextWithApplicationActor(r.Context(), authorized.Actor)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
