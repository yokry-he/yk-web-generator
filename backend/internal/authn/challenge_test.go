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

type otpTestSender struct {
	mu             sync.Mutex
	messages       []otpTestMessage
	err            error
	waitForContext bool
}

type otpTestMessage struct {
	purpose ChallengePurpose
	target  string
	code    string
}

func (s *otpTestSender) SendCode(ctx context.Context, purpose ChallengePurpose, target, code string) error {
	s.mu.Lock()
	if s.waitForContext {
		s.mu.Unlock()
		<-ctx.Done()
		return ctx.Err()
	}
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	s.messages = append(s.messages, otpTestMessage{purpose: purpose, target: target, code: code})
	return nil
}

func (s *otpTestSender) latest(t *testing.T) otpTestMessage {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.messages) == 0 {
		t.Fatal("no OTP message was delivered")
	}
	return s.messages[len(s.messages)-1]
}

type otpTestState struct {
	challenges map[string]Challenge
	users      map[string]User
	identities map[string]Identity
	sessions   []Session
}

func (s otpTestState) clone() otpTestState {
	result := otpTestState{challenges: map[string]Challenge{}, users: map[string]User{}, identities: map[string]Identity{}, sessions: append([]Session(nil), s.sessions...)}
	for key, value := range s.challenges {
		result.challenges[key] = value
	}
	for key, value := range s.users {
		result.users[key] = value
	}
	for key, value := range s.identities {
		result.identities[key] = value
	}
	return result
}

type otpTestRepository struct {
	Repository
	mu    sync.Mutex
	state otpTestState
}

func newOTPTestRepository() *otpTestRepository {
	return &otpTestRepository{state: otpTestState{challenges: map[string]Challenge{}, users: map[string]User{}, identities: map[string]Identity{}}}
}

func (r *otpTestRepository) WithinTransaction(ctx context.Context, fn func(RepositoryStore) error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	working := r.state.clone()
	store := &otpTestStore{state: &working}
	if err := fn(store); err != nil {
		return err
	}
	r.state = working
	return nil
}

func (r *otpTestRepository) WithinChallengeTransaction(ctx context.Context, fn func(RepositoryStore) error) error {
	return r.WithinTransaction(ctx, fn)
}

type otpTestStore struct {
	RepositoryStore
	state *otpTestState
}

func (s *otpTestStore) CreateChallenge(_ context.Context, challenge Challenge) error {
	if _, exists := s.state.challenges[challenge.ID]; exists {
		return ErrIdentityConflict
	}
	s.state.challenges[challenge.ID] = challenge
	return nil
}

func (s *otpTestStore) RecentChallengesForRateLimit(_ context.Context, since time.Time) ([]ChallengeRateRecord, error) {
	result := make([]ChallengeRateRecord, 0, len(s.state.challenges))
	for _, challenge := range s.state.challenges {
		if !challenge.CreatedAt.Before(since) {
			result = append(result, ChallengeRateRecord{Provider: challenge.Provider, TargetDigest: challenge.TargetDigest, RequestIPHash: challenge.RequestIPHash, RequestContextSummary: challenge.RequestContextSummary, CreatedAt: challenge.CreatedAt})
		}
	}
	return result, nil
}

func (s *otpTestStore) FindChallengeForUpdate(_ context.Context, id string) (Challenge, error) {
	challenge, ok := s.state.challenges[id]
	if !ok {
		return Challenge{}, ErrChallengeInvalid
	}
	return challenge, nil
}

func (s *otpTestStore) UpdateChallenge(_ context.Context, challenge Challenge) error {
	if _, ok := s.state.challenges[challenge.ID]; !ok {
		return ErrChallengeInvalid
	}
	s.state.challenges[challenge.ID] = challenge
	return nil
}

func otpIdentityKey(provider IdentityProvider, subject string) string {
	return string(provider) + "\x00" + subject
}

func (s *otpTestStore) FindIdentity(_ context.Context, provider IdentityProvider, subject string) (Identity, error) {
	identity, ok := s.state.identities[otpIdentityKey(provider, subject)]
	if !ok {
		return Identity{}, ErrNotFound
	}
	return identity, nil
}

func (s *otpTestStore) FindUserByNormalizedContact(_ context.Context, contact NormalizedContact) (User, error) {
	for _, user := range s.state.users {
		if contact.Kind == ContactEmail && user.NormalizedEmail == contact.Value || contact.Kind == ContactPhone && user.NormalizedPhone == contact.Value {
			return user, nil
		}
	}
	return User{}, ErrNotFound
}

func (s *otpTestStore) FindUserForUpdate(_ context.Context, id string) (User, error) {
	user, ok := s.state.users[id]
	if !ok {
		return User{}, ErrNotFound
	}
	return user, nil
}

func (s *otpTestStore) CreateUser(_ context.Context, user User) error {
	for _, existing := range s.state.users {
		if user.NormalizedEmail != "" && existing.NormalizedEmail == user.NormalizedEmail || user.NormalizedPhone != "" && existing.NormalizedPhone == user.NormalizedPhone {
			return ErrIdentityConflict
		}
	}
	s.state.users[user.ID] = user
	return nil
}

func (s *otpTestStore) MarkVerifiedContact(_ context.Context, userID string, contact NormalizedContact, at time.Time) error {
	user, ok := s.state.users[userID]
	if !ok {
		return ErrNotFound
	}
	if contact.Kind == ContactEmail {
		user.NormalizedEmail = contact.Value
	} else {
		user.NormalizedPhone = contact.Value
	}
	user.UpdatedAt = at
	s.state.users[userID] = user
	return nil
}

func (s *otpTestStore) CreateIdentity(_ context.Context, identity Identity) error {
	key := otpIdentityKey(identity.Provider, identity.ProviderSubject)
	if _, exists := s.state.identities[key]; exists {
		return ErrIdentityConflict
	}
	s.state.identities[key] = identity
	return nil
}

func (s *otpTestStore) RoleForUser(context.Context, string) (RoleSnapshot, []PermissionSnapshot, error) {
	return RoleSnapshot{ID: "basic-creator", Name: "基础创作者"}, []PermissionSnapshot{{Code: "templates.read"}, {Code: "projects.generate"}, {Code: "builder.read"}, {Code: "builder.edit"}}, nil
}

func (s *otpTestStore) CreateSession(_ context.Context, session Session) error {
	s.state.sessions = append(s.state.sessions, session)
	return nil
}

type otpTestIDs struct {
	mu   sync.Mutex
	next int
}

func (g *otpTestIDs) NewID(_ context.Context, prefix string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.next++
	return prefix + time.Unix(int64(g.next), 0).UTC().Format("150405"), nil
}

type otpTestSecrets struct {
	mu   sync.Mutex
	next int
}

func (g *otpTestSecrets) NewSecret(_ context.Context, size int) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.next++
	return "test-secret-material-" + time.Unix(int64(g.next+size), 0).UTC().Format("150405"), nil
}

func otpServiceForTest(t *testing.T, repo Repository, clock Clock, email EmailSender, sms SMSSender, policy OTPPolicy) *Service {
	t.Helper()
	service, err := NewService(repo, serviceTestHasher{}, clock, &otpTestIDs{}, &otpTestSecrets{}, DefaultSessionPolicy())
	if err != nil {
		t.Fatal(err)
	}
	if err := service.ConfigureOTP(OTPConfig{Pepper: []byte("0123456789abcdef0123456789abcdef"), EmailSender: email, SMSSender: sms, Policy: policy}); err != nil {
		t.Fatal(err)
	}
	return service
}

func testOTPPolicy() OTPPolicy {
	policy := DefaultOTPPolicy()
	policy.TargetCooldown = time.Minute
	policy.TargetDailyLimit = 2
	policy.IPLimit = 2
	policy.DeviceLimit = 2
	policy.NetworkLimit = 3
	return policy
}

func TestOTPRequestPersistsOnlyDigestsAndReturnsNoCode(t *testing.T) {
	now := time.Date(2026, 7, 19, 1, 0, 0, 0, time.UTC)
	repo := newOTPTestRepository()
	sender := &otpTestSender{}
	service := otpServiceForTest(t, repo, serviceTestClock{now}, sender, nil, testOTPPolicy())
	result, err := service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: " Creator@Example.COM ", Context: OTPRequestContext{IP: "203.0.113.7", Network: "203.0.113.0/24", DeviceID: "browser-device", UserAgent: "Example Browser/1"}})
	if err != nil {
		t.Fatal(err)
	}
	message := sender.latest(t)
	if message.target != "creator@example.com" || message.purpose != ChallengePurposeLogin || len(message.code) != 6 {
		t.Fatalf("unexpected delivery: %+v", message)
	}
	if result.ChallengeID == "" || result.RetryAfter < time.Minute {
		t.Fatalf("unexpected request result: %+v", result)
	}
	repo.mu.Lock()
	challenge := repo.state.challenges[result.ChallengeID]
	repo.mu.Unlock()
	encoded, err := json.Marshal(challenge)
	if err != nil {
		t.Fatal(err)
	}
	for _, forbidden := range []string{"creator@example.com", message.code, "203.0.113.7", "browser-device"} {
		if string(encoded) == "" || containsSecret(string(encoded), forbidden) || challenge.SecretHash == forbidden || challenge.TargetDigest == forbidden || challenge.RequestIPHash == forbidden || challenge.DeviceIDHash == forbidden {
			t.Fatalf("challenge leaked %q: json=%s value=%+v", forbidden, encoded, challenge)
		}
	}
	if len(challenge.SecretHash) != 64 || len(challenge.TargetDigest) != 64 || len(challenge.RequestIPHash) != 64 || len(challenge.DeviceIDHash) != 64 || len(challenge.NetworkHash) != 64 || challenge.ExpiresAt.Sub(challenge.CreatedAt) != 5*time.Minute {
		t.Fatalf("invalid persisted challenge: %+v", challenge)
	}
}

func containsSecret(value, secret string) bool {
	return secret != "" && len(value) >= len(secret) && stringContains(value, secret)
}
func stringContains(value, fragment string) bool {
	for index := 0; index+len(fragment) <= len(value); index++ {
		if value[index:index+len(fragment)] == fragment {
			return true
		}
	}
	return false
}

func TestOTPRequestEnforcesTargetIPDeviceAndNetworkLimitsAtomically(t *testing.T) {
	clock := &mutableServiceClock{now: time.Date(2026, 7, 19, 1, 0, 0, 0, time.UTC)}
	service := otpServiceForTest(t, newOTPTestRepository(), clock, &otpTestSender{}, &otpTestSender{}, testOTPPolicy())
	base := OTPRequest{Provider: ProviderEmail, Target: "a@example.com", Context: OTPRequestContext{IP: "203.0.113.1", Network: "203.0.113.0/24", DeviceID: "device-a"}}
	if _, err := service.RequestOTP(t.Context(), base); err != nil {
		t.Fatal(err)
	}
	if _, err := service.RequestOTP(t.Context(), base); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("target cooldown err=%v", err)
	}
	clock.Advance(time.Minute)
	if _, err := service.RequestOTP(t.Context(), base); err != nil {
		t.Fatal(err)
	}
	clock.Advance(time.Minute)
	if _, err := service.RequestOTP(t.Context(), base); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("target daily err=%v", err)
	}

	for _, dimension := range []struct {
		name   string
		change func(int) OTPRequest
	}{
		{name: "IP", change: func(index int) OTPRequest {
			return OTPRequest{Provider: ProviderEmail, Target: time.Unix(int64(index), 0).Format("150405") + "@example.com", Context: OTPRequestContext{IP: "198.51.100.8", Network: "198.51.100.0/24", DeviceID: "device-ip-" + time.Unix(int64(index), 0).Format("150405")}}
		}},
		{name: "device", change: func(index int) OTPRequest {
			return OTPRequest{Provider: ProviderEmail, Target: "device" + time.Unix(int64(index), 0).Format("150405") + "@example.com", Context: OTPRequestContext{IP: "192.0.2." + time.Unix(int64(index+1), 0).Format("05"), Network: "192.0.2.0/24", DeviceID: "same-device"}}
		}},
	} {
		t.Run(dimension.name, func(t *testing.T) {
			localClock := &mutableServiceClock{now: time.Date(2026, 7, 20, 1, 0, 0, 0, time.UTC)}
			local := otpServiceForTest(t, newOTPTestRepository(), localClock, &otpTestSender{}, nil, testOTPPolicy())
			for index := 0; index < 2; index++ {
				if _, err := local.RequestOTP(t.Context(), dimension.change(index)); err != nil {
					t.Fatalf("request %d: %v", index, err)
				}
			}
			if _, err := local.RequestOTP(t.Context(), dimension.change(3)); !errors.Is(err, ErrRateLimited) {
				t.Fatalf("limit err=%v", err)
			}
		})
	}

	local := otpServiceForTest(t, newOTPTestRepository(), serviceTestClock{time.Date(2026, 7, 21, 1, 0, 0, 0, time.UTC)}, &otpTestSender{}, nil, testOTPPolicy())
	for index := 0; index < 3; index++ {
		request := OTPRequest{Provider: ProviderEmail, Target: "network" + time.Unix(int64(index), 0).Format("150405") + "@example.com", Context: OTPRequestContext{IP: "203.0.113." + time.Unix(int64(index+1), 0).Format("05"), Network: "203.0.113.0/24", DeviceID: "network-device-" + time.Unix(int64(index), 0).Format("150405")}}
		if _, err := local.RequestOTP(t.Context(), request); err != nil {
			t.Fatalf("network request %d: %v", index, err)
		}
	}
	if _, err := local.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: "network4@example.com", Context: OTPRequestContext{IP: "203.0.113.99", Network: "203.0.113.0/24", DeviceID: "network-device-4"}}); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("network limit err=%v", err)
	}
}

func TestOTPProviderFailureRollsBackChallengeAndRateReservation(t *testing.T) {
	now := time.Date(2026, 7, 19, 1, 0, 0, 0, time.UTC)
	repo := newOTPTestRepository()
	sender := &otpTestSender{err: errors.New("provider unavailable detail")}
	service := otpServiceForTest(t, repo, serviceTestClock{now}, sender, nil, testOTPPolicy())
	request := OTPRequest{Provider: ProviderEmail, Target: "a@example.com", Context: OTPRequestContext{IP: "203.0.113.1", Network: "203.0.113.0/24", DeviceID: "device"}}
	if _, err := service.RequestOTP(t.Context(), request); !errors.Is(err, ErrProviderUnavailable) {
		t.Fatalf("provider err=%v", err)
	}
	repo.mu.Lock()
	count := len(repo.state.challenges)
	repo.mu.Unlock()
	if count != 0 {
		t.Fatalf("failed provider left %d challenge(s)", count)
	}
	sender.err = nil
	if _, err := service.RequestOTP(t.Context(), request); err != nil {
		t.Fatalf("provider retry was rate limited after rollback: %v", err)
	}
}

func TestOTPRateLimiterFailsClosedForFutureDatedRecords(t *testing.T) {
	now := time.Date(2026, 7, 19, 1, 0, 0, 0, time.UTC)
	policy := testOTPPolicy()
	values := otpContextDigests{provider: ProviderEmail, target: "target-digest"}
	records := []ChallengeRateRecord{{Provider: ProviderEmail, TargetDigest: "target-digest", CreatedAt: now.Add(time.Minute)}}
	if _, allowed := otpRateAllowed(now, policy, values, records); allowed {
		t.Fatal("future-dated challenge must not bypass the target cooldown")
	}
}

func TestOTPProviderTimeoutRollsBackAndCrossProviderContextLimitsAreShared(t *testing.T) {
	policy := testOTPPolicy()
	policy.ProviderTimeout = 100 * time.Millisecond
	policy.IPLimit = 1
	now := time.Date(2026, 7, 19, 1, 0, 0, 0, time.UTC)
	repo := newOTPTestRepository()
	blocked := &otpTestSender{waitForContext: true}
	service := otpServiceForTest(t, repo, serviceTestClock{now}, blocked, &otpTestSender{}, policy)
	started := time.Now()
	_, err := service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: "timeout@example.com", Context: OTPRequestContext{IP: "203.0.113.5", Network: "203.0.113.0/24", DeviceID: "device-timeout"}})
	if !errors.Is(err, ErrProviderUnavailable) || time.Since(started) > time.Second {
		t.Fatalf("timeout err=%v elapsed=%s", err, time.Since(started))
	}
	repo.mu.Lock()
	if len(repo.state.challenges) != 0 {
		t.Fatalf("timed-out delivery persisted challenge: %+v", repo.state.challenges)
	}
	repo.mu.Unlock()

	email, sms := &otpTestSender{}, &otpTestSender{}
	service = otpServiceForTest(t, newOTPTestRepository(), serviceTestClock{now}, email, sms, policy)
	if _, err := service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: "one@example.com", Context: OTPRequestContext{IP: "198.51.100.2", Network: "198.51.100.0/24", DeviceID: "device-one"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderSMS, Target: "+8613800138000", Context: OTPRequestContext{IP: "198.51.100.2", Network: "198.51.100.0/24", DeviceID: "device-two"}}); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("email-to-SMS IP bypass err=%v", err)
	}
}

func TestChallengeRequestContextEncodingIsVersionedDigestOnlyAndStrict(t *testing.T) {
	digestA := strings.Repeat("a", 64)
	digestB := strings.Repeat("b", 64)
	encoded := EncodeChallengeRequestContext(digestA, digestB, "")
	device, network, userAgent, ok := DecodeChallengeRequestContext(encoded)
	if !ok || device != digestA || network != digestB || userAgent != "" || len(encoded) > 201 {
		t.Fatalf("round trip=%q device=%q network=%q ua=%q ok=%v", encoded, device, network, userAgent, ok)
	}
	for _, malformed := range []string{"", "v2:" + digestA + ":-:-", "v1:ABC:-:-", "v1:short:-:-", "v1:-:-", "v1:" + digestA + ":-:-:extra"} {
		if _, _, _, ok := DecodeChallengeRequestContext(malformed); ok {
			t.Fatalf("accepted malformed summary %q", malformed)
		}
	}
}

func TestOTPVerifyExpiryAttemptsAtomicConsumptionAndBasicCreatorRegistration(t *testing.T) {
	clock := &mutableServiceClock{now: time.Date(2026, 7, 19, 1, 0, 0, 0, time.UTC)}
	repo := newOTPTestRepository()
	sender := &otpTestSender{}
	service := otpServiceForTest(t, repo, clock, sender, nil, testOTPPolicy())
	request, err := service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: "new@example.com", Context: OTPRequestContext{IP: "203.0.113.1", Network: "203.0.113.0/24", DeviceID: "device"}})
	if err != nil {
		t.Fatal(err)
	}
	code := sender.latest(t).code
	for attempt := 0; attempt < 5; attempt++ {
		_, err = service.VerifyOTP(t.Context(), OTPVerifyRequest{Provider: ProviderEmail, Target: "new@example.com", ChallengeID: request.ChallengeID, Code: "000000", Context: OTPRequestContext{IP: "203.0.113.1", DeviceID: "device"}})
		if attempt < 4 && !errors.Is(err, ErrChallengeInvalid) {
			t.Fatalf("attempt %d err=%v", attempt, err)
		}
	}
	if !errors.Is(err, ErrChallengeAttemptsExceeded) {
		t.Fatalf("exhausted err=%v", err)
	}
	if _, err := service.VerifyOTP(t.Context(), OTPVerifyRequest{Provider: ProviderEmail, Target: "new@example.com", ChallengeID: request.ChallengeID, Code: code}); !errors.Is(err, ErrChallengeAttemptsExceeded) {
		t.Fatalf("correct code bypassed exhaustion: %v", err)
	}

	clock.Advance(time.Minute)
	request, err = service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: "registered@example.com", Context: OTPRequestContext{IP: "203.0.113.2", Network: "203.0.113.0/24", DeviceID: "device-2"}})
	if err != nil {
		t.Fatal(err)
	}
	issued, err := service.VerifyOTP(t.Context(), OTPVerifyRequest{Provider: ProviderEmail, Target: "registered@example.com", ChallengeID: request.ChallengeID, Code: sender.latest(t).code, Context: OTPRequestContext{IP: "203.0.113.2", DeviceID: "device-2"}})
	if err != nil {
		t.Fatal(err)
	}
	if issued.Session.Role.ID != "basic-creator" || len(issued.Session.Permissions) != 4 || issued.SessionToken == "" || issued.Session.CSRFToken == "" {
		t.Fatalf("unexpected session: %+v", issued)
	}
	repo.mu.Lock()
	if len(repo.state.users) != 1 || len(repo.state.identities) != 1 || len(repo.state.sessions) != 1 {
		t.Fatalf("registration state: users=%d identities=%d sessions=%d", len(repo.state.users), len(repo.state.identities), len(repo.state.sessions))
	}
	persisted := repo.state.sessions[0]
	repo.mu.Unlock()
	if persisted.ClientIPHash == "" || persisted.DeviceIDHash == "" || persisted.TokenHash == issued.SessionToken || persisted.CSRFHash == issued.Session.CSRFToken {
		t.Fatalf("session context/secrets were not safely persisted: %+v", persisted)
	}
	if _, err := service.VerifyOTP(t.Context(), OTPVerifyRequest{Provider: ProviderEmail, Target: "registered@example.com", ChallengeID: request.ChallengeID, Code: sender.latest(t).code}); !errors.Is(err, ErrChallengeConsumed) {
		t.Fatalf("replay err=%v", err)
	}
}

func TestOTPVerifyRejectsExpiredAndConcurrentReplay(t *testing.T) {
	clock := &mutableServiceClock{now: time.Date(2026, 7, 19, 1, 0, 0, 0, time.UTC)}
	repo := newOTPTestRepository()
	sender := &otpTestSender{}
	service := otpServiceForTest(t, repo, clock, sender, nil, testOTPPolicy())
	expired, err := service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: "expired@example.com", Context: OTPRequestContext{IP: "203.0.113.1", Network: "203.0.113.0/24", DeviceID: "expired-device"}})
	if err != nil {
		t.Fatal(err)
	}
	expiredCode := sender.latest(t).code
	clock.Advance(5*time.Minute + time.Nanosecond)
	if _, err := service.VerifyOTP(t.Context(), OTPVerifyRequest{Provider: ProviderEmail, Target: "expired@example.com", ChallengeID: expired.ChallengeID, Code: expiredCode}); !errors.Is(err, ErrChallengeExpired) {
		t.Fatalf("expired err=%v", err)
	}

	request, err := service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: "replay@example.com", Context: OTPRequestContext{IP: "203.0.113.2", Network: "203.0.113.0/24", DeviceID: "replay-device"}})
	if err != nil {
		t.Fatal(err)
	}
	code := sender.latest(t).code
	results := make(chan error, 2)
	for range 2 {
		go func() {
			_, verifyErr := service.VerifyOTP(context.Background(), OTPVerifyRequest{Provider: ProviderEmail, Target: "replay@example.com", ChallengeID: request.ChallengeID, Code: code})
			results <- verifyErr
		}()
	}
	success, consumed := 0, 0
	for range 2 {
		switch err := <-results; {
		case err == nil:
			success++
		case errors.Is(err, ErrChallengeConsumed):
			consumed++
		default:
			t.Fatalf("concurrent result: %v", err)
		}
	}
	if success != 1 || consumed != 1 {
		t.Fatalf("success=%d consumed=%d", success, consumed)
	}
}

func TestOTPExistingIdentityLoginIsIdempotent(t *testing.T) {
	now := time.Date(2026, 7, 19, 1, 0, 0, 0, time.UTC)
	repo := newOTPTestRepository()
	verified := now.Add(-time.Hour)
	repo.state.users["user-existing"] = User{ID: "user-existing", DisplayName: "Existing", Status: UserStatusActive, NormalizedEmail: "existing@example.com", CreatedAt: now.Add(-time.Hour), UpdatedAt: now.Add(-time.Hour)}
	repo.state.identities[otpIdentityKey(IdentityProviderEmail, "existing@example.com")] = Identity{ID: "identity-existing", UserID: "user-existing", Provider: IdentityProviderEmail, ProviderSubject: "existing@example.com", NormalizedEmail: "existing@example.com", EmailVerifiedAt: &verified, CreatedAt: verified, UpdatedAt: verified}
	sender := &otpTestSender{}
	service := otpServiceForTest(t, repo, serviceTestClock{now}, sender, nil, testOTPPolicy())
	request, err := service.RequestOTP(t.Context(), OTPRequest{Provider: ProviderEmail, Target: "existing@example.com", Context: OTPRequestContext{IP: "203.0.113.9", Network: "203.0.113.0/24", DeviceID: "device"}})
	if err != nil {
		t.Fatal(err)
	}
	issued, err := service.VerifyOTP(t.Context(), OTPVerifyRequest{Provider: ProviderEmail, Target: "existing@example.com", ChallengeID: request.ChallengeID, Code: sender.latest(t).code})
	if err != nil || issued.Session.User.ID != "user-existing" {
		t.Fatalf("issued=%+v err=%v", issued, err)
	}
	repo.mu.Lock()
	defer repo.mu.Unlock()
	if len(repo.state.users) != 1 || len(repo.state.identities) != 1 {
		t.Fatalf("existing identity duplicated: users=%d identities=%d", len(repo.state.users), len(repo.state.identities))
	}
}
