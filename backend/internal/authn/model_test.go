package authn

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestStableProviderAndChallengeValues(t *testing.T) {
	t.Parallel()

	providers := []ProviderID{ProviderPassword, ProviderEmail, ProviderSMS, ProviderGoogle, ProviderGitHub}
	if got := joinProviderValues(providers); got != "password,email,sms,google,github" {
		t.Fatalf("provider values = %q", got)
	}
	purposes := []ChallengePurpose{ChallengePurposeLogin, ChallengePurposePasswordReset, ChallengePurposeOAuthLogin}
	if got := joinPurposeValues(purposes); got != "login,password_reset,oauth_login" {
		t.Fatalf("challenge purpose values = %q", got)
	}
	contacts := []ContactKind{ContactEmail, ContactPhone}
	if got := joinContactValues(contacts); got != "email,phone" {
		t.Fatalf("contact kind values = %q", got)
	}
	identityProviders := []IdentityProvider{IdentityProviderPassword, IdentityProviderEmail, IdentityProviderPhone, IdentityProviderGoogle, IdentityProviderGitHub}
	if got := joinIdentityProviderValues(identityProviders); got != "password,email,phone,google,github" {
		t.Fatalf("identity provider values = %q", got)
	}
}

func TestIdentityProviderForTransportMakesSMSPhoneMappingExplicit(t *testing.T) {
	t.Parallel()

	tests := []struct {
		transport ProviderID
		want      IdentityProvider
	}{
		{transport: ProviderPassword, want: IdentityProviderPassword},
		{transport: ProviderEmail, want: IdentityProviderEmail},
		{transport: ProviderSMS, want: IdentityProviderPhone},
		{transport: ProviderGoogle, want: IdentityProviderGoogle},
		{transport: ProviderGitHub, want: IdentityProviderGitHub},
	}
	for _, test := range tests {
		got, ok := IdentityProviderForTransport(test.transport)
		if !ok || got != test.want {
			t.Fatalf("IdentityProviderForTransport(%q) = (%q, %v), want (%q, true)", test.transport, got, ok, test.want)
		}
	}
	if got, ok := IdentityProviderForTransport(ProviderID("unknown")); ok || got != "" {
		t.Fatalf("unknown transport mapped to (%q, %v)", got, ok)
	}
}

func TestStableAuthenticationErrorsAreDistinct(t *testing.T) {
	t.Parallel()

	errs := []struct {
		err  error
		want string
	}{
		{err: ErrInvalidCredentials, want: "invalid credentials"},
		{err: ErrUnauthorized, want: "unauthorized"},
		{err: ErrCSRFRejected, want: "csrf rejected"},
		{err: ErrRateLimited, want: "rate limited"},
		{err: ErrChallengeInvalid, want: "challenge invalid"},
		{err: ErrChallengeExpired, want: "challenge expired"},
		{err: ErrChallengeConsumed, want: "challenge consumed"},
		{err: ErrProviderUnavailable, want: "provider unavailable"},
		{err: ErrIdentityConflict, want: "identity conflict"},
		{err: ErrInvalidRedirect, want: "invalid redirect"},
		{err: ErrInvalidBrandConfig, want: "invalid brand config"},
	}
	for index, current := range errs {
		if current.err == nil || current.err.Error() != current.want {
			t.Fatalf("stable error %d is nil or empty", index)
		}
		if !errors.Is(current.err, current.err) {
			t.Fatalf("stable error %q cannot be matched with errors.Is", current.err)
		}
		for otherIndex, other := range errs {
			if index != otherIndex && errors.Is(current.err, other.err) {
				t.Fatalf("stable errors %q and %q unexpectedly alias", current.err, other.err)
			}
		}
	}
}

func TestPersistenceModelsDoNotSerializeInternalSecretHashes(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 7, 18, 8, 0, 0, 0, time.UTC)
	rotatedAt := now.Add(30 * time.Minute)
	sessionJSON, err := json.Marshal(Session{
		ID:        "session_1",
		UserID:    "user_1",
		TokenHash: "raw-internal-token-hash",
		CSRFHash:  "raw-internal-csrf-hash",
		RotatedAt: &rotatedAt,
		ExpiresAt: now.Add(time.Hour),
		CreatedAt: now,
	})
	if err != nil {
		t.Fatalf("marshal Session: %v", err)
	}
	challengeJSON, err := json.Marshal(Challenge{
		ID:               "challenge_1",
		Purpose:          ChallengePurposeOAuthLogin,
		Provider:         ProviderGoogle,
		SecretHash:       "raw-code-hash",
		StateHash:        "raw-state-hash",
		PKCEVerifierHash: "raw-verifier-hash",
		ExpiresAt:        now.Add(5 * time.Minute),
		CreatedAt:        now,
	})
	if err != nil {
		t.Fatalf("marshal Challenge: %v", err)
	}
	for _, encoded := range [][]byte{sessionJSON, challengeJSON} {
		text := string(encoded)
		for _, forbidden := range []string{"raw-internal", "raw-code", "raw-state", "raw-verifier", "tokenHash", "csrfHash", "rotatedAt", "secretHash", "stateHash", "pkceVerifierHash"} {
			if strings.Contains(text, forbidden) {
				t.Fatalf("serialized persistence model leaked %q: %s", forbidden, text)
			}
		}
	}
}

func TestPublicSessionContainsOnlyResponseBoundaryCSRFCredential(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 7, 18, 8, 0, 0, 0, time.UTC)
	encoded, err := json.Marshal(PublicSession{
		User:        User{ID: "user_1", DisplayName: "Creator", Status: UserStatusActive},
		Role:        RoleSnapshot{ID: "basic-creator", Name: "Basic Creator"},
		Permissions: []PermissionSnapshot{{Code: "builder.read"}},
		ExpiresAt:   now.Add(time.Hour),
		CSRFToken:   "short-lived-csrf-token",
	})
	if err != nil {
		t.Fatalf("marshal PublicSession: %v", err)
	}
	text := string(encoded)
	if !strings.Contains(text, "short-lived-csrf-token") {
		t.Fatalf("public session omitted response-boundary CSRF token: %s", text)
	}
	for _, forbidden := range []string{"sessionToken", "tokenHash", "csrfHash", "password", "verifier", "codeHash"} {
		if strings.Contains(strings.ToLower(text), strings.ToLower(forbidden)) {
			t.Fatalf("public session exposed forbidden field %q: %s", forbidden, text)
		}
	}
}

func TestInternalIdentityModelsDoNotSerializePII(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 7, 18, 8, 0, 0, 0, time.UTC)
	values := []any{
		Identity{
			ID:              "identity-secret-id",
			UserID:          "user-secret-id",
			Provider:        IdentityProviderGoogle,
			ProviderSubject: "provider-secret-subject",
			NormalizedEmail: "private@example.test",
			EmailVerifiedAt: &now,
			NormalizedPhone: "+8613800000000",
			PhoneVerifiedAt: &now,
			Profile:         ProviderProfileSummary{DisplayName: "YK", AvatarURL: "https://example.com/avatar.png"},
			CreatedAt:       now,
			UpdatedAt:       now,
		},
		OAuthIdentityResult{
			Provider:        ProviderGoogle,
			Subject:         "oauth-secret-subject",
			NormalizedEmail: "oauth-private@example.test",
			EmailVerified:   true,
			DisplayName:     "Private Person",
			AvatarURL:       "https://private.example/avatar.png",
		},
	}
	for _, value := range values {
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatalf("marshal %T: %v", value, err)
		}
		if string(encoded) != "{}" {
			t.Fatalf("internal %T exposed fields to JSON: %s", value, encoded)
		}
	}
}

func joinProviderValues(values []ProviderID) string {
	parts := make([]string, len(values))
	for index, value := range values {
		parts[index] = string(value)
	}
	return strings.Join(parts, ",")
}

func joinPurposeValues(values []ChallengePurpose) string {
	parts := make([]string, len(values))
	for index, value := range values {
		parts[index] = string(value)
	}
	return strings.Join(parts, ",")
}

func joinContactValues(values []ContactKind) string {
	parts := make([]string, len(values))
	for index, value := range values {
		parts[index] = string(value)
	}
	return strings.Join(parts, ",")
}

func joinIdentityProviderValues(values []IdentityProvider) string {
	parts := make([]string, len(values))
	for index, value := range values {
		parts[index] = string(value)
	}
	return strings.Join(parts, ",")
}
