package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"yk-web-generator/backend/internal/authn"
)

const authRequestBodyLimit = 8 << 10

type authService interface {
	PasswordLogin(context.Context, authn.NormalizedContact, []byte) (authn.IssuedSession, error)
	Authenticate(context.Context, string) (authn.IssuedSession, error)
	Logout(context.Context, string, string) error
}

type AuthHTTPConfig struct {
	CookieName            string
	CookieMaxAge          time.Duration
	AllowInsecureLoopback bool
}

type AuthHTTP struct {
	service authService
	config  AuthHTTPConfig
}

func NewAuthHTTP(service authService, config AuthHTTPConfig) (*AuthHTTP, error) {
	if service == nil {
		return nil, errors.New("authentication HTTP service is not configured")
	}
	if config.CookieName == "" {
		config.CookieName = "yk_session"
	}
	if config.CookieMaxAge <= 0 {
		config.CookieMaxAge = authn.DefaultSessionPolicy().AbsoluteTTL
	}
	return &AuthHTTP{service: service, config: config}, nil
}

func (h *AuthHTTP) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/api/auth/config":
		h.Config(w, r)
	case r.Method == http.MethodPost && (r.URL.Path == "/api/auth/password" || r.URL.Path == "/api/auth/login" || r.URL.Path == "/api/login"):
		h.Password(w, r)
	case r.Method == http.MethodGet && (r.URL.Path == "/api/auth/session" || r.URL.Path == "/api/auth/me"):
		h.Session(w, r)
	case r.Method == http.MethodPost && r.URL.Path == "/api/auth/logout":
		h.Logout(w, r)
	default:
		writeError(w, http.StatusNotFound, "not_found", "Authentication endpoint was not found.")
	}
}

func (h *AuthHTTP) Config(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"providers": map[string]bool{"password": true, "email": false, "sms": false, "google": false, "github": false}, "session": map[string]any{"cookie": true, "csrfHeader": "X-CSRF-Token"}})
}

type passwordLoginRequest struct {
	Contact  string `json:"contact"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (h *AuthHTTP) Password(w http.ResponseWriter, r *http.Request) {
	var request passwordLoginRequest
	if err := decodeStrictAuthJSON(w, r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be one JSON object with known fields.")
		return
	}
	contactValue := strings.TrimSpace(request.Contact)
	if contactValue == "" {
		contactValue = strings.TrimSpace(request.Email)
	}
	contact := authn.NormalizedContact{Kind: authn.ContactPhone, Value: contactValue}
	if strings.Contains(contactValue, "@") {
		contact.Kind = authn.ContactEmail
		contact.Value = strings.ToLower(contactValue)
	}
	password := []byte(request.Password)
	request.Password = ""
	defer clear(password)
	issued, err := h.service.PasswordLogin(r.Context(), contact, password)
	if errors.Is(err, authn.ErrInvalidCredentials) {
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "Credentials are invalid.")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication_failed", "Authentication could not be completed.")
		return
	}
	h.setSessionCookie(w, r, issued.SessionToken, issued.Session.ExpiresAt)
	writeJSON(w, http.StatusOK, issued.Session)
}

func (h *AuthHTTP) Session(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie(h.config.CookieName)
	if err != nil || cookie.Value == "" {
		writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
		return
	}
	issued, err := h.service.Authenticate(r.Context(), cookie.Value)
	if errors.Is(err, authn.ErrUnauthorized) {
		writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication_failed", "Authentication could not be completed.")
		return
	}
	if issued.Rotated && issued.SessionToken != "" {
		h.setSessionCookie(w, r, issued.SessionToken, issued.Session.ExpiresAt)
	}
	writeJSON(w, http.StatusOK, issued.Session)
}

func (h *AuthHTTP) Logout(w http.ResponseWriter, r *http.Request) {
	if !sameOriginAuthRequest(r) {
		writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
		return
	}
	cookie, err := r.Cookie(h.config.CookieName)
	if err != nil || cookie.Value == "" {
		writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
		return
	}
	if err := h.service.Logout(r.Context(), cookie.Value, r.Header.Get("X-CSRF-Token")); err != nil {
		if errors.Is(err, authn.ErrCSRFRejected) {
			writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
			return
		}
		if errors.Is(err, authn.ErrUnauthorized) {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
			return
		}
		writeError(w, http.StatusInternalServerError, "logout_failed", "Sign out could not be completed.")
		return
	}
	h.clearSessionCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]string{"status": "signed_out"})
}

func decodeStrictAuthJSON(w http.ResponseWriter, r *http.Request, target any) error {
	r.Body = http.MaxBytesReader(w, r.Body, authRequestBodyLimit)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("request body contains multiple JSON values")
	}
	return nil
}

func (h *AuthHTTP) setSessionCookie(w http.ResponseWriter, r *http.Request, value string, expires time.Time) {
	http.SetCookie(w, &http.Cookie{Name: h.config.CookieName, Value: value, Path: "/", Expires: expires, MaxAge: int(h.config.CookieMaxAge.Seconds()), HttpOnly: true, Secure: h.secureCookie(r), SameSite: http.SameSiteLaxMode})
}
func (h *AuthHTTP) clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{Name: h.config.CookieName, Value: "", Path: "/", Expires: time.Unix(1, 0), MaxAge: -1, HttpOnly: true, Secure: h.secureCookie(r), SameSite: http.SameSiteLaxMode})
}
func (h *AuthHTTP) secureCookie(r *http.Request) bool {
	if !h.config.AllowInsecureLoopback {
		return true
	}
	host, ok := requestHostname(r)
	if !ok {
		return true
	}
	return !(strings.EqualFold(host, "localhost") || (net.ParseIP(host) != nil && net.ParseIP(host).IsLoopback()))
}

func sameOriginAuthRequest(r *http.Request) bool {
	origins := r.Header.Values("Origin")
	originHeader := len(origins) > 0
	var source string
	if originHeader {
		if len(origins) != 1 {
			return false
		}
		source = strings.TrimSpace(origins[0])
	} else {
		referers := r.Header.Values("Referer")
		if len(referers) != 1 {
			return false
		}
		source = strings.TrimSpace(referers[0])
	}
	if source == "" || strings.EqualFold(source, "null") {
		return false
	}
	sourceOrigin, ok := canonicalAuthOrigin(source, !originHeader)
	if !ok {
		return false
	}
	scheme := strings.ToLower(strings.TrimSpace(r.URL.Scheme))
	if scheme == "" {
		if r.TLS != nil {
			scheme = "https"
		} else {
			scheme = "http"
		}
	}
	authority := r.Host
	if authority == "" {
		authority = r.URL.Host
	}
	requestOrigin, ok := canonicalAuthOrigin(scheme+"://"+authority, false)
	return ok && sourceOrigin == requestOrigin
}

func canonicalAuthOrigin(raw string, allowPath bool) (string, bool) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.User != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", false
	}
	if !allowPath && parsed.Path != "" && parsed.Path != "/" {
		return "", false
	}
	port := parsed.Port()
	if port == "" {
		if parsed.Scheme == "https" {
			port = "443"
		} else {
			port = "80"
		}
	}
	return strings.ToLower(parsed.Scheme) + "|" + strings.ToLower(parsed.Hostname()) + "|" + port, true
}

func requestHostname(r *http.Request) (string, bool) {
	if host := r.URL.Hostname(); host != "" {
		return host, true
	}
	parsed, err := url.Parse("//" + r.Host)
	if err != nil || parsed.Hostname() == "" {
		return "", false
	}
	return parsed.Hostname(), true
}

type authCryptoIDGenerator struct{}

func (authCryptoIDGenerator) NewID(ctx context.Context, prefix string) (string, error) {
	secret, err := (authCryptoSecretGenerator{}).NewSecret(ctx, 24)
	if err != nil {
		return "", err
	}
	return prefix + secret, nil
}

type authCryptoSecretGenerator struct{}

func (authCryptoSecretGenerator) NewSecret(ctx context.Context, size int) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if size < 16 || size > 256 {
		return "", errors.New("invalid secret size")
	}
	buffer := make([]byte, size)
	if _, err := rand.Read(buffer); err != nil {
		return "", fmt.Errorf("generate authentication secret: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buffer), nil
}
