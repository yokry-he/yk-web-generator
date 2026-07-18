package authn

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"sync"
	"time"
)

type SessionPolicy struct {
	IdleTTL            time.Duration
	AbsoluteTTL        time.Duration
	RotationAfter      time.Duration
	SessionSecretBytes int
	CSRFSecretBytes    int
}

func DefaultSessionPolicy() SessionPolicy {
	return SessionPolicy{IdleTTL: 30 * time.Minute, AbsoluteTTL: 24 * time.Hour, RotationAfter: time.Hour, SessionSecretBytes: 32, CSRFSecretBytes: 32}
}

type IssuedSession struct {
	Session      PublicSession `json:"session"`
	SessionToken string        `json:"-"`
	Rotated      bool          `json:"-"`
}

type Service struct {
	repository   Repository
	hasher       PasswordHasher
	clock        Clock
	ids          IDGenerator
	secrets      SecretGenerator
	policy       SessionPolicy
	dummyHash    string
	loginLimiter *attemptLimiter
	otp          *otpRuntime
}

func NewService(repository Repository, hasher PasswordHasher, clock Clock, ids IDGenerator, secrets SecretGenerator, policy SessionPolicy) (*Service, error) {
	if repository == nil || hasher == nil || clock == nil || ids == nil || secrets == nil || policy.IdleTTL <= 0 || policy.AbsoluteTTL < policy.IdleTTL ||
		policy.RotationAfter <= 0 || policy.SessionSecretBytes < 16 || policy.CSRFSecretBytes < 16 {
		return nil, errors.New("authentication service is not configured")
	}
	dummyPassword := []byte("yk-auth-dummy-password-v1")
	dummyHash, err := hasher.Hash(context.Background(), dummyPassword)
	clear(dummyPassword)
	if err != nil {
		return nil, fmt.Errorf("initialize password verification: %w", err)
	}
	return &Service{repository: repository, hasher: hasher, clock: clock, ids: ids, secrets: secrets, policy: policy, dummyHash: dummyHash, loginLimiter: newAttemptLimiter(10, 5*time.Minute, clock)}, nil
}

func DigestSecret(secret string) string {
	digest := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(digest[:])
}

func (s *Service) PasswordLogin(ctx context.Context, contact NormalizedContact, password []byte) (IssuedSession, error) {
	defer clear(password)
	if !contact.Kind.Valid() || contact.Value == "" || len(password) == 0 {
		return IssuedSession{}, ErrInvalidCredentials
	}
	if !s.loginLimiter.Allow(DigestSecret(string(contact.Kind) + "\x00" + contact.Value)) {
		return IssuedSession{}, ErrRateLimited
	}
	credential, err := s.repository.FindPasswordCredentialByNormalizedContact(ctx, contact)
	if err != nil {
		if errors.Is(err, ErrNotFound) || errors.Is(err, ErrInvalidCredentials) {
			if _, verifyErr := s.verifyPassword(ctx, password, s.dummyHash); verifyErr != nil {
				return IssuedSession{}, verifyErr
			}
			return IssuedSession{}, ErrInvalidCredentials
		}
		return IssuedSession{}, fmt.Errorf("look up password credential: %w", err)
	}
	if credential.User.Status != UserStatusActive || credential.PasswordHash == "" {
		if _, verifyErr := s.verifyPassword(ctx, password, s.dummyHash); verifyErr != nil {
			return IssuedSession{}, verifyErr
		}
		return IssuedSession{}, ErrInvalidCredentials
	}
	verification, err := s.verifyPassword(ctx, password, credential.PasswordHash)
	if err != nil {
		return IssuedSession{}, err
	}
	if !verification.Match {
		return IssuedSession{}, ErrInvalidCredentials
	}

	var replacement string
	if verification.NeedsRehash {
		replacement, err = s.hasher.Hash(ctx, password)
		if err != nil {
			return IssuedSession{}, fmt.Errorf("rehash verified password: %w", err)
		}
	}
	issued, persisted, err := s.newSession(ctx, credential.User.ID, "", s.clock.Now(), time.Time{})
	if err != nil {
		return IssuedSession{}, err
	}
	var role RoleSnapshot
	var permissions []PermissionSnapshot
	err = s.repository.WithinTransaction(ctx, func(store RepositoryStore) error {
		current, active, err := store.PasswordCredentialIsCurrentForUpdate(ctx, credential.User.ID, credential.PasswordHash)
		if err != nil {
			return err
		}
		if !current || !active {
			return ErrInvalidCredentials
		}
		if verification.NeedsRehash {
			swapped, err := store.CompareAndSwapPasswordHash(ctx, credential.User.ID, credential.PasswordHash, replacement, s.clock.Now())
			if err != nil {
				return err
			}
			if !swapped {
				return ErrInvalidCredentials
			}
		}
		role, permissions, err = store.RoleForUser(ctx, credential.User.ID)
		if err != nil {
			return err
		}
		return store.CreateSession(ctx, persisted)
	})
	if err != nil {
		if errors.Is(err, ErrInvalidCredentials) {
			return IssuedSession{}, ErrInvalidCredentials
		}
		return IssuedSession{}, fmt.Errorf("create authenticated session: %w", err)
	}
	issued.Session.User = credential.User
	issued.Session.Role, issued.Session.Permissions = role, permissions
	return issued, nil
}

func (s *Service) verifyPassword(ctx context.Context, password []byte, encoded string) (PasswordVerification, error) {
	verification, err := s.hasher.Verify(ctx, password, encoded)
	if err == nil {
		return verification, nil
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, ErrRateLimited) {
		return PasswordVerification{}, err
	}
	return PasswordVerification{}, errors.Join(ErrPersistence, fmt.Errorf("verify stored password credential: %w", err))
}

func (s *Service) Authenticate(ctx context.Context, sessionToken string) (IssuedSession, error) {
	if sessionToken == "" {
		return IssuedSession{}, ErrUnauthorized
	}
	tokenHash := DigestSecret(sessionToken)
	snapshot, err := s.repository.FindSessionByTokenHash(ctx, tokenHash)
	now := s.clock.Now()
	if err != nil {
		if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
			return IssuedSession{}, ErrUnauthorized
		}
		return IssuedSession{}, fmt.Errorf("look up authenticated session: %w", err)
	}
	if !s.sessionActive(snapshot, now) {
		return IssuedSession{}, ErrUnauthorized
	}
	rotate := now.Sub(snapshot.CreatedAt) >= s.policy.RotationAfter
	var sessionSecret string
	if rotate {
		sessionSecret, err = s.secrets.NewSecret(ctx, s.policy.SessionSecretBytes)
		if err != nil {
			return IssuedSession{}, fmt.Errorf("generate rotated session secret: %w", err)
		}
	}
	csrfSecret, err := s.secrets.NewSecret(ctx, s.policy.CSRFSecretBytes)
	if err != nil {
		return IssuedSession{}, fmt.Errorf("generate csrf secret: %w", err)
	}
	var issued IssuedSession
	err = s.repository.WithinTransaction(ctx, func(store RepositoryStore) error {
		locked, err := store.FindSessionForUpdate(ctx, tokenHash)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		if !s.sessionActive(locked, now) {
			return ErrUnauthorized
		}
		if subtle.ConstantTimeCompare([]byte(snapshot.CSRFHash), []byte(locked.CSRFHash)) != 1 {
			return ErrUnauthorized
		}
		user, err := store.FindUserByID(ctx, locked.UserID)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		if user.Status != UserStatusActive {
			return ErrUnauthorized
		}
		role, permissions, err := store.RoleForUser(ctx, locked.UserID)
		if err != nil {
			return err
		}
		if rotate {
			rotatedAt := now
			locked.RotatedAt = &rotatedAt
			locked.RevokedAt = &rotatedAt
			locked.RevocationReason = "rotated"
			if err := store.UpdateSession(ctx, locked); err != nil {
				return err
			}
			newIssued, persisted, err := s.newSessionWithSecrets(ctx, locked.UserID, locked.ID, now, locked.AbsoluteExpiresAt, sessionSecret, csrfSecret)
			if err != nil {
				return err
			}
			if err := store.CreateSession(ctx, persisted); err != nil {
				return err
			}
			issued = newIssued
			issued.Rotated = true
		} else {
			locked.LastActivityAt = now
			locked.ExpiresAt = minTime(now.Add(s.policy.IdleTTL), locked.AbsoluteExpiresAt)
			locked.CSRFHash = DigestSecret(csrfSecret)
			if err := store.UpdateSession(ctx, locked); err != nil {
				return err
			}
			issued = IssuedSession{Session: PublicSession{ExpiresAt: locked.ExpiresAt, CSRFToken: csrfSecret}}
		}
		issued.Session.User, issued.Session.Role, issued.Session.Permissions = user, role, permissions
		return nil
	})
	if err != nil {
		if errors.Is(err, ErrUnauthorized) {
			return IssuedSession{}, ErrUnauthorized
		}
		return IssuedSession{}, fmt.Errorf("restore authenticated session: %w", err)
	}
	return issued, nil
}

// AuthorizeApplicationRequest validates one ordinary application request under
// the session row lock. Unlike Authenticate (the explicit session-restore
// endpoint), it never rotates session or CSRF credentials.
func (s *Service) AuthorizeApplicationRequest(ctx context.Context, sessionToken, csrfToken string, mutation bool) (AuthorizedApplicationRequest, error) {
	if sessionToken == "" {
		return AuthorizedApplicationRequest{}, ErrUnauthorized
	}
	tokenHash := DigestSecret(sessionToken)
	snapshot, err := s.repository.FindSessionByTokenHash(ctx, tokenHash)
	if err != nil {
		if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
			return AuthorizedApplicationRequest{}, ErrUnauthorized
		}
		return AuthorizedApplicationRequest{}, fmt.Errorf("look up application session: %w", err)
	}
	if snapshot.UserID == "" {
		return AuthorizedApplicationRequest{}, ErrUnauthorized
	}
	var authorized AuthorizedApplicationRequest
	err = s.repository.WithinTransaction(ctx, func(store RepositoryStore) error {
		// Account status transitions lock user before sessions. Use the same order
		// here to make disable win safely without a user/session lock inversion.
		user, err := store.FindUserForUpdate(ctx, snapshot.UserID)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		if user.ID != snapshot.UserID || user.Status != UserStatusActive {
			return ErrUnauthorized
		}
		locked, err := store.FindSessionForUpdate(ctx, tokenHash)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		lockedNow := s.clock.Now()
		if locked.UserID != user.ID || !s.sessionActive(locked, lockedNow) || subtle.ConstantTimeCompare([]byte(tokenHash), []byte(locked.TokenHash)) != 1 {
			return ErrUnauthorized
		}
		if mutation {
			candidate := DigestSecret(csrfToken)
			if csrfToken == "" || subtle.ConstantTimeCompare([]byte(candidate), []byte(locked.CSRFHash)) != 1 {
				return ErrCSRFRejected
			}
		}
		role, permissions, err := store.RoleForUser(ctx, locked.UserID)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		locked.LastActivityAt = lockedNow
		locked.ExpiresAt = minTime(lockedNow.Add(s.policy.IdleTTL), locked.AbsoluteExpiresAt)
		if err := store.UpdateSession(ctx, locked); err != nil {
			return err
		}
		authorized = AuthorizedApplicationRequest{Actor: NewApplicationActor(user.ID, locked.ID, role, permissions), ExpiresAt: locked.ExpiresAt}
		return nil
	})
	if err != nil {
		switch {
		case errors.Is(err, ErrUnauthorized):
			return AuthorizedApplicationRequest{}, ErrUnauthorized
		case errors.Is(err, ErrCSRFRejected):
			return AuthorizedApplicationRequest{}, ErrCSRFRejected
		default:
			return AuthorizedApplicationRequest{}, fmt.Errorf("authorize application request: %w", err)
		}
	}
	return authorized, nil
}

// ExchangeLegacySession turns an already-validated migration principal into a
// persistent Cookie session. The caller supplies only the legacy user ID; the
// current user status, role and permissions are re-read under the database lock
// so legacy role claims can never grant application access.
func (s *Service) ExchangeLegacySession(ctx context.Context, userID string) (IssuedSession, error) {
	if userID == "" {
		return IssuedSession{}, ErrUnauthorized
	}
	now := s.clock.Now()
	issued, persisted, err := s.newSession(ctx, userID, "", now, time.Time{})
	if err != nil {
		return IssuedSession{}, fmt.Errorf("prepare exchanged session: %w", err)
	}
	var user User
	var role RoleSnapshot
	var permissions []PermissionSnapshot
	err = s.repository.WithinTransaction(ctx, func(store RepositoryStore) error {
		var err error
		user, err = store.FindUserForUpdate(ctx, userID)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		if user.ID != userID || user.Status != UserStatusActive {
			return ErrUnauthorized
		}
		role, permissions, err = store.RoleForUser(ctx, userID)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		return store.CreateSession(ctx, persisted)
	})
	if err != nil {
		if errors.Is(err, ErrUnauthorized) {
			return IssuedSession{}, ErrUnauthorized
		}
		return IssuedSession{}, fmt.Errorf("exchange legacy session: %w", err)
	}
	issued.Session.User, issued.Session.Role, issued.Session.Permissions = user, role, permissions
	return issued, nil
}

// RevokeIssuedSession is the compensation boundary for a session that was
// committed but could not complete an external credential exchange. It uses
// only the newly issued session credential, never a browser CSRF value.
func (s *Service) RevokeIssuedSession(ctx context.Context, sessionToken, reason string) error {
	if sessionToken == "" || reason == "" || len(reason) > 64 {
		return ErrUnauthorized
	}
	tokenHash := DigestSecret(sessionToken)
	err := s.repository.WithinTransaction(ctx, func(store RepositoryStore) error {
		session, err := store.FindSessionForUpdate(ctx, tokenHash)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		if session.ID == "" || subtle.ConstantTimeCompare([]byte(tokenHash), []byte(session.TokenHash)) != 1 {
			return ErrUnauthorized
		}
		if session.RevokedAt != nil {
			return nil
		}
		now := s.clock.Now()
		session.RevokedAt = &now
		session.RevocationReason = reason
		return store.UpdateSession(ctx, session)
	})
	if err != nil {
		if errors.Is(err, ErrUnauthorized) {
			return ErrUnauthorized
		}
		return fmt.Errorf("revoke issued session: %w", err)
	}
	return nil
}

func (s *Service) Logout(ctx context.Context, sessionToken, csrfToken string) error {
	if sessionToken == "" || csrfToken == "" {
		return ErrCSRFRejected
	}
	tokenHash := DigestSecret(sessionToken)
	return s.repository.WithinTransaction(ctx, func(store RepositoryStore) error {
		session, err := store.FindSessionForUpdate(ctx, tokenHash)
		if err != nil {
			if errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				return ErrUnauthorized
			}
			return err
		}
		if !s.sessionActive(session, s.clock.Now()) {
			return ErrUnauthorized
		}
		candidate := DigestSecret(csrfToken)
		if subtle.ConstantTimeCompare([]byte(candidate), []byte(session.CSRFHash)) != 1 {
			return ErrCSRFRejected
		}
		now := s.clock.Now()
		session.RevokedAt = &now
		session.RevocationReason = "logout"
		return store.UpdateSession(ctx, session)
	})
}

func (s *Service) sessionActive(session Session, now time.Time) bool {
	return session.ID != "" && session.RevokedAt == nil && session.RotatedAt == nil && !session.ExpiresAt.IsZero() && !session.AbsoluteExpiresAt.IsZero() &&
		now.Before(session.ExpiresAt) && now.Before(session.AbsoluteExpiresAt) && !session.LastActivityAt.IsZero() && now.Sub(session.LastActivityAt) <= s.policy.IdleTTL
}

func (s *Service) newSession(ctx context.Context, userID, rotatedFrom string, now, absolute time.Time) (IssuedSession, Session, error) {
	sessionSecret, err := s.secrets.NewSecret(ctx, s.policy.SessionSecretBytes)
	if err != nil {
		return IssuedSession{}, Session{}, err
	}
	csrfSecret, err := s.secrets.NewSecret(ctx, s.policy.CSRFSecretBytes)
	if err != nil {
		return IssuedSession{}, Session{}, err
	}
	return s.newSessionWithSecrets(ctx, userID, rotatedFrom, now, absolute, sessionSecret, csrfSecret)
}

func (s *Service) newSessionWithSecrets(ctx context.Context, userID, rotatedFrom string, now, absolute time.Time, sessionSecret, csrfSecret string) (IssuedSession, Session, error) {
	id, err := s.ids.NewID(ctx, "session_")
	if err != nil {
		return IssuedSession{}, Session{}, err
	}
	if absolute.IsZero() {
		absolute = now.Add(s.policy.AbsoluteTTL)
	}
	expires := minTime(now.Add(s.policy.IdleTTL), absolute)
	persisted := Session{ID: id, UserID: userID, TokenHash: DigestSecret(sessionSecret), CSRFHash: DigestSecret(csrfSecret), CreatedAt: now,
		LastActivityAt: now, ExpiresAt: expires, AbsoluteExpiresAt: absolute, RotatedFromID: rotatedFrom}
	return IssuedSession{SessionToken: sessionSecret, Session: PublicSession{ExpiresAt: expires, CSRFToken: csrfSecret}}, persisted, nil
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

type attemptWindow struct {
	started time.Time
	count   int
}
type attemptLimiter struct {
	mu       sync.Mutex
	capacity int
	window   time.Duration
	clock    Clock
	entries  map[string]attemptWindow
}

func newAttemptLimiter(capacity int, window time.Duration, clock Clock) *attemptLimiter {
	return &attemptLimiter{capacity: capacity, window: window, clock: clock, entries: make(map[string]attemptWindow)}
}
func (l *attemptLimiter) Allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.clock.Now()
	entry := l.entries[key]
	if entry.started.IsZero() {
		for existing, value := range l.entries {
			if now.Sub(value.started) >= l.window {
				delete(l.entries, existing)
			}
		}
	}
	if entry.started.IsZero() && len(l.entries) >= 8192 {
		return false
	}
	if entry.started.IsZero() || now.Sub(entry.started) >= l.window {
		entry = attemptWindow{started: now}
	}
	if entry.count >= l.capacity {
		return false
	}
	entry.count++
	l.entries[key] = entry
	return true
}
