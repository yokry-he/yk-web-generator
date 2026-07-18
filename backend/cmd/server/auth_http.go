package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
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
	authDeviceCookieName  = "yk_auth_device"
)

type authService interface {
	PasswordLogin(context.Context, authn.NormalizedContact, []byte) (authn.IssuedSession, error)
	Authenticate(context.Context, string) (authn.IssuedSession, error)
	Logout(context.Context, string, string) error
}

type otpAuthService interface {
	OTPProviderEnabled(authn.ProviderID) bool
	RequestOTP(context.Context, authn.OTPRequest) (authn.OTPRequestResult, error)
	VerifyOTP(context.Context, authn.OTPVerifyRequest) (authn.IssuedSession, error)
}

type AuthHTTPConfig struct {
	CookieName             string
	CookieMaxAge           time.Duration
	AllowInsecureLoopback  bool
	PublicOrigin           string
	LoginIPCapacity        int
	LoginIPWindow          time.Duration
	Now                    func() time.Time
	TrustedProxyCIDRs      string
	LegacyExchangeEnabled  bool
	LegacyExchangeDeadline time.Time
	LegacyAuthenticate     func(string) (string, bool)
	LegacyRevoke           func(string) bool
	LegacyCleanupTimeout   time.Duration
	SecurityEvent          func(string)
	DevelopmentInbox       developmentInboxReader
}

type AuthHTTP struct {
	service        authService
	config         AuthHTTPConfig
	publicOrigin   string
	ipLimiter      *httpAttemptLimiter
	trustedProxies []netip.Prefix
}

func legacyExchangeConfigFromEnv(getenv func(string) string) (bool, time.Time, error) {
	if getenv == nil {
		return false, time.Time{}, errors.New("legacy exchange environment reader is not configured")
	}
	switch strings.ToLower(strings.TrimSpace(getenv("AUTH_LEGACY_EXCHANGE_ENABLED"))) {
	case "", "false":
		return false, time.Time{}, nil
	case "true":
		deadline, err := time.Parse(time.RFC3339, strings.TrimSpace(getenv("AUTH_LEGACY_EXCHANGE_DEADLINE")))
		if err != nil || deadline.IsZero() {
			return false, time.Time{}, errors.New("AUTH_LEGACY_EXCHANGE_DEADLINE must be RFC3339 when legacy exchange is enabled")
		}
		return true, deadline, nil
	default:
		return false, time.Time{}, errors.New("AUTH_LEGACY_EXCHANGE_ENABLED must be true or false")
	}
}

func (h *AuthHTTP) AuthorizeApplicationRequest(ctx context.Context, token, csrf string, mutation bool) (authn.AuthorizedApplicationRequest, error) {
	authorizer, ok := h.service.(applicationRequestAuthorizer)
	if !ok {
		return authn.AuthorizedApplicationRequest{}, authn.ErrPersistence
	}
	return authorizer.AuthorizeApplicationRequest(ctx, token, csrf, mutation)
}

func (h *AuthHTTP) applicationSessionConfig() applicationSessionConfig {
	return applicationSessionConfig{Authorizer: h, CookieName: h.config.CookieName, SameOrigin: h.strictSameOrigin, ExpectedOrigin: h.publicOrigin}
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
	if config.LegacyExchangeEnabled && (config.LegacyExchangeDeadline.IsZero() || config.LegacyAuthenticate == nil || config.LegacyRevoke == nil) {
		return nil, errors.New("legacy exchange requires a deadline and legacy session callbacks")
	}
	if config.LegacyCleanupTimeout <= 0 {
		config.LegacyCleanupTimeout = 3 * time.Second
	}
	if config.LegacyCleanupTimeout < 100*time.Millisecond || config.LegacyCleanupTimeout > 10*time.Second {
		return nil, errors.New("legacy exchange cleanup timeout must be between 100ms and 10s")
	}
	if config.SecurityEvent == nil {
		config.SecurityEvent = func(event string) { slog.Error("authentication security event", "event", event) }
	}
	return &AuthHTTP{service: service, config: config, publicOrigin: publicOrigin, ipLimiter: newHTTPAttemptLimiter(config.LoginIPCapacity, config.LoginIPWindow, config.Now), trustedProxies: trustedProxies}, nil
}

func (h *AuthHTTP) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Authentication responses can contain a CSRF token, session snapshot, or
	// an explicitly development-only OTP. Never let browsers/proxies cache them.
	w.Header().Set("Cache-Control", "no-store")
	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/api/auth/config":
		h.Config(w, r)
	case r.Method == http.MethodPost && (r.URL.Path == "/api/auth/password" || r.URL.Path == "/api/auth/login" || r.URL.Path == "/api/login"):
		h.Password(w, r)
	case r.Method == http.MethodGet && (r.URL.Path == "/api/auth/session" || r.URL.Path == "/api/auth/me"):
		h.Session(w, r)
	case r.Method == http.MethodPost && r.URL.Path == "/api/auth/logout":
		h.Logout(w, r)
	case r.Method == http.MethodPost && r.URL.Path == "/api/auth/exchange":
		h.Exchange(w, r)
	case r.Method == http.MethodPost && r.URL.Path == "/api/auth/otp/request":
		h.OTPRequest(w, r)
	case r.Method == http.MethodPost && r.URL.Path == "/api/auth/otp/verify":
		h.OTPVerify(w, r)
	case r.Method == http.MethodGet && r.URL.Path == "/api/auth/dev/inbox":
		h.DevelopmentInbox(w, r)
	default:
		writeError(w, http.StatusNotFound, "not_found", "Authentication endpoint was not found.")
	}
}

type legacySessionExchanger interface {
	ExchangeLegacySession(context.Context, string) (authn.IssuedSession, error)
}

type issuedSessionRevoker interface {
	RevokeIssuedSession(context.Context, string, string) error
}

func (h *AuthHTTP) Exchange(w http.ResponseWriter, r *http.Request) {
	if !h.strictSameOrigin(r) {
		writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
		return
	}
	if !h.config.LegacyExchangeEnabled || !h.config.Now().Before(h.config.LegacyExchangeDeadline) {
		writeError(w, http.StatusGone, "legacy_exchange_disabled", "The legacy session exchange window is closed.")
		return
	}
	_, cookieCount, _ := exactSessionCookie(r, h.config.CookieName)
	if cookieCount != 0 || len(r.Header.Values("Authorization")) != 1 {
		writeError(w, http.StatusUnauthorized, "unauthorized", "A valid legacy session is required.")
		return
	}
	legacyToken := bearerToken(r)
	if legacyToken == "" {
		writeError(w, http.StatusUnauthorized, "unauthorized", "A valid legacy session is required.")
		return
	}
	userID, ok := h.config.LegacyAuthenticate(legacyToken)
	if !ok || userID == "" {
		writeError(w, http.StatusUnauthorized, "unauthorized", "A valid legacy session is required.")
		return
	}
	exchanger, ok := h.service.(legacySessionExchanger)
	if !ok {
		writeError(w, http.StatusInternalServerError, "authentication_failed", "Authentication could not be completed.")
		return
	}
	issued, err := exchanger.ExchangeLegacySession(r.Context(), userID)
	if err != nil {
		if errors.Is(err, authn.ErrUnauthorized) || errors.Is(err, authn.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "unauthorized", "A valid legacy session is required.")
			return
		}
		writeError(w, http.StatusInternalServerError, "authentication_failed", "Authentication could not be completed.")
		return
	}
	// Revocation happens only after the persistent transaction succeeds. The
	// legacy service owns atomic one-time validation; a second exchange fails.
	if !h.config.LegacyRevoke(legacyToken) {
		// Cross-store exchange cannot be one database transaction. Use a bounded,
		// request-independent cleanup context so client cancellation cannot leave
		// the just-created Cookie session active.
		cleanupCtx, cancel := context.WithTimeout(context.Background(), h.config.LegacyCleanupTimeout)
		revoker, ok := h.service.(issuedSessionRevoker)
		cleanupErr := errors.New("issued session cleanup is not configured")
		if ok {
			cleanupErr = revoker.RevokeIssuedSession(cleanupCtx, issued.SessionToken, "legacy_exchange_compensation")
		}
		cancel()
		if cleanupErr != nil {
			h.config.SecurityEvent("legacy_exchange_cleanup_failed")
		}
		writeError(w, http.StatusInternalServerError, "authentication_failed", "Authentication could not be completed.")
		return
	}
	h.setSessionCookie(w, r, issued.SessionToken, issued.Session.ExpiresAt)
	writeJSON(w, http.StatusOK, issued.Session)
}

func (h *AuthHTTP) Config(w http.ResponseWriter, _ *http.Request) {
	providers := map[string]bool{"password": true, "email": false, "sms": false, "google": false, "github": false}
	if otp, ok := h.service.(otpAuthService); ok {
		providers["email"] = otp.OTPProviderEnabled(authn.ProviderEmail)
		providers["sms"] = otp.OTPProviderEnabled(authn.ProviderSMS)
	}
	writeJSON(w, http.StatusOK, map[string]any{"providers": providers, "session": map[string]any{"cookie": true, "csrfHeader": "X-CSRF-Token"}})
}

type otpHTTPRequest struct {
	Provider    string
	Target      string
	ChallengeID string
	Code        string
}

func (h *AuthHTTP) OTPRequest(w http.ResponseWriter, r *http.Request) {
	if !h.strictSameOrigin(r) {
		writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
		return
	}
	request, ok := decodeOTPHTTPRequest(w, r, false)
	if !ok {
		return
	}
	provider := authn.ProviderID(request.Provider)
	otp, configured := h.service.(otpAuthService)
	if !configured || !otp.OTPProviderEnabled(provider) {
		writeError(w, http.StatusServiceUnavailable, "provider_unavailable", "This verification provider is not configured.")
		return
	}
	requestContext, ok := h.otpRequestContext(w, r)
	if !ok {
		return
	}
	result, err := otp.RequestOTP(r.Context(), authn.OTPRequest{Provider: provider, Target: request.Target, Context: requestContext})
	if err != nil {
		switch {
		case errors.Is(err, authn.ErrRateLimited):
			seconds := int64((result.RetryAfter + time.Second - 1) / time.Second)
			if seconds < 1 {
				seconds = 1
			}
			w.Header().Set("Retry-After", fmt.Sprintf("%d", seconds))
			writeError(w, http.StatusTooManyRequests, "rate_limited", "Please wait before requesting another verification code.")
		case errors.Is(err, authn.ErrProviderUnavailable):
			writeError(w, http.StatusServiceUnavailable, "provider_unavailable", "The verification code could not be delivered.")
		case errors.Is(err, authn.ErrChallengeInvalid):
			writeError(w, http.StatusBadRequest, "invalid_request", "The verification target is invalid.")
		default:
			writeError(w, http.StatusInternalServerError, "authentication_failed", "Authentication could not be completed.")
		}
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{
		"status": "accepted", "challengeId": result.ChallengeID,
		"retryAfterSeconds": int64((result.RetryAfter + time.Second - 1) / time.Second),
		"message":           "If the target can receive verification messages, a code has been sent.",
	})
}

func (h *AuthHTTP) OTPVerify(w http.ResponseWriter, r *http.Request) {
	if !h.strictSameOrigin(r) {
		writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
		return
	}
	request, ok := decodeOTPHTTPRequest(w, r, true)
	if !ok {
		return
	}
	provider := authn.ProviderID(request.Provider)
	otp, configured := h.service.(otpAuthService)
	if !configured || !otp.OTPProviderEnabled(provider) {
		writeError(w, http.StatusServiceUnavailable, "provider_unavailable", "This verification provider is not configured.")
		return
	}
	requestContext, ok := h.otpRequestContext(w, r)
	if !ok {
		return
	}
	issued, err := otp.VerifyOTP(r.Context(), authn.OTPVerifyRequest{Provider: provider, Target: request.Target, ChallengeID: request.ChallengeID, Code: request.Code, Context: requestContext})
	if err != nil {
		switch {
		case errors.Is(err, authn.ErrChallengeExpired):
			writeError(w, http.StatusGone, "otp_expired", "The verification code has expired.")
		case errors.Is(err, authn.ErrChallengeConsumed):
			writeError(w, http.StatusConflict, "otp_consumed", "The verification code has already been used.")
		case errors.Is(err, authn.ErrChallengeAttemptsExceeded):
			writeError(w, http.StatusTooManyRequests, "otp_attempts_exhausted", "Too many verification attempts.")
		case errors.Is(err, authn.ErrChallengeInvalid), errors.Is(err, authn.ErrUnauthorized):
			writeError(w, http.StatusUnauthorized, "otp_invalid", "The verification code is invalid.")
		case errors.Is(err, authn.ErrProviderUnavailable):
			writeError(w, http.StatusServiceUnavailable, "provider_unavailable", "This verification provider is not configured.")
		default:
			writeError(w, http.StatusInternalServerError, "authentication_failed", "Authentication could not be completed.")
		}
		return
	}
	h.setSessionCookie(w, r, issued.SessionToken, issued.Session.ExpiresAt)
	writeJSON(w, http.StatusOK, issued.Session)
}

func decodeOTPHTTPRequest(w http.ResponseWriter, r *http.Request, verify bool) (otpHTTPRequest, bool) {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", "Content-Type must be application/json.")
		return otpHTTPRequest{}, false
	}
	r.Body = http.MaxBytesReader(w, r.Body, authRequestBodyLimit)
	decoder := json.NewDecoder(r.Body)
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be one JSON object with known fields.")
		return otpHTTPRequest{}, false
	}
	request := otpHTTPRequest{}
	seen := map[string]bool{}
	for decoder.More() {
		keyToken, keyErr := decoder.Token()
		key, keyOK := keyToken.(string)
		if keyErr != nil || !keyOK || seen[key] {
			writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be one JSON object with known fields.")
			return otpHTTPRequest{}, false
		}
		seen[key] = true
		valueToken, valueErr := decoder.Token()
		value, valueOK := valueToken.(string)
		if valueErr != nil || !valueOK {
			writeError(w, http.StatusBadRequest, "invalid_json", "Verification fields must be strings.")
			return otpHTTPRequest{}, false
		}
		switch key {
		case "provider":
			request.Provider = value
		case "target":
			request.Target = value
		case "challengeId":
			if !verify {
				writeError(w, http.StatusBadRequest, "invalid_json", "Request body contains an unknown field.")
				return otpHTTPRequest{}, false
			}
			request.ChallengeID = value
		case "code":
			if !verify {
				writeError(w, http.StatusBadRequest, "invalid_json", "Request body contains an unknown field.")
				return otpHTTPRequest{}, false
			}
			request.Code = value
		default:
			writeError(w, http.StatusBadRequest, "invalid_json", "Request body contains an unknown field.")
			return otpHTTPRequest{}, false
		}
	}
	if _, err := decoder.Token(); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be one JSON object with known fields.")
		return otpHTTPRequest{}, false
	}
	if trailing, err := decoder.Token(); err != io.EOF || trailing != nil || request.Provider == "" || request.Target == "" || (verify && (request.ChallengeID == "" || request.Code == "")) {
		writeError(w, http.StatusBadRequest, "invalid_request", "Required verification fields are missing.")
		return otpHTTPRequest{}, false
	}
	return request, true
}

func (h *AuthHTTP) otpRequestContext(w http.ResponseWriter, r *http.Request) (authn.OTPRequestContext, bool) {
	ip, err := h.clientIP(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request_context", "Request network context is invalid.")
		return authn.OTPRequestContext{}, false
	}
	deviceID := exactDeviceCookie(r)
	if deviceID == "" {
		secret := make([]byte, 16)
		if _, err := rand.Read(secret); err != nil {
			writeError(w, http.StatusInternalServerError, "authentication_failed", "Authentication could not be completed.")
			return authn.OTPRequestContext{}, false
		}
		deviceID = base64.RawURLEncoding.EncodeToString(secret)
		h.setDeviceCookie(w, r, deviceID)
	}
	bits := 64
	if ip.Is4() {
		bits = 24
	}
	network := netip.PrefixFrom(ip, bits).Masked().String()
	return authn.OTPRequestContext{IP: ip.String(), Network: network, DeviceID: deviceID, UserAgent: r.UserAgent()}, true
}

func exactDeviceCookie(r *http.Request) string {
	cookies := r.CookiesNamed(authDeviceCookieName)
	if len(cookies) != 1 || len(cookies[0].Value) < 16 || len(cookies[0].Value) > 128 {
		return ""
	}
	if _, err := base64.RawURLEncoding.DecodeString(cookies[0].Value); err != nil {
		return ""
	}
	return cookies[0].Value
}

func (h *AuthHTTP) setDeviceCookie(w http.ResponseWriter, r *http.Request, value string) {
	const lifetime = 30 * 24 * time.Hour
	http.SetCookie(w, &http.Cookie{Name: authDeviceCookieName, Value: value, Path: "/api/auth", MaxAge: int(lifetime.Seconds()), Expires: h.config.Now().Add(lifetime), HttpOnly: true, Secure: h.secureCookie(r), SameSite: http.SameSiteLaxMode})
}

func (h *AuthHTTP) DevelopmentInbox(w http.ResponseWriter, r *http.Request) {
	if h.config.DevelopmentInbox == nil {
		writeError(w, http.StatusNotFound, "not_found", "Authentication endpoint was not found.")
		return
	}
	ip, err := h.clientIP(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request_context", "Request network context is invalid.")
		return
	}
	if !ip.IsLoopback() {
		token, _, ok := exactSessionCookie(r, h.config.CookieName)
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
			return
		}
		authorized, err := h.AuthorizeApplicationRequest(r.Context(), token, "", false)
		if err != nil {
			if errors.Is(err, authn.ErrUnauthorized) {
				writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
			} else {
				writeError(w, http.StatusServiceUnavailable, "authentication_unavailable", "Authentication is temporarily unavailable.")
			}
			return
		}
		if !authorized.Actor.HasPermission("settings.manage") {
			writeError(w, http.StatusForbidden, "forbidden", "This action requires platform settings permission.")
			return
		}
	}
	query := r.URL.Query()
	if len(query) != 2 || len(query["provider"]) != 1 || len(query["target"]) != 1 {
		writeError(w, http.StatusBadRequest, "invalid_request", "Provider and target are required.")
		return
	}
	provider := authn.ProviderID(query.Get("provider"))
	contact, err := authn.NormalizeOTPContact(provider, query.Get("target"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Provider or target is invalid.")
		return
	}
	message, ok := h.config.DevelopmentInbox.Latest(provider, contact.Value)
	if !ok {
		writeError(w, http.StatusNotFound, "not_found", "No development message is available.")
		return
	}
	writeJSON(w, http.StatusOK, message)
}

type passwordLoginRequest struct {
	Contact  string `json:"contact"`
	Email    string `json:"email"`
	Password []byte `json:"-"`
}

func (h *AuthHTTP) Password(w http.ResponseWriter, r *http.Request) {
	if !h.strictSameOrigin(r) {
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
	sessionToken, _, ok := exactSessionCookie(r, h.config.CookieName)
	if !ok {
		h.clearSessionCookie(w, r)
		writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
		return
	}
	issued, err := h.service.Authenticate(r.Context(), sessionToken)
	if errors.Is(err, authn.ErrUnauthorized) {
		h.clearSessionCookie(w, r)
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
	if !h.strictSameOrigin(r) {
		writeError(w, http.StatusForbidden, "csrf_rejected", "Request authenticity could not be verified.")
		return
	}
	sessionToken, _, ok := exactSessionCookie(r, h.config.CookieName)
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
		return
	}
	if err := h.service.Logout(r.Context(), sessionToken, r.Header.Get("X-CSRF-Token")); err != nil {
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

// exactSessionCookie rejects ambiguous or empty Cookie credentials. count is
// returned separately so the exchange endpoint can require exactly zero.
func exactSessionCookie(r *http.Request, name string) (value string, count int, ok bool) {
	if r == nil || strings.TrimSpace(name) == "" {
		return "", 0, false
	}
	cookies := r.CookiesNamed(name)
	if len(cookies) != 1 || strings.TrimSpace(cookies[0].Value) == "" {
		return "", len(cookies), false
	}
	return cookies[0].Value, 1, true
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
		return canonicalOriginsEqual(sourceOrigin, h.publicOrigin)
	}
	requestOrigin, ok := canonicalAuthOrigin(scheme+"://"+authority, false)
	return ok && canonicalOriginsEqual(sourceOrigin, requestOrigin)
}

func (h *AuthHTTP) strictSameOrigin(r *http.Request) bool {
	return len(r.Header.Values("Origin")) == 1 && h.sameOrigin(r)
}

func canonicalAuthOrigin(raw string, allowPath bool) (string, bool) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed == nil {
		return "", false
	}
	scheme := strings.ToLower(parsed.Scheme)
	if parsed.Opaque != "" || parsed.User != nil || (scheme != "http" && scheme != "https") || parsed.Hostname() == "" || parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || parsed.RawFragment != "" {
		return "", false
	}
	if strings.ContainsAny(raw, " \t\r\n,") || (!allowPath && (parsed.Path != "" || parsed.RawPath != "")) || strings.HasSuffix(parsed.Host, ":") {
		return "", false
	}
	port := parsed.Port()
	if port == "" {
		if scheme == "https" {
			port = "443"
		} else {
			port = "80"
		}
	}
	return scheme + "|" + strings.ToLower(parsed.Hostname()) + "|" + port, true
}

func canonicalOriginsEqual(left, right string) bool {
	return subtle.ConstantTimeCompare([]byte(left), []byte(right)) == 1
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
