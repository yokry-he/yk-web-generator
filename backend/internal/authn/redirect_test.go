package authn

import "testing"

func TestSafeRedirectAcceptsNormalizedInternalReferences(t *testing.T) {
	t.Parallel()

	tests := []string{
		"/",
		"/templates?tab=mine",
		"/builder/doc_1",
		"/作品/你好?tab=%E6%88%91#详情",
		"/search?q=%2Fsafe#results",
		"/search?q=100%25",
		"/docs/%25",
		"/docs/%25zz",
		"/search?next=%252Fbuilder",
		"/search#next=%252Fbuilder",
		"/login-not-a-loop",
	}
	for _, target := range tests {
		target := target
		t.Run(target, func(t *testing.T) {
			t.Parallel()
			got, ok := SafeRedirect(target, "/fallback")
			if !ok {
				t.Fatalf("SafeRedirect(%q) rejected a safe internal target; got %q", target, got)
			}
			if got != target {
				t.Fatalf("SafeRedirect(%q) = %q, want the normalized input unchanged", target, got)
			}
		})
	}
}

func TestSafeRedirectRejectsOriginChangesAndParserTricks(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		raw  string
	}{
		{name: "empty", raw: ""},
		{name: "absolute URL", raw: "https://evil.example/path"},
		{name: "scheme relative", raw: "//evil.example/path"},
		{name: "triple slash", raw: "///evil.example/path"},
		{name: "scheme", raw: "javascript:alert(1)"},
		{name: "userinfo", raw: "//user@evil.example/path"},
		{name: "encoded leading slash", raw: "/%2Fevil.example/path"},
		{name: "literal backslash", raw: "/\\evil.example/path"},
		{name: "encoded backslash", raw: "/%5cevil.example/path"},
		{name: "double encoded backslash", raw: "/%255cevil.example/path"},
		{name: "recursive percent encoding", raw: "/docs/%252Fprivate"},
		{name: "recursive dot segment", raw: "/builder/%252e%252e/login"},
		{name: "recursive login loop", raw: "/l%256fgin"},
		{name: "literal carriage return", raw: "/safe\rmalicious"},
		{name: "encoded newline", raw: "/safe?next=%0aSet-Cookie"},
		{name: "C0 control", raw: "/safe\x1fpath"},
		{name: "malformed percent", raw: "/safe/%zz"},
		{name: "malformed query percent", raw: "/search?next=%zz"},
		{name: "invalid UTF-8", raw: string([]byte{'/', 0xff})},
		{name: "literal dot segment", raw: "/builder/../login"},
		{name: "encoded dot segment", raw: "/builder/%2e%2e/login"},
	}
	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			got, ok := SafeRedirect(test.raw, "/templates")
			if ok {
				t.Fatalf("SafeRedirect(%q) unexpectedly accepted target %q", test.raw, got)
			}
			if got != "/templates" {
				t.Fatalf("SafeRedirect(%q) fallback = %q, want /templates", test.raw, got)
			}
		})
	}
}

func TestSafeRedirectRejectsLoginAndOAuthCallbackLoops(t *testing.T) {
	t.Parallel()

	tests := []string{
		"/login",
		"/login?redirect=%2Fbuilder",
		"/LOGIN#again",
		"/login/continue",
		"/oauth/callback",
		"/auth/oauth/callback?code=secret",
		"/api/auth/oauth/google/callback?code=secret",
		"/api/auth/oauth/github/callback/",
		"/api/auth/oauth/google/callback/continue",
	}
	for _, target := range tests {
		target := target
		t.Run(target, func(t *testing.T) {
			t.Parallel()
			got, ok := SafeRedirect(target, "/")
			if ok || got != "/" {
				t.Fatalf("SafeRedirect(%q) = (%q, %v), want (\"/\", false)", target, got, ok)
			}
		})
	}
}

func TestSafeRedirectValidatesFallbackIndependently(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		fallback string
		want     string
	}{
		{name: "safe fallback", fallback: "/templates?tab=mine", want: "/templates?tab=mine"},
		{name: "absolute fallback", fallback: "https://evil.example", want: "/"},
		{name: "login fallback", fallback: "/login", want: "/"},
		{name: "empty fallback", fallback: "", want: "/"},
		{name: "callback fallback", fallback: "/api/auth/oauth/google/callback", want: "/"},
	}
	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			got, ok := SafeRedirect("", test.fallback)
			if ok {
				t.Fatal("empty explicit target must return ok=false")
			}
			if got != test.want {
				t.Fatalf("fallback = %q, want %q", got, test.want)
			}
		})
	}
}
