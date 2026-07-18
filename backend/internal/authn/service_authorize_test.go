package authn

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

type authorizeTestRepository struct {
	Repository
	mu    sync.Mutex
	store *authorizeTestStore
}

func (r *authorizeTestRepository) FindSessionByTokenHash(context.Context, string) (Session, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.store.events = append(r.store.events, "snapshot")
	return r.store.session, nil
}

func (r *authorizeTestRepository) WithinTransaction(ctx context.Context, fn func(RepositoryStore) error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return fn(r.store)
}

type authorizeTestStore struct {
	RepositoryStore
	session     Session
	user        User
	role        RoleSnapshot
	perms       []PermissionSnapshot
	updated     []Session
	created     []Session
	lockEntered chan struct{}
	releaseLock chan struct{}
	blockOnce   sync.Once
	events      []string
}

func (s *authorizeTestStore) FindSessionForUpdate(context.Context, string) (Session, error) {
	s.events = append(s.events, "session-lock")
	if s.lockEntered != nil {
		s.blockOnce.Do(func() {
			close(s.lockEntered)
			<-s.releaseLock
		})
	}
	if s.session.RevokedAt != nil {
		return s.session, nil
	}
	return s.session, nil
}

func TestAuthorizeApplicationRequestCannotPassAConcurrentLogout(t *testing.T) {
	now := time.Date(2026, 7, 18, 12, 0, 0, 0, time.UTC)
	store := &authorizeTestStore{
		session: Session{ID: "session-1", UserID: "user-1", TokenHash: DigestSecret("session-secret"), CSRFHash: DigestSecret("csrf-secret"), CreatedAt: now.Add(-time.Minute), LastActivityAt: now.Add(-time.Minute), ExpiresAt: now.Add(29 * time.Minute), AbsoluteExpiresAt: now.Add(time.Hour)},
		user:    User{ID: "user-1", Status: UserStatusActive}, role: RoleSnapshot{ID: "role", Name: "creator"},
		lockEntered: make(chan struct{}), releaseLock: make(chan struct{}),
	}
	repo := &authorizeTestRepository{store: store}
	service := serviceForTest(t, &serviceTestRepository{store: &serviceTestStore{}}, serviceTestHasher{}, now, "unused", "unused")
	service.repository = repo

	logoutResult := make(chan error, 1)
	go func() { logoutResult <- service.Logout(context.Background(), "session-secret", "csrf-secret") }()
	<-store.lockEntered
	authorizeResult := make(chan error, 1)
	go func() {
		_, err := service.AuthorizeApplicationRequest(context.Background(), "session-secret", "", false)
		authorizeResult <- err
	}()
	close(store.releaseLock)
	if err := <-logoutResult; err != nil {
		t.Fatalf("logout: %v", err)
	}
	if err := <-authorizeResult; !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("authorization raced past logout: %v", err)
	}
}

func TestAuthorizeApplicationRequestRechecksClockAfterWaitingForLocks(t *testing.T) {
	start := time.Date(2026, 7, 18, 12, 0, 0, 0, time.UTC)
	for _, test := range []struct {
		name    string
		session Session
		advance time.Duration
	}{
		{
			name:    "idle expires while waiting",
			session: Session{ID: "session-idle", UserID: "user-1", TokenHash: DigestSecret("session-secret"), CSRFHash: DigestSecret("csrf"), CreatedAt: start.Add(-time.Minute), LastActivityAt: start.Add(-29 * time.Minute), ExpiresAt: start.Add(time.Minute), AbsoluteExpiresAt: start.Add(time.Hour)},
			advance: 2 * time.Minute,
		},
		{
			name:    "absolute expires while waiting",
			session: Session{ID: "session-absolute", UserID: "user-1", TokenHash: DigestSecret("session-secret"), CSRFHash: DigestSecret("csrf"), CreatedAt: start.Add(-time.Minute), LastActivityAt: start.Add(-time.Minute), ExpiresAt: start.Add(20 * time.Minute), AbsoluteExpiresAt: start.Add(time.Minute)},
			advance: 2 * time.Minute,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			clock := &mutableServiceClock{now: start}
			store := &authorizeTestStore{session: test.session, user: User{ID: "user-1", Status: UserStatusActive}, role: RoleSnapshot{ID: "role", Name: "creator"}, lockEntered: make(chan struct{}), releaseLock: make(chan struct{})}
			repo := &authorizeTestRepository{store: store}
			service, err := NewService(repo, serviceTestHasher{}, clock, &serviceTestIDs{}, &serviceTestSecrets{values: []string{"unused", "unused"}}, SessionPolicy{IdleTTL: 30 * time.Minute, AbsoluteTTL: 24 * time.Hour, RotationAfter: time.Hour, SessionSecretBytes: 32, CSRFSecretBytes: 32})
			if err != nil {
				t.Fatal(err)
			}
			result := make(chan error, 1)
			go func() {
				_, authorizeErr := service.AuthorizeApplicationRequest(context.Background(), "session-secret", "", false)
				result <- authorizeErr
			}()
			<-store.lockEntered
			clock.Advance(test.advance)
			close(store.releaseLock)
			if err := <-result; !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("authorization survived expiry while blocked: %v", err)
			}
			if len(store.updated) != 0 {
				t.Fatalf("expired session was updated: %+v", store.updated)
			}
		})
	}
}

func TestApplicationActorAndAuthorizationEnvelopeDoNotSerialize(t *testing.T) {
	actor := NewApplicationActor("user-secret", "session-secret", RoleSnapshot{ID: "role-secret", Name: "admin"}, []PermissionSnapshot{{Code: "settings.manage"}})
	for _, value := range []any{actor, AuthorizedApplicationRequest{Actor: actor, ExpiresAt: time.Now().Add(time.Hour)}} {
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		if string(encoded) != `{}` {
			t.Fatalf("internal authorization value serialized: %T %s", value, encoded)
		}
	}
}

func (s *authorizeTestStore) FindUserByID(context.Context, string) (User, error) {
	return s.user, nil
}

func (s *authorizeTestStore) RoleForUser(context.Context, string) (RoleSnapshot, []PermissionSnapshot, error) {
	return s.role, append([]PermissionSnapshot(nil), s.perms...), nil
}

func (s *authorizeTestStore) UpdateSession(_ context.Context, session Session) error {
	s.session = session
	s.updated = append(s.updated, session)
	return nil
}

func (s *authorizeTestStore) FindUserForUpdate(context.Context, string) (User, error) {
	s.events = append(s.events, "user-lock")
	return s.user, nil
}

func (s *authorizeTestStore) CreateSession(_ context.Context, session Session) error {
	s.created = append(s.created, session)
	return nil
}

func TestAuthorizeApplicationRequestLocksSessionPreservesCSRFAndSlidesIdleExpiry(t *testing.T) {
	now := time.Date(2026, 7, 18, 12, 0, 0, 0, time.UTC)
	csrf := "csrf-secret"
	store := &authorizeTestStore{
		session: Session{ID: "session-1", UserID: "user-1", TokenHash: DigestSecret("session-secret"), CSRFHash: DigestSecret(csrf), CreatedAt: now.Add(-10 * time.Minute), LastActivityAt: now.Add(-5 * time.Minute), ExpiresAt: now.Add(25 * time.Minute), AbsoluteExpiresAt: now.Add(4 * time.Hour)},
		user:    User{ID: "user-1", DisplayName: "YK", Status: UserStatusActive},
		role:    RoleSnapshot{ID: "role-1", Name: "basic-creator"},
		perms:   []PermissionSnapshot{{Code: "builder.read"}, {Code: "builder.edit"}},
	}
	repo := &authorizeTestRepository{store: store}
	service := serviceForTest(t, &serviceTestRepository{store: &serviceTestStore{}}, serviceTestHasher{}, now, "unused", "unused")
	service.repository = repo

	result, err := service.AuthorizeApplicationRequest(t.Context(), "session-secret", csrf, true)
	if err != nil {
		t.Fatal(err)
	}
	if result.Actor.UserID != "user-1" || result.Actor.SessionID != "session-1" || result.Actor.Role.ID != "role-1" || !result.Actor.HasPermission("builder.edit") {
		t.Fatalf("unexpected actor: %+v", result.Actor)
	}
	if len(store.updated) != 1 {
		t.Fatalf("updated sessions=%d", len(store.updated))
	}
	if got := strings.Join(store.events[:3], ","); got != "snapshot,user-lock,session-lock" {
		t.Fatalf("unsafe authorization lock order: %s", got)
	}
	updated := store.updated[0]
	if updated.CSRFHash != DigestSecret(csrf) || updated.TokenHash != DigestSecret("session-secret") {
		t.Fatalf("ordinary authorization changed session credentials: %+v", updated)
	}
	if !updated.LastActivityAt.Equal(now) || !updated.ExpiresAt.Equal(now.Add(30*time.Minute)) {
		t.Fatalf("idle window was not slid: last=%v expires=%v", updated.LastActivityAt, updated.ExpiresAt)
	}
}

func TestExchangeLegacySessionLocksDatabaseUserAndUsesCurrentRole(t *testing.T) {
	now := time.Date(2026, 7, 18, 12, 0, 0, 0, time.UTC)
	store := &authorizeTestStore{
		user:  User{ID: "legacy-user", DisplayName: "Current", Status: UserStatusActive},
		role:  RoleSnapshot{ID: "role-current", Name: "basic-creator"},
		perms: []PermissionSnapshot{{Code: "projects.create"}},
	}
	service := serviceForTest(t, &serviceTestRepository{store: &serviceTestStore{}}, serviceTestHasher{}, now, "new-cookie-secret", "new-csrf-secret")
	service.repository = &authorizeTestRepository{store: store}

	issued, err := service.ExchangeLegacySession(t.Context(), "legacy-user")
	if err != nil {
		t.Fatal(err)
	}
	if issued.SessionToken != "new-cookie-secret" || issued.Session.User.ID != "legacy-user" || issued.Session.Role.ID != "role-current" || len(issued.Session.Permissions) != 1 || issued.Session.Permissions[0].Code != "projects.create" {
		t.Fatalf("unexpected issued session: %+v", issued)
	}
	if len(store.created) != 1 || store.created[0].TokenHash != DigestSecret("new-cookie-secret") || store.created[0].CSRFHash != DigestSecret("new-csrf-secret") {
		t.Fatalf("unexpected persisted session: %+v", store.created)
	}
}

func TestExchangeLegacySessionRejectsMissingAndDisabledDatabaseUsers(t *testing.T) {
	now := time.Date(2026, 7, 18, 12, 0, 0, 0, time.UTC)
	for _, test := range []struct {
		name   string
		userID string
		status UserStatus
	}{
		{name: "missing id", status: UserStatusActive},
		{name: "disabled", userID: "legacy-user", status: UserStatusDisabled},
	} {
		t.Run(test.name, func(t *testing.T) {
			store := &authorizeTestStore{user: User{ID: test.userID, Status: test.status}, role: RoleSnapshot{ID: "role", Name: "creator"}}
			service := serviceForTest(t, &serviceTestRepository{store: &serviceTestStore{}}, serviceTestHasher{}, now, "new-cookie-secret", "new-csrf-secret")
			service.repository = &authorizeTestRepository{store: store}
			_, err := service.ExchangeLegacySession(t.Context(), test.userID)
			if !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("err=%v", err)
			}
			if len(store.created) != 0 {
				t.Fatalf("created sessions=%+v", store.created)
			}
		})
	}
}

func TestRevokeIssuedSessionUsesItsOwnLockedCredentialWithoutCSRF(t *testing.T) {
	now := time.Date(2026, 7, 18, 12, 0, 0, 0, time.UTC)
	store := &authorizeTestStore{session: Session{ID: "issued-session", UserID: "user-1", TokenHash: DigestSecret("issued-token"), CSRFHash: DigestSecret("unavailable-to-cleanup"), CreatedAt: now, LastActivityAt: now, ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(24 * time.Hour)}}
	service := serviceForTest(t, &serviceTestRepository{store: &serviceTestStore{}}, serviceTestHasher{}, now, "unused", "unused")
	service.repository = &authorizeTestRepository{store: store}
	if err := service.RevokeIssuedSession(t.Context(), "issued-token", "legacy_exchange_compensation"); err != nil {
		t.Fatal(err)
	}
	if len(store.updated) != 1 || store.updated[0].RevokedAt == nil || store.updated[0].RevocationReason != "legacy_exchange_compensation" || store.updated[0].CSRFHash != DigestSecret("unavailable-to-cleanup") {
		t.Fatalf("issued session was not safely revoked: %+v", store.updated)
	}
	if err := service.RevokeIssuedSession(t.Context(), "wrong-token", "legacy_exchange_compensation"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("wrong token err=%v", err)
	}
}

func TestAuthorizeApplicationRequestRejectsCSRFDisabledAndRevokedSessions(t *testing.T) {
	now := time.Date(2026, 7, 18, 12, 0, 0, 0, time.UTC)
	base := Session{ID: "session-1", UserID: "user-1", TokenHash: DigestSecret("session-secret"), CSRFHash: DigestSecret("csrf-secret"), CreatedAt: now.Add(-time.Minute), LastActivityAt: now.Add(-time.Minute), ExpiresAt: now.Add(29 * time.Minute), AbsoluteExpiresAt: now.Add(time.Hour)}
	for _, test := range []struct {
		name        string
		csrf        string
		requireCSRF bool
		status      UserStatus
		revoke      bool
		want        error
	}{
		{name: "wrong csrf", csrf: "wrong", requireCSRF: true, status: UserStatusActive, want: ErrCSRFRejected},
		{name: "missing csrf", requireCSRF: true, status: UserStatusActive, want: ErrCSRFRejected},
		{name: "disabled user", status: UserStatusDisabled, want: ErrUnauthorized},
		{name: "revoked", status: UserStatusActive, revoke: true, want: ErrUnauthorized},
	} {
		t.Run(test.name, func(t *testing.T) {
			session := base
			if test.revoke {
				session.RevokedAt = &now
			}
			store := &authorizeTestStore{session: session, user: User{ID: "user-1", Status: test.status}, role: RoleSnapshot{ID: "role-1", Name: "creator"}}
			service := serviceForTest(t, &serviceTestRepository{store: &serviceTestStore{}}, serviceTestHasher{}, now, "unused", "unused")
			service.repository = &authorizeTestRepository{store: store}
			_, err := service.AuthorizeApplicationRequest(t.Context(), "session-secret", test.csrf, test.requireCSRF)
			if !errors.Is(err, test.want) {
				t.Fatalf("err=%v want=%v", err, test.want)
			}
			if len(store.updated) != 0 {
				t.Fatalf("rejected authorization updated session: %+v", store.updated)
			}
		})
	}
}
