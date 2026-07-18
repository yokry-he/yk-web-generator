package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"

	"yk-web-generator/backend/internal/authn"
)

const (
	authRequestBodyLimit  = 8 << 10
	authSessionCookieName = "yk_session"
)

type authService interface {
	PasswordLogin(context.Context, authn.NormalizedContact, []byte) (authn.IssuedSession, error)
	Authenticate(context.Context, string) (authn.IssuedSession, error)
	Logout(context.Context, string, string) error
}

type AuthHTTPConfig struct {
	CookieName            string
	CookieMaxAge          time.Duration
	AllowInsecureLoopback bool
	PublicOrigin          string
	LoginIPCapacity       int
	LoginIPWindow         time.Duration
	Now                   func() time.Time
	TrustedProxyCIDRs     string
}

type AuthHTTP struct {
	service        authService
	config         AuthHTTPConfig
	publicOrigin   string
	ipLimiter      *httpAttemptLimiter
	trustedProxies []netip.Prefix
}

func NewAuthHTTP(service authService, config AuthHTTPConfig) (*AuthHTTP, error) {
	if service == nil {
		return nil, errors.New("authentication HTTP service is not configured")
	}
	if config.CookieName == "" {
		config.CookieName = authSessionCookieName
	}
	if config.CookieMaxAge <= 0 {
		config.CookieMaxAge = authn.DefaultSessionPolicy().AbsoluteTTL
	}
	var publicOrigin string
	if config.PublicOrigin != "" {
		parsed, err := url.Parse(config.PublicOrigin)
		if err != nil || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" || parsed.User != nil {
			return nil, errors.New("AUTH_PUBLIC_ORIGIN must be an absolute http/https origin without path")
		}
		var ok bool
		publicOrigin, ok = canonicalAuthOrigin(config.PublicOrigin, false)
		if !ok {
			return nil, errors.New("AUTH_PUBLIC_ORIGIN must be an absolute http/https origin without path")
		}
	}
	trustedProxies, err := parseTrustedProxyCIDRs(config.TrustedProxyCIDRs)
	if err != nil {
		return nil, err
	}
	if config.LoginIPCapacity <= 0 {
		config.LoginIPCapacity = 30
	}
	if config.LoginIPWindow <= 0 {
		config.LoginIPWindow = 5 * time.Minute
	}
	if config.Now == nil {
		config.Now = time.Now
	}
	return &AuthHTTP{service: service, config: config, publicOrigin: publicOrigin, ipLimiter: newHTTPAttemptLimiter(config.LoginIPCapacity, config.LoginIPWindow, config.Now), trustedProxies: trustedProxies}, nil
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
	Password []byte `json:"-"`
}

func (h *AuthHTTP) Password(w http.ResponseWriter, r *http.Request) {
	if !h.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
		return
	}
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", "Content-Type must be application/json.")
		return
	}
	var request passwordLoginRequest
	defer func() { clear(request.Password) }()
	if err := decodePasswordLoginJSON(w, r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be one JSON object with known fields.")
		return
	}
	contactValue := strings.TrimSpace(request.Contact)
	if contactValue != "" && strings.TrimSpace(request.Email) != "" {
		writeError(w, http.StatusBadRequest, "invalid_request", "contact and email are mutually exclusive.")
		return
	}
	if contactValue == "" {
		contactValue = strings.TrimSpace(request.Email)
	}
	contact := authn.NormalizedContact{Kind: authn.ContactPhone, Value: contactValue}
	if strings.Contains(contactValue, "@") {
		contact.Kind = authn.ContactEmail
		contact.Value = strings.ToLower(contactValue)
	}
	password := request.Password
	request.Password = nil
	defer clear(password)
	clientIP, clientErr := h.clientIP(r)
	if clientErr != nil {
		writeError(w, http.StatusBadRequest, "invalid_request_context", "Request network context is invalid.")
		return
	}
	if !h.ipLimiter.Allow(authn.DigestSecret(clientIP.String())) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many authentication attempts.")
		return
	}
	issued, err := h.service.PasswordLogin(r.Context(), contact, password)
	if errors.Is(err, authn.ErrRateLimited) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many authentication attempts.")
		return
	}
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
	if !h.sameOrigin(r) {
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

func decodePasswordLoginJSON(w http.ResponseWriter, r *http.Request, target *passwordLoginRequest) (returnErr error) {
	defer func() {
		if returnErr != nil {
			clear(target.Password)
			target.Password = nil
		}
	}()
	r.Body = http.MaxBytesReader(w, r.Body, authRequestBodyLimit)
	decoder := json.NewDecoder(r.Body)
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		return errors.New("expected JSON object")
	}
	seen := map[string]bool{}
	for decoder.More() {
		keyToken, err := decoder.Token()
		if err != nil {
			return err
		}
		key, ok := keyToken.(string)
		if !ok || seen[key] {
			return errors.New("duplicate or invalid key")
		}
		seen[key] = true
		valueToken, err := decoder.Token()
		if err != nil {
			return err
		}
		// encoding/json exposes string tokens as immutable Go strings, which
		// cannot be wiped. Copy the password immediately into the only mutable
		// buffer retained beyond this decoder iteration.
		value, ok := valueToken.(string)
		if !ok {
			return errors.New("fields must be strings")
		}
		switch key {
		case "contact":
			target.Contact = value
		case "email":
			target.Email = value
		case "password":
			target.Password = []byte(value)
		default:
			return errors.New("unknown field")
		}
	}
	if _, err := decoder.Token(); err != nil {
		return err
	}
	if token, err := decoder.Token(); err != io.EOF || token != nil {
		return errors.New("multiple JSON values")
	}
	if len(target.Password) == 0 {
		return errors.New("password required")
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

func (h *AuthHTTP) sameOrigin(r *http.Request) bool {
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
	if h.publicOrigin != "" {
		return sourceOrigin == h.publicOrigin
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
	defer clear(buffer)
	if _, err := rand.Read(buffer); err != nil {
		return "", fmt.Errorf("generate authentication secret: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buffer), nil
}

type httpAttemptWindow struct {
	started time.Time
	count   int
}
type httpAttemptLimiter struct {
	mu       sync.Mutex
	capacity int
	window   time.Duration
	now      func() time.Time
	entries  map[string]httpAttemptWindow
}

func newHTTPAttemptLimiter(capacity int, window time.Duration, now func() time.Time) *httpAttemptLimiter {
	return &httpAttemptLimiter{capacity: capacity, window: window, now: now, entries: make(map[string]httpAttemptWindow)}
}
func (l *httpAttemptLimiter) Allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	entry := l.entries[key]
	if entry.started.IsZero() {
		for existing, value := range l.entries {
			if now.Sub(value.started) >= l.window {
				delete(l.entries, existing)
			}
		}
	}
	if entry.started.IsZero() && len(l.entries) >= 4096 {
		return false
	}
	if entry.started.IsZero() || now.Sub(entry.started) >= l.window {
		entry = httpAttemptWindow{started: now}
	}
	if entry.count >= l.capacity {
		return false
	}
	entry.count++
	l.entries[key] = entry
	return true
}

func parseTrustedProxyCIDRs(raw string) ([]netip.Prefix, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	parts := strings.Split(raw, ",")
	prefixes := make([]netip.Prefix, 0, len(parts))
	for _, part := range parts {
		prefix, err := netip.ParsePrefix(strings.TrimSpace(part))
		if err != nil {
			return nil, errors.New("AUTH_TRUSTED_PROXY_CIDRS contains an invalid CIDR")
		}
		prefixes = append(prefixes, prefix.Masked())
	}
	return prefixes, nil
}
func (h *AuthHTTP) isTrustedProxy(addr netip.Addr) bool {
	addr = addr.Unmap()
	for _, prefix := range h.trustedProxies {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}
func (h *AuthHTTP) clientIP(r *http.Request) (netip.Addr, error) {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	remote, err := netip.ParseAddr(strings.TrimSpace(host))
	if err != nil {
		return netip.Addr{}, err
	}
	remote = remote.Unmap()
	if !h.isTrustedProxy(remote) {
		return remote, nil
	}
	raw := strings.Join(r.Header.Values("X-Forwarded-For"), ",")
	if strings.TrimSpace(raw) == "" {
		return remote, nil
	}
	parts := strings.Split(raw, ",")
	addresses := make([]netip.Addr, 0, len(parts))
	for _, part := range parts {
		addr, err := netip.ParseAddr(strings.TrimSpace(part))
		if err != nil {
			return netip.Addr{}, err
		}
		addresses = append(addresses, addr.Unmap())
	}
	for index := len(addresses) - 1; index >= 0; index-- {
		if !h.isTrustedProxy(addresses[index]) {
			return addresses[index], nil
		}
	}
	return addresses[0], nil
}
