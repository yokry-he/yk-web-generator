package authn

import (
	"net/url"
	"strings"
	"unicode"
	"unicode/utf8"
)

const maxRedirectDecodeDepth = 16

// SafeRedirect accepts only already-normalized, origin-relative absolute-path
// references. It returns ok=false for an absent or rejected explicit target.
// The fallback is independently checked and collapses to "/" when unsafe.
func SafeRedirect(raw, fallback string) (string, bool) {
	safeFallback := "/"
	if validRedirectTarget(fallback) {
		safeFallback = fallback
	}
	if !validRedirectTarget(raw) {
		return safeFallback, false
	}
	return raw, true
}

func validRedirectTarget(raw string) bool {
	if raw == "" || !utf8.ValidString(raw) {
		return false
	}

	candidate := raw
	for depth := 0; depth < maxRedirectDecodeDepth; depth++ {
		if !validRedirectLayer(candidate) {
			return false
		}
		decoded, err := url.PathUnescape(candidate)
		if err != nil {
			return false
		}
		if decoded == candidate {
			return true
		}
		candidate = decoded
	}

	// Excessive nested encoding is unnecessary for a navigation target and can
	// make different proxy/router decoding depths disagree. Fail closed.
	return false
}

func validRedirectLayer(candidate string) bool {
	if !utf8.ValidString(candidate) || containsRedirectForbiddenRune(candidate) {
		return false
	}
	if !strings.HasPrefix(candidate, "/") || strings.HasPrefix(candidate, "//") {
		return false
	}

	parsed, err := url.Parse(candidate)
	if err != nil || parsed.IsAbs() || parsed.Scheme != "" || parsed.Host != "" || parsed.User != nil || parsed.Opaque != "" {
		return false
	}
	if !strings.HasPrefix(parsed.Path, "/") || strings.HasPrefix(parsed.Path, "//") {
		return false
	}
	if hasDotPathSegment(parsed.Path) || isAuthenticationLoop(parsed.Path) {
		return false
	}
	return true
}

func containsRedirectForbiddenRune(value string) bool {
	for _, current := range value {
		if current == '\\' || unicode.IsControl(current) {
			return true
		}
	}
	return false
}

func hasDotPathSegment(path string) bool {
	for _, segment := range strings.Split(path, "/") {
		if segment == "." || segment == ".." {
			return true
		}
	}
	return false
}

func isAuthenticationLoop(path string) bool {
	normalized := strings.ToLower(strings.TrimRight(path, "/"))
	if normalized == "" {
		normalized = "/"
	}
	if normalized == "/login" || strings.HasPrefix(normalized, "/login/") {
		return true
	}

	segments := strings.Split(strings.Trim(normalized, "/"), "/")
	for oauthIndex, segment := range segments {
		if segment != "oauth" {
			continue
		}
		for _, following := range segments[oauthIndex+1:] {
			if following == "callback" {
				return true
			}
		}
	}
	return false
}
