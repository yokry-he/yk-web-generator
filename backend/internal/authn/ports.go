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
	// WithinChallengeTransaction acquires the repository's database-backed OTP
	// rate gate before the snapshot and insert, making the decision cross-process.
	WithinChallengeTransaction(context.Context, func(RepositoryStore) error) error
}

// RepositoryReader exposes lookup operations that do not require row locks.
// Contacts passed here must already be normalized by the authentication use
// case; adapters must compare them using the database's canonical semantics.
type RepositoryReader interface {
	FindUserByID(context.Context, string) (User, error)
	FindUserByNormalizedContact(context.Context, NormalizedContact) (User, error)
	FindPasswordCredentialByNormalizedContact(context.Context, NormalizedContact) (PasswordCredential, error)
	FindIdentity(context.Context, IdentityProvider, string) (Identity, error)
	FindSessionByTokenHash(context.Context, string) (Session, error)
	RoleForUser(context.Context, string) (RoleSnapshot, []PermissionSnapshot, error)
	// PublishedBrand returns one independently owned aggregate. When Assets is
	// non-empty, AssetCatalog must contain the exact validated descriptors so the
	// fixed-arity resolver can fail closed without a parallel catalog tuple.
	PublishedBrand(context.Context) (*BrandConfig, error)
}

// RepositoryStore contains mutations and lock-requiring reads used by password,
// session, OTP, OAuth-linking, and brand-publishing transactions. Adapter
// implementations decide how values map to storage without exposing SQL types
// to the domain package.
type RepositoryStore interface {
	RepositoryReader
	// FindUserForUpdate revalidates a user under the transaction lock before a
	// credential from a different authentication system can become a Cookie
	// session. Adapters must use SELECT ... FOR UPDATE or an equivalent lock.
	FindUserForUpdate(context.Context, string) (User, error)
	CreateUser(context.Context, User) error
	MarkVerifiedContact(context.Context, string, NormalizedContact, time.Time) error
	CreateIdentity(context.Context, Identity) error
	// PasswordCredentialIsCurrentForUpdate is the mandatory gate for both ordinary
	// and rehashing password logins. The adapter must lock the credential row
	// with SELECT ... FOR UPDATE (or an equivalent lock) in the current
	// RepositoryStore transaction and compare expectedHash without writing it.
	// The caller may CreateSession only when current and active are both true. When verification
	// requires rehashing, it must also replace the hash in this same locked
	// transaction. This read must not update password_changed_at or infer the
	// result from database affected-row semantics.
	// active is read from the same locked user row so disabling an account races
	// safely with login and always wins before a session can be created.
	PasswordCredentialIsCurrentForUpdate(ctx context.Context, userID, expectedHash string) (current bool, active bool, err error)
	// CompareAndSwapPasswordHash is the login-time rehash path. The adapter must
	// atomically replace expectedHash and changedAt only after the current-hash
	// gate succeeds in the same transaction and only when NeedsRehash provides a
	// different replacementHash. It must not be used as an ordinary-login gate;
	// swapped=false reports a concurrent reset/change.
	CompareAndSwapPasswordHash(ctx context.Context, userID, expectedHash, replacementHash string, changedAt time.Time) (swapped bool, err error)
	// ReplacePasswordHash is the explicit password-reset path. It unconditionally
	// replaces the current hash inside the reset/revocation transaction.
	ReplacePasswordHash(ctx context.Context, userID, replacementHash string, changedAt time.Time) error
	CreateSession(context.Context, Session) error
	FindSessionForUpdate(ctx context.Context, tokenHash string) (Session, error)
	UpdateSession(context.Context, Session) error
	RevokeUserSessions(context.Context, string, string, time.Time) error
	CreateChallenge(context.Context, Challenge) error
	FindChallengeForUpdate(context.Context, string) (Challenge, error)
	UpdateChallenge(context.Context, Challenge) error
	RecentChallengesForRateLimit(context.Context, time.Time) ([]ChallengeRateRecord, error)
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
