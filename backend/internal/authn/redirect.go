package authn

import (
	"net/url"
	"strings"
	"unicode"
	"unicode/utf8"
)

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
	if !validRedirectLayer(raw) {
		return false
	}

	// Validate percent escapes across the full target exactly once so malformed
	// query/fragment escapes and encoded controls/backslashes cannot cross the
	// boundary. Only the path is router-sensitive: recursive %XX data in query or
	// fragment remains opaque, while a residual path escape is rejected.
	decoded, err := url.PathUnescape(raw)
	if err != nil || !utf8.ValidString(decoded) || containsRedirectForbiddenRune(decoded) {
		return false
	}
	parsed, err := url.Parse(raw)
	return err == nil && !containsPercentEscape(parsed.Path)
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

func containsPercentEscape(value string) bool {
	for index := 0; index+2 < len(value); index++ {
		if value[index] == '%' && isHexDigit(value[index+1]) && isHexDigit(value[index+2]) {
			return true
		}
	}
	return false
}

func isHexDigit(value byte) bool {
	return (value >= '0' && value <= '9') || (value >= 'a' && value <= 'f') || (value >= 'A' && value <= 'F')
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
