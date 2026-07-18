package authn

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

type serviceTestClock struct{ now time.Time }

func (c serviceTestClock) Now() time.Time { return c.now }

type mutableServiceClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *mutableServiceClock) Now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.now }
func (c *mutableServiceClock) Advance(d time.Duration) {
	c.mu.Lock()
	c.now = c.now.Add(d)
	c.mu.Unlock()
}

type serviceTestIDs struct{ next int }

func (g *serviceTestIDs) NewID(context.Context, string) (string, error) {
	g.next++
	return "session-id-" + string(rune('0'+g.next)), nil
}

type serviceTestSecrets struct {
	values []string
	mu     sync.Mutex
}

func (g *serviceTestSecrets) NewSecret(context.Context, int) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	value := g.values[0]
	g.values = g.values[1:]
	return value, nil
}

type serviceTestHasher struct {
	verification PasswordVerification
	replacement  string
	verifyErr    error
	verifyCalls  *int
}

func (h serviceTestHasher) Hash(context.Context, []byte) (string, error) {
	if h.replacement == "" {
		return "dummy-hash", nil
	}
	return h.replacement, nil
}
func (h serviceTestHasher) Verify(context.Context, []byte, string) (PasswordVerification, error) {
	if h.verifyCalls != nil {
		*h.verifyCalls++
	}
	return h.verification, h.verifyErr
}

func TestPasswordLoginUsesDummyVerificationAndClassifiesHasherErrors(t *testing.T) {
	now := time.Now().UTC()
	calls := 0
	repo := &serviceTestRepository{credentialErr: ErrNotFound, store: &serviceTestStore{}}
	service := serviceForTest(t, repo, serviceTestHasher{verifyCalls: &calls}, now, "session", "csrf")
	if _, err := service.PasswordLogin(t.Context(), NormalizedContact{Kind: ContactEmail, Value: "missing@example.com"}, []byte("password")); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("err=%v", err)
	}
	if calls != 1 {
		t.Fatalf("dummy verify calls=%d", calls)
	}

	for _, test := range []struct {
		name  string
		cause error
		want  error
	}{
		{name: "cancel", cause: context.Canceled, want: context.Canceled},
		{name: "corrupt", cause: ErrInvalidPasswordHash, want: ErrPersistence},
	} {
		t.Run(test.name, func(t *testing.T) {
			repo := &serviceTestRepository{credential: PasswordCredential{User: User{ID: "u", Status: UserStatusActive}, PasswordHash: "encoded"}, store: &serviceTestStore{}}
			service := serviceForTest(t, repo, serviceTestHasher{verifyErr: test.cause}, now, "session", "csrf")
			if _, err := service.PasswordLogin(t.Context(), NormalizedContact{Kind: ContactEmail, Value: "u@example.com"}, []byte("password")); !errors.Is(err, test.want) {
				t.Fatalf("err=%v want=%v", err, test.want)
			}
		})
	}
}

type serviceTestRepository struct {
	Repository
	credential    PasswordCredential
	credentialErr error
	session       Session
	sessionErr    error
	role          RoleSnapshot
	permissions   []PermissionSnapshot
	store         *serviceTestStore
}

func (r *serviceTestRepository) FindPasswordCredentialByNormalizedContact(context.Context, NormalizedContact) (PasswordCredential, error) {
	return r.credential, r.credentialErr
}
func (r *serviceTestRepository) FindSessionByTokenHash(context.Context, string) (Session, error) {
	return r.session, r.sessionErr
}
func (r *serviceTestRepository) FindUserByID(context.Context, string) (User, error) {
	return r.credential.User, nil
}
func (r *serviceTestRepository) RoleForUser(context.Context, string) (RoleSnapshot, []PermissionSnapshot, error) {
	return r.role, r.permissions, nil
}
func (r *serviceTestRepository) WithinTransaction(ctx context.Context, fn func(RepositoryStore) error) error {
	return fn(r.store)
}

type concurrentRestoreRepository struct {
	*serviceTestRepository
	mu      sync.Mutex
	readMu  sync.Mutex
	reads   int
	allRead chan struct{}
}

func (r *concurrentRestoreRepository) FindSessionByTokenHash(context.Context, string) (Session, error) {
	r.readMu.Lock()
	r.reads++
	if r.reads == 2 {
		close(r.allRead)
	}
	r.readMu.Unlock()
	<-r.allRead
	return r.session, nil
}
func (r *concurrentRestoreRepository) WithinTransaction(ctx context.Context, fn func(RepositoryStore) error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return fn(r.store)
}

type serviceTestStore struct {
	RepositoryStore
	current bool
	active  bool
	gateErr error
	cas     bool
	created []Session
	updated []Session
	locked  Session
}

func (s *serviceTestStore) PasswordCredentialIsCurrentForUpdate(context.Context, string, string) (bool, bool, error) {
	return s.current, s.active, s.gateErr
}
func (s *serviceTestStore) CompareAndSwapPasswordHash(context.Context, string, string, string, time.Time) (bool, error) {
	return s.cas, nil
}
func (s *serviceTestStore) CreateSession(_ context.Context, session Session) error {
	s.created = append(s.created, session)
	return nil
}
func (s *serviceTestStore) FindSessionForUpdate(context.Context, string) (Session, error) {
	return s.locked, nil
}
func (s *serviceTestStore) UpdateSession(_ context.Context, session Session) error {
	s.updated = append(s.updated, session)
	s.locked = session
	return nil
}
func (s *serviceTestStore) FindUserByID(context.Context, string) (User, error) {
	return User{ID: "user-1", DisplayName: "YK", Status: UserStatusActive}, nil
}
func (s *serviceTestStore) RoleForUser(context.Context, string) (RoleSnapshot, []PermissionSnapshot, error) {
	return RoleSnapshot{ID: "role-1", Name: "basic-creator"}, []PermissionSnapshot{{Code: "projects.create"}}, nil
}

func serviceForTest(t *testing.T, repo *serviceTestRepository, hasher PasswordHasher, now time.Time, secrets ...string) *Service {
	t.Helper()
	service, err := NewService(repo, hasher, serviceTestClock{now}, &serviceTestIDs{}, &serviceTestSecrets{values: secrets}, SessionPolicy{IdleTTL: 30 * time.Minute, AbsoluteTTL: 24 * time.Hour, RotationAfter: time.Hour, SessionSecretBytes: 32, CSRFSecretBytes: 32})
	if err != nil {
		t.Fatal(err)
	}
	return service
}

func TestPasswordLoginPersistsOnlyDigestsAfterLockedPasswordGate(t *testing.T) {
	now := time.Date(2026, 7, 18, 10, 0, 0, 0, time.UTC)
	store := &serviceTestStore{current: true, active: true}
	repo := &serviceTestRepository{credential: PasswordCredential{User: User{ID: "user-1", DisplayName: "YK", Status: UserStatusActive}, PasswordHash: "encoded"}, store: store}
	service := serviceForTest(t, repo, serviceTestHasher{verification: PasswordVerification{Match: true}}, now, "raw-session-secret", "raw-csrf-secret")
	issued, err := service.PasswordLogin(t.Context(), NormalizedContact{Kind: ContactEmail, Value: "user@example.com"}, []byte("password"))
	if err != nil {
		t.Fatal(err)
	}
	if issued.SessionToken != "raw-session-secret" || issued.Session.CSRFToken != "raw-csrf-secret" {
		t.Fatalf("unexpected issued secrets: %+v", issued)
	}
	if len(store.created) != 1 {
		t.Fatalf("created=%d", len(store.created))
	}
	persisted := store.created[0]
	if strings.Contains(persisted.TokenHash, "raw-") || strings.Contains(persisted.CSRFHash, "raw-") || len(persisted.TokenHash) != 64 || len(persisted.CSRFHash) != 64 {
		t.Fatalf("raw or invalid digest persisted: %+v", persisted)
	}
	encoded, _ := json.Marshal(persisted)
	if strings.Contains(string(encoded), "Hash") || strings.Contains(string(encoded), "raw-") {
		t.Fatalf("session JSON leaked secret material: %s", encoded)
	}
}

func TestPasswordLoginUsesGenericErrorAndRehashCASGate(t *testing.T) {
	now := time.Now().UTC()
	for _, test := range []struct {
		name         string
		user         User
		verification PasswordVerification
		current, cas bool
	}{
		{name: "wrong password", user: User{ID: "u", Status: UserStatusActive}, verification: PasswordVerification{}, current: true},
		{name: "disabled", user: User{ID: "u", Status: UserStatusDisabled}, verification: PasswordVerification{Match: true}, current: true},
		{name: "concurrent password change", user: User{ID: "u", Status: UserStatusActive}, verification: PasswordVerification{Match: true}, current: false},
		{name: "rehash CAS lost", user: User{ID: "u", Status: UserStatusActive}, verification: PasswordVerification{Match: true, NeedsRehash: true}, current: true, cas: false},
	} {
		t.Run(test.name, func(t *testing.T) {
			store := &serviceTestStore{current: test.current, active: true, cas: test.cas}
			repo := &serviceTestRepository{credential: PasswordCredential{User: test.user, PasswordHash: "old"}, store: store}
			service := serviceForTest(t, repo, serviceTestHasher{verification: test.verification, replacement: "new"}, now, "session", "csrf")
			_, err := service.PasswordLogin(t.Context(), NormalizedContact{Kind: ContactEmail, Value: "a@b.co"}, []byte("password"))
			if !errors.Is(err, ErrInvalidCredentials) {
				t.Fatalf("err=%v", err)
			}
			if len(store.created) != 0 {
				t.Fatal("session created after credential gate failure")
			}
		})
	}
}

func TestPasswordLoginPreservesPersistenceErrorsAndChecksActiveUnderLock(t *testing.T) {
	now := time.Now().UTC()
	persistenceErr := errors.Join(ErrPersistence, errors.New("database unavailable"))
	lookupRepo := &serviceTestRepository{credentialErr: persistenceErr, store: &serviceTestStore{}}
	service := serviceForTest(t, lookupRepo, serviceTestHasher{}, now, "session", "csrf")
	if _, err := service.PasswordLogin(t.Context(), NormalizedContact{Kind: ContactEmail, Value: "a@b.co"}, []byte("password")); !errors.Is(err, ErrPersistence) {
		t.Fatalf("lookup persistence error was collapsed: %v", err)
	}

	store := &serviceTestStore{current: true, active: false}
	repo := &serviceTestRepository{credential: PasswordCredential{User: User{ID: "u", Status: UserStatusActive}, PasswordHash: "old"}, store: store}
	service = serviceForTest(t, repo, serviceTestHasher{verification: PasswordVerification{Match: true}}, now, "session", "csrf")
	if _, err := service.PasswordLogin(t.Context(), NormalizedContact{Kind: ContactEmail, Value: "a@b.co"}, []byte("password")); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("disabled-under-lock err=%v", err)
	}
	if len(store.created) != 0 {
		t.Fatal("session created after user was disabled concurrently")
	}

	store = &serviceTestStore{gateErr: persistenceErr}
	repo = &serviceTestRepository{credential: PasswordCredential{User: User{ID: "u", Status: UserStatusActive}, PasswordHash: "old"}, store: store}
	service = serviceForTest(t, repo, serviceTestHasher{verification: PasswordVerification{Match: true}}, now, "session", "csrf")
	if _, err := service.PasswordLogin(t.Context(), NormalizedContact{Kind: ContactEmail, Value: "a@b.co"}, []byte("password")); !errors.Is(err, ErrPersistence) {
		t.Fatalf("locked persistence error was collapsed: %v", err)
	}
}

func TestAuthenticatePreservesSessionLookupPersistenceError(t *testing.T) {
	persistenceErr := errors.Join(ErrPersistence, errors.New("database unavailable"))
	repo := &serviceTestRepository{sessionErr: persistenceErr, store: &serviceTestStore{}}
	service := serviceForTest(t, repo, serviceTestHasher{}, time.Now().UTC())
	if _, err := service.Authenticate(t.Context(), "session"); !errors.Is(err, ErrPersistence) {
		t.Fatalf("session persistence error was collapsed: %v", err)
	}
}

func TestAuthenticateRejectsConcurrentCSRFRotation(t *testing.T) {
	now := time.Now().UTC()
	snapshot := Session{ID: "s", UserID: "u", TokenHash: DigestSecret("token"), CSRFHash: DigestSecret("first"), CreatedAt: now, LastActivityAt: now, ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(2 * time.Hour)}
	locked := snapshot
	locked.CSRFHash = DigestSecret("second")
	store := &serviceTestStore{locked: locked}
	repo := &serviceTestRepository{session: snapshot, store: store}
	service := serviceForTest(t, repo, serviceTestHasher{}, now, "new-csrf")
	if _, err := service.Authenticate(t.Context(), "token"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("err=%v", err)
	}
	if len(store.updated) != 0 {
		t.Fatal("stale restore overwrote a newer CSRF hash")
	}
}

func TestAuthenticateConcurrentRestoresAllowOnlyOneCSRFUpdate(t *testing.T) {
	now := time.Now().UTC()
	session := Session{ID: "s", UserID: "u", TokenHash: DigestSecret("token"), CSRFHash: DigestSecret("first"), CreatedAt: now, LastActivityAt: now, ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(2 * time.Hour)}
	store := &serviceTestStore{locked: session}
	base := &serviceTestRepository{session: session, store: store}
	repo := &concurrentRestoreRepository{serviceTestRepository: base, allRead: make(chan struct{})}
	service, err := NewService(repo, serviceTestHasher{}, serviceTestClock{now}, &serviceTestIDs{}, &serviceTestSecrets{values: []string{"csrf-one", "csrf-two"}}, SessionPolicy{IdleTTL: 30 * time.Minute, AbsoluteTTL: 24 * time.Hour, RotationAfter: time.Hour, SessionSecretBytes: 32, CSRFSecretBytes: 32})
	if err != nil {
		t.Fatal(err)
	}
	results := make(chan error, 2)
	for range 2 {
		go func() { _, err := service.Authenticate(t.Context(), "token"); results <- err }()
	}
	success, unauthorized := 0, 0
	for range 2 {
		err := <-results
		if err == nil {
			success++
		} else if errors.Is(err, ErrUnauthorized) {
			unauthorized++
		} else {
			t.Fatalf("unexpected err=%v", err)
		}
	}
	if success != 1 || unauthorized != 1 {
		t.Fatalf("success=%d unauthorized=%d", success, unauthorized)
	}
}

func TestPasswordLoginAccountLimiterUsesGenericRateLimit(t *testing.T) {
	now := time.Now().UTC()
	repo := &serviceTestRepository{credentialErr: ErrNotFound, store: &serviceTestStore{}}
	service := serviceForTest(t, repo, serviceTestHasher{}, now, "session", "csrf")
	service.loginLimiter = newAttemptLimiter(1, time.Hour, serviceTestClock{now})
	contact := NormalizedContact{Kind: ContactEmail, Value: "missing@example.com"}
	if _, err := service.PasswordLogin(t.Context(), contact, []byte("password")); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("first err=%v", err)
	}
	if _, err := service.PasswordLogin(t.Context(), contact, []byte("password")); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("second err=%v", err)
	}
}

func TestAttemptLimiterPrunesExpiredEntriesBeforeCapacityCheck(t *testing.T) {
	clock := &mutableServiceClock{now: time.Now().UTC()}
	limiter := newAttemptLimiter(1, time.Minute, clock)
	for i := 0; i < 8192; i++ {
		if !limiter.Allow(fmt.Sprintf("key-%d", i)) {
			t.Fatalf("fill failed at %d", i)
		}
	}
	if limiter.Allow("overflow") {
		t.Fatal("active capacity did not fail closed")
	}
	clock.Advance(2 * time.Minute)
	if !limiter.Allow("after-window") {
		t.Fatal("expired entries were not pruned")
	}
	if len(limiter.entries) > 8192 {
		t.Fatalf("entries=%d", len(limiter.entries))
	}
}

func TestAuthenticateEnforcesIdleAbsoluteAndRotatesTransactionally(t *testing.T) {
	now := time.Date(2026, 7, 18, 12, 0, 0, 0, time.UTC)
	valid := Session{ID: "old", UserID: "user-1", TokenHash: DigestSecret("old-token"), CSRFHash: DigestSecret("old-csrf"), CreatedAt: now.Add(-2 * time.Hour), LastActivityAt: now.Add(-5 * time.Minute), ExpiresAt: now.Add(25 * time.Minute), AbsoluteExpiresAt: now.Add(10 * time.Hour)}
	store := &serviceTestStore{locked: valid}
	repo := &serviceTestRepository{session: valid, credential: PasswordCredential{User: User{ID: "user-1", DisplayName: "YK", Status: UserStatusActive}}, role: RoleSnapshot{ID: "role-1", Name: "basic-creator"}, permissions: []PermissionSnapshot{{Code: "projects.create"}}, store: store}
	service := serviceForTest(t, repo, serviceTestHasher{}, now, "new-token", "new-csrf")
	issued, err := service.Authenticate(t.Context(), "old-token")
	if err != nil {
		t.Fatal(err)
	}
	if !issued.Rotated || issued.SessionToken != "new-token" || len(store.created) != 1 || len(store.updated) != 1 || store.updated[0].RotatedAt == nil || store.updated[0].RevokedAt == nil {
		t.Fatalf("rotation failed: issued=%+v created=%+v updated=%+v", issued, store.created, store.updated)
	}

	for _, expired := range []Session{
		{LastActivityAt: now.Add(-31 * time.Minute), ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(time.Hour)},
		{LastActivityAt: now, ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(-time.Second)},
	} {
		repo.session = expired
		if _, err := service.Authenticate(t.Context(), "old-token"); !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("expired err=%v", err)
		}
	}
}

func TestLogoutRequiresCSRFAndRevokesLockedSession(t *testing.T) {
	now := time.Now().UTC()
	session := Session{ID: "s", UserID: "u", TokenHash: DigestSecret("token"), CSRFHash: DigestSecret("csrf"), CreatedAt: now, LastActivityAt: now, ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(time.Hour)}
	store := &serviceTestStore{locked: session}
	repo := &serviceTestRepository{store: store}
	service := serviceForTest(t, repo, serviceTestHasher{}, now)
	if err := service.Logout(t.Context(), "token", "wrong"); !errors.Is(err, ErrCSRFRejected) {
		t.Fatalf("err=%v", err)
	}
	if err := service.Logout(t.Context(), "token", "csrf"); err != nil {
		t.Fatal(err)
	}
	if len(store.updated) != 1 || store.updated[0].RevokedAt == nil {
		t.Fatalf("updated=%+v", store.updated)
	}
}
