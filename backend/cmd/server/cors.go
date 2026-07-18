package main

import (
	"net/http"
	"strings"
)

type corsPolicy struct {
	ExpectedOrigin string
}

var (
	corsAllowedMethods = []string{http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodOptions}
	corsAllowedHeaders = []string{"X-CSRF-Token", "Content-Type", "If-Match", "Idempotency-Key", "Authorization"}
)

func cors(next http.Handler, policy corsPolicy) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appendVary(w.Header(), "Origin")
		origins := r.Header.Values("Origin")
		if len(origins) == 0 {
			if r.Method == http.MethodOptions && len(r.Header.Values("Access-Control-Request-Method")) != 0 {
				writeError(w, http.StatusForbidden, "cors_rejected", "Cross-origin request is not allowed.")
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		if len(origins) != 1 {
			writeError(w, http.StatusForbidden, "cors_rejected", "Cross-origin request is not allowed.")
			return
		}
		origin := strings.TrimSpace(origins[0])
		canonicalOrigin, validOrigin := canonicalAuthOrigin(origin, false)
		if origin == "" || strings.EqualFold(origin, "null") || !validOrigin {
			writeError(w, http.StatusForbidden, "cors_rejected", "Cross-origin request is not allowed.")
			return
		}
		crossOrigin := policy.ExpectedOrigin != ""
		if crossOrigin {
			if !canonicalOriginsEqual(canonicalOrigin, policy.ExpectedOrigin) {
				writeError(w, http.StatusForbidden, "cors_rejected", "Cross-origin request is not allowed.")
				return
			}
		} else if !sameRequestOrigin(r, origin) {
			writeError(w, http.StatusForbidden, "cors_rejected", "Cross-origin request is not allowed.")
			return
		}

		if r.Method == http.MethodOptions {
			if !validCORSPreflight(r) {
				writeError(w, http.StatusForbidden, "cors_rejected", "Cross-origin preflight is not allowed.")
				return
			}
			if crossOrigin {
				setCORSResponseHeaders(w.Header(), origin)
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if crossOrigin {
			setCORSResponseHeaders(w.Header(), origin)
		}
		next.ServeHTTP(w, r)
	})
}

func sameRequestOrigin(r *http.Request, origin string) bool {
	source, ok := canonicalAuthOrigin(origin, false)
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
	target, ok := canonicalAuthOrigin(scheme+"://"+authority, false)
	return ok && canonicalOriginsEqual(source, target)
}

func validCORSPreflight(r *http.Request) bool {
	requestedMethods := r.Header.Values("Access-Control-Request-Method")
	if len(requestedMethods) != 1 || !containsFold(corsAllowedMethods, strings.TrimSpace(requestedMethods[0])) {
		return false
	}
	requestedHeaders := r.Header.Values("Access-Control-Request-Headers")
	if len(requestedHeaders) == 0 {
		return true
	}
	for _, raw := range requestedHeaders {
		parts := strings.Split(raw, ",")
		for _, part := range parts {
			header := strings.TrimSpace(part)
			if header == "" || !containsFold(corsAllowedHeaders, header) {
				return false
			}
		}
	}
	return true
}

func setCORSResponseHeaders(header http.Header, origin string) {
	header.Set("Access-Control-Allow-Origin", origin)
	header.Set("Access-Control-Allow-Credentials", "true")
	header.Set("Access-Control-Allow-Methods", strings.Join(corsAllowedMethods, ","))
	header.Set("Access-Control-Allow-Headers", strings.Join(corsAllowedHeaders, ","))
	header.Set("Access-Control-Expose-Headers", "ETag,X-Request-ID")
}

func appendVary(header http.Header, token string) {
	for _, value := range header.Values("Vary") {
		for _, existing := range strings.Split(value, ",") {
			if strings.EqualFold(strings.TrimSpace(existing), token) {
				return
			}
		}
	}
	header.Add("Vary", token)
}

func containsFold(values []string, candidate string) bool {
	if candidate == "" {
		return false
	}
	for _, value := range values {
		if strings.EqualFold(value, candidate) {
			return true
		}
	}
	return false
}
