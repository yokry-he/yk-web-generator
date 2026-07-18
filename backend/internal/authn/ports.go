package authn

import (
	"context"
	"time"
)

// Repository is the non-transactional read boundary and the owner of atomic
// authentication transactions. A RepositoryStore is valid only for the
// synchronous callback and must not escape it.
type Repository interface {
	RepositoryReader
	WithinTransaction(context.Context, func(RepositoryStore) error) error
}

// RepositoryReader exposes lookup operations that do not require row locks.
// Contacts passed here must already be normalized by the authentication use
// case; adapters must compare them using the database's canonical semantics.
type RepositoryReader interface {
	FindUserByID(context.Context, string) (User, error)
	FindUserByNormalizedContact(context.Context, NormalizedContact) (User, error)
	FindPasswordCredentialByNormalizedContact(context.Context, NormalizedContact) (PasswordCredential, error)
	FindIdentity(context.Context, ProviderID, string) (Identity, error)
	FindSessionByTokenHash(context.Context, string) (Session, error)
	RoleForUser(context.Context, string) (RoleSnapshot, []PermissionSnapshot, error)
	PublishedBrand(context.Context) (*BrandConfig, map[string]BrandAsset, error)
}

// RepositoryStore contains mutations and lock-requiring reads used by password,
// session, OTP, OAuth-linking, and brand-publishing transactions. Adapter
// implementations decide how values map to storage without exposing SQL types
// to the domain package.
type RepositoryStore interface {
	RepositoryReader
	CreateUser(context.Context, User) error
	CreateIdentity(context.Context, Identity) error
	UpdatePasswordHash(context.Context, string, string) error
	CreateSession(context.Context, Session) error
	FindSessionForUpdate(ctx context.Context, tokenHash string) (Session, error)
	UpdateSession(context.Context, Session) error
	RevokeUserSessions(context.Context, string, string, time.Time) error
	CreateChallenge(context.Context, Challenge) error
	FindChallengeForUpdate(context.Context, string) (Challenge, error)
	UpdateChallenge(context.Context, Challenge) error
}

// PasswordVerification separates a credential match from hash-parameter
// migration so a successful login can rehash inside the session transaction.
type PasswordVerification struct {
	Match       bool
	NeedsRehash bool
}

type PasswordHasher interface {
	Hash(context.Context, []byte) (string, error)
	Verify(context.Context, []byte, string) (PasswordVerification, error)
}

type EmailSender interface {
	SendCode(context.Context, ChallengePurpose, string, string) error
}

type SMSSender interface {
	SendCode(context.Context, ChallengePurpose, string, string) error
}

// OAuthProvider keeps raw authorization codes, state, and PKCE verifier values
// as call-scoped parameters. No secret-bearing request struct can be
// accidentally JSON encoded or retained as a domain snapshot.
type OAuthProvider interface {
	ProviderID() ProviderID
	AuthorizationURL(context.Context, string, string, string) (string, error)
	Exchange(context.Context, string, string, string) (OAuthIdentityResult, error)
}

type Clock interface {
	Now() time.Time
}

type IDGenerator interface {
	NewID(context.Context, string) (string, error)
}

type SecretGenerator interface {
	NewSecret(context.Context, int) (string, error)
}
