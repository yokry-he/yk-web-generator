// Package authn defines authentication domain values, dependency-free policies,
// and adapter ports. HTTP handlers and storage adapters must keep raw credentials
// at their respective boundaries and expose only PublicSession to browsers.
package authn

import (
	"errors"
	"time"
)

var (
	ErrInvalidCredentials        = errors.New("invalid credentials")
	ErrUnauthorized              = errors.New("unauthorized")
	ErrCSRFRejected              = errors.New("csrf rejected")
	ErrRateLimited               = errors.New("rate limited")
	ErrChallengeInvalid          = errors.New("challenge invalid")
	ErrChallengeExpired          = errors.New("challenge expired")
	ErrChallengeConsumed         = errors.New("challenge consumed")
	ErrChallengeAttemptsExceeded = errors.New("challenge attempts exceeded")
	ErrProviderUnavailable       = errors.New("provider unavailable")
	ErrIdentityConflict          = errors.New("identity conflict")
	ErrInvalidRedirect           = errors.New("invalid redirect")
	ErrInvalidBrandConfig        = errors.New("invalid brand config")
	ErrNotFound                  = errors.New("not found")
	ErrPersistence               = errors.New("persistence unavailable")
)

// ProviderID identifies an authentication transport or interactive provider.
// SMS is intentionally distinct from the persisted phone identity provider.
type ProviderID string

const (
	ProviderPassword ProviderID = "password"
	ProviderEmail    ProviderID = "email"
	ProviderSMS      ProviderID = "sms"
	ProviderGoogle   ProviderID = "google"
	ProviderGitHub   ProviderID = "github"
)

func (provider ProviderID) Valid() bool {
	switch provider {
	case ProviderPassword, ProviderEmail, ProviderSMS, ProviderGoogle, ProviderGitHub:
		return true
	default:
		return false
	}
}

// IdentityProvider matches the exact provider values persisted by migration
// 005. It is separate from ProviderID so adapters cannot silently persist the
// SMS transport value where the schema requires phone.
type IdentityProvider string

const (
	IdentityProviderPassword IdentityProvider = "password"
	IdentityProviderEmail    IdentityProvider = "email"
	IdentityProviderPhone    IdentityProvider = "phone"
	IdentityProviderGoogle   IdentityProvider = "google"
	IdentityProviderGitHub   IdentityProvider = "github"
)

func (provider IdentityProvider) Valid() bool {
	switch provider {
	case IdentityProviderPassword, IdentityProviderEmail, IdentityProviderPhone, IdentityProviderGoogle, IdentityProviderGitHub:
		return true
	default:
		return false
	}
}

// IdentityProviderForTransport is the only domain mapping from an auth
// transport to its persistence identity context. In particular, SMS maps
// explicitly to phone rather than relying on an adapter-specific translation.
func IdentityProviderForTransport(provider ProviderID) (IdentityProvider, bool) {
	switch provider {
	case ProviderPassword:
		return IdentityProviderPassword, true
	case ProviderEmail:
		return IdentityProviderEmail, true
	case ProviderSMS:
		return IdentityProviderPhone, true
	case ProviderGoogle:
		return IdentityProviderGoogle, true
	case ProviderGitHub:
		return IdentityProviderGitHub, true
	default:
		return "", false
	}
}

// ChallengePurpose prevents credentials created for one authentication flow
// from being consumed by another flow.
type ChallengePurpose string

const (
	ChallengePurposeLogin         ChallengePurpose = "login"
	ChallengePurposePasswordReset ChallengePurpose = "password_reset"
	ChallengePurposeOAuthLogin    ChallengePurpose = "oauth_login"
)

func (purpose ChallengePurpose) Valid() bool {
	switch purpose {
	case ChallengePurposeLogin, ChallengePurposePasswordReset, ChallengePurposeOAuthLogin:
		return true
	default:
		return false
	}
}

// ContactKind keeps normalized email and telephone namespaces explicit. It is
// intentionally distinct from ProviderID: password login may look up either
// contact kind, while SMS is the authentication transport for a phone contact.
type ContactKind string

const (
	ContactEmail ContactKind = "email"
	ContactPhone ContactKind = "phone"
)

func (kind ContactKind) Valid() bool {
	return kind == ContactEmail || kind == ContactPhone
}

type NormalizedContact struct {
	Kind  ContactKind
	Value string
}

// PasswordCredential is the internal lookup result for password verification.
// The encoded persistence hash is available to PasswordHasher but cannot cross
// an accidental JSON boundary; raw passwords never enter this record.
type PasswordCredential struct {
	User         User   `json:"user"`
	PasswordHash string `json:"-"`
}

type UserStatus string

const (
	UserStatusActive   UserStatus = "active"
	UserStatusDisabled UserStatus = "disabled"
)

// User contains the minimum stable platform account fields that may appear in
// an authenticated session response. Normalized contacts used for account
// linking remain on Identity instead of being inferred from display fields.
type User struct {
	ID              string     `json:"id"`
	DisplayName     string     `json:"displayName"`
	Status          UserStatus `json:"status"`
	NormalizedEmail string     `json:"-"`
	NormalizedPhone string     `json:"-"`
	CreatedAt       time.Time  `json:"createdAt,omitempty"`
	UpdatedAt       time.Time  `json:"updatedAt,omitempty"`
}

// Identity binds an immutable provider subject to one local user. Verified
// normalized contacts are explicit so future linking logic never relies on a
// mutable provider username or an unverified profile claim.
type Identity struct {
	ID              string                 `json:"-"`
	UserID          string                 `json:"-"`
	Provider        IdentityProvider       `json:"-"`
	ProviderSubject string                 `json:"-"`
	NormalizedEmail string                 `json:"-"`
	EmailVerifiedAt *time.Time             `json:"-"`
	NormalizedPhone string                 `json:"-"`
	PhoneVerifiedAt *time.Time             `json:"-"`
	Profile         ProviderProfileSummary `json:"-"`
	CreatedAt       time.Time              `json:"-"`
	UpdatedAt       time.Time              `json:"-"`
}

// ProviderProfileSummary is the only provider profile data allowed at rest.
// OAuth tokens, provider payloads, and mutable provider identifiers are never
// represented by this DTO.
type ProviderProfileSummary struct {
	DisplayName string `json:"displayName,omitempty"`
	AvatarURL   string `json:"avatarUrl,omitempty"`
}

type PermissionSnapshot struct {
	Code string `json:"code"`
}

type RoleSnapshot struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Session is the server-side persistence model. Hashes are deliberately
// excluded from JSON so accidentally passing this value to an HTTP encoder does
// not expose internal lookup credentials. Raw session and CSRF secrets never
// enter this model.
type Session struct {
	ID                string     `json:"id"`
	UserID            string     `json:"userId"`
	TokenHash         string     `json:"-"`
	CSRFHash          string     `json:"-"`
	CreatedAt         time.Time  `json:"createdAt"`
	LastActivityAt    time.Time  `json:"lastActivityAt"`
	ExpiresAt         time.Time  `json:"expiresAt"`
	AbsoluteExpiresAt time.Time  `json:"absoluteExpiresAt"`
	RotatedFromID     string     `json:"-"`
	RotatedAt         *time.Time `json:"-"`
	RevokedAt         *time.Time `json:"revokedAt,omitempty"`
	RevocationReason  string     `json:"revocationReason,omitempty"`
	ClientIPHash      string     `json:"-"`
	DeviceIDHash      string     `json:"-"`
	UserAgentSummary  string     `json:"-"`
}

// PublicSession is the only session shape intended for JSON responses. Its
// CSRF token is short-lived and exists only at the HTTP response boundary; the
// HttpOnly session credential is never represented here.
type PublicSession struct {
	User        User                 `json:"user"`
	Role        RoleSnapshot         `json:"role"`
	Permissions []PermissionSnapshot `json:"permissions"`
	ExpiresAt   time.Time            `json:"expiresAt"`
	CSRFToken   string               `json:"csrfToken"`
}

// Challenge stores only digests of an OTP, OAuth state, or PKCE verifier.
// Digest fields and request-context summaries are never HTTP response fields.
type Challenge struct {
	ID                    string           `json:"id"`
	Purpose               ChallengePurpose `json:"purpose"`
	Provider              ProviderID       `json:"provider"`
	TargetDigest          string           `json:"-"`
	SecretHash            string           `json:"-"`
	StateHash             string           `json:"-"`
	PKCEVerifierHash      string           `json:"-"`
	RedirectTarget        string           `json:"-"`
	RequestIPHash         string           `json:"-"`
	DeviceIDHash          string           `json:"-"`
	NetworkHash           string           `json:"-"`
	RequestContextSummary string           `json:"-"`
	MaxAttempts           uint32           `json:"maxAttempts"`
	Attempts              uint32           `json:"attempts"`
	ExpiresAt             time.Time        `json:"expiresAt"`
	ConsumedAt            *time.Time       `json:"consumedAt,omitempty"`
	CreatedAt             time.Time        `json:"createdAt"`
}

// ChallengeRateRecord is a digest-only transactional rate-limit snapshot.
type ChallengeRateRecord struct {
	Provider              ProviderID `json:"-"`
	TargetDigest          string     `json:"-"`
	RequestIPHash         string     `json:"-"`
	RequestContextSummary string     `json:"-"`
	CreatedAt             time.Time  `json:"-"`
}

// OAuthIdentityResult is the internal verified identity returned by an OAuth
// adapter. It contains provider identifiers and PII, so no field is available
// to generic JSON encoding; HTTP boundaries must construct a dedicated DTO.
type OAuthIdentityResult struct {
	Provider        ProviderID `json:"-"`
	Subject         string     `json:"-"`
	NormalizedEmail string     `json:"-"`
	EmailVerified   bool       `json:"-"`
	DisplayName     string     `json:"-"`
	AvatarURL       string     `json:"-"`
}
