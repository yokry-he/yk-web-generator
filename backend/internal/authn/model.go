// Package authn defines authentication domain values, dependency-free policies,
// and adapter ports. HTTP handlers and storage adapters must keep raw credentials
// at their respective boundaries and expose only PublicSession to browsers.
package authn

import (
	"errors"
	"time"
)

var (
	ErrInvalidCredentials  = errors.New("invalid credentials")
	ErrUnauthorized        = errors.New("unauthorized")
	ErrCSRFRejected        = errors.New("csrf rejected")
	ErrRateLimited         = errors.New("rate limited")
	ErrChallengeInvalid    = errors.New("challenge invalid")
	ErrChallengeExpired    = errors.New("challenge expired")
	ErrChallengeConsumed   = errors.New("challenge consumed")
	ErrProviderUnavailable = errors.New("provider unavailable")
	ErrIdentityConflict    = errors.New("identity conflict")
	ErrInvalidRedirect     = errors.New("invalid redirect")
	ErrInvalidBrandConfig  = errors.New("invalid brand config")
)

// ProviderID is a stable authentication-provider identifier shared by
// challenges, identities, adapters, and audit events.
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
	ID          string     `json:"id"`
	DisplayName string     `json:"displayName"`
	Status      UserStatus `json:"status"`
	CreatedAt   time.Time  `json:"createdAt,omitempty"`
	UpdatedAt   time.Time  `json:"updatedAt,omitempty"`
}

// Identity binds an immutable provider subject to one local user. Verified
// normalized contacts are explicit so future linking logic never relies on a
// mutable provider username or an unverified profile claim.
type Identity struct {
	ID                string
	UserID            string
	Provider          ProviderID
	ProviderSubject   string
	NormalizedEmail   string
	EmailVerifiedAt   *time.Time
	NormalizedPhone   string
	PhoneVerifiedAt   *time.Time
	ProviderProfileID string
	CreatedAt         time.Time
	UpdatedAt         time.Time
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
	ID               string           `json:"id"`
	Purpose          ChallengePurpose `json:"purpose"`
	Provider         ProviderID       `json:"provider"`
	TargetDigest     string           `json:"-"`
	SecretHash       string           `json:"-"`
	StateHash        string           `json:"-"`
	PKCEVerifierHash string           `json:"-"`
	RedirectTarget   string           `json:"-"`
	MaxAttempts      uint32           `json:"maxAttempts"`
	Attempts         uint32           `json:"attempts"`
	ExpiresAt        time.Time        `json:"expiresAt"`
	ConsumedAt       *time.Time       `json:"consumedAt,omitempty"`
	CreatedAt        time.Time        `json:"createdAt"`
}

// OAuthIdentityResult is the verified, secret-free identity returned by an
// OAuth adapter after authorization-code exchange and provider validation.
type OAuthIdentityResult struct {
	Provider        ProviderID
	Subject         string
	NormalizedEmail string
	EmailVerified   bool
	DisplayName     string
	AvatarURL       string
}
