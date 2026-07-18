package authn

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const otpCodeDigits = 6

type OTPPolicy struct {
	TTL               time.Duration
	MaxAttempts       uint32
	TargetCooldown    time.Duration
	TargetDailyWindow time.Duration
	TargetDailyLimit  int
	IPWindow          time.Duration
	IPLimit           int
	DeviceWindow      time.Duration
	DeviceLimit       int
	NetworkWindow     time.Duration
	NetworkLimit      int
	ProviderTimeout   time.Duration
}

func DefaultOTPPolicy() OTPPolicy {
	return OTPPolicy{
		TTL: 5 * time.Minute, MaxAttempts: 5,
		TargetCooldown: time.Minute, TargetDailyWindow: 24 * time.Hour, TargetDailyLimit: 10,
		IPWindow: time.Hour, IPLimit: 30, DeviceWindow: time.Hour, DeviceLimit: 20,
		NetworkWindow: time.Hour, NetworkLimit: 100, ProviderTimeout: 5 * time.Second,
	}
}

type OTPConfig struct {
	Pepper      []byte
	EmailSender EmailSender
	SMSSender   SMSSender
	Policy      OTPPolicy
}

type OTPRequestContext struct {
	IP        string
	Network   string
	DeviceID  string
	UserAgent string
}

type OTPRequest struct {
	Provider ProviderID
	Target   string
	Context  OTPRequestContext
}

type OTPRequestResult struct {
	ChallengeID string        `json:"challengeId"`
	RetryAfter  time.Duration `json:"-"`
}

type OTPVerifyRequest struct {
	Provider    ProviderID
	Target      string
	ChallengeID string
	Code        string
	Context     OTPRequestContext
}

type otpRuntime struct {
	pepper []byte
	email  EmailSender
	sms    SMSSender
	policy OTPPolicy
}

func (s *Service) ConfigureOTP(config OTPConfig) error {
	if s == nil {
		return errors.New("authentication service is not configured")
	}
	policy := config.Policy
	if policy == (OTPPolicy{}) {
		policy = DefaultOTPPolicy()
	}
	if len(config.Pepper) < 32 || policy.TTL <= 0 || policy.TTL > 15*time.Minute || policy.MaxAttempts == 0 || policy.MaxAttempts > 10 ||
		policy.TargetCooldown <= 0 || policy.TargetDailyWindow < policy.TargetCooldown || policy.TargetDailyLimit <= 0 ||
		policy.IPWindow <= 0 || policy.IPLimit <= 0 || policy.DeviceWindow <= 0 || policy.DeviceLimit <= 0 ||
		policy.NetworkWindow <= 0 || policy.NetworkLimit <= 0 || policy.ProviderTimeout < 100*time.Millisecond || policy.ProviderTimeout > 10*time.Second {
		return errors.New("OTP service is not safely configured")
	}
	pepper := append([]byte(nil), config.Pepper...)
	s.otp = &otpRuntime{pepper: pepper, email: config.EmailSender, sms: config.SMSSender, policy: policy}
	return nil
}

func (s *Service) OTPProviderEnabled(provider ProviderID) bool {
	return s != nil && s.otp != nil && ((provider == ProviderEmail && s.otp.email != nil) || (provider == ProviderSMS && s.otp.sms != nil))
}

func NormalizeOTPContact(provider ProviderID, raw string) (NormalizedContact, error) {
	value := strings.TrimSpace(raw)
	switch provider {
	case ProviderEmail:
		if len(value) > 254 || !utf8.ValidString(value) || strings.IndexFunc(value, unicode.IsControl) >= 0 {
			return NormalizedContact{}, ErrChallengeInvalid
		}
		parsed, err := mail.ParseAddress(value)
		if err != nil || parsed.Name != "" || parsed.Address != value || strings.Count(value, "@") != 1 {
			return NormalizedContact{}, ErrChallengeInvalid
		}
		parts := strings.SplitN(value, "@", 2)
		if parts[0] == "" || parts[1] == "" || strings.HasPrefix(parts[1], ".") || strings.HasSuffix(parts[1], ".") || !strings.Contains(parts[1], ".") {
			return NormalizedContact{}, ErrChallengeInvalid
		}
		return NormalizedContact{Kind: ContactEmail, Value: strings.ToLower(value)}, nil
	case ProviderSMS:
		var normalized strings.Builder
		for index, r := range value {
			switch {
			case r == '+' && index == 0:
				normalized.WriteRune(r)
			case r >= '0' && r <= '9':
				normalized.WriteRune(r)
			case r == ' ' || r == '-' || r == '(' || r == ')':
			default:
				return NormalizedContact{}, ErrChallengeInvalid
			}
		}
		phone := normalized.String()
		if len(phone) < 9 || len(phone) > 16 || phone[0] != '+' || phone[1] == '0' {
			return NormalizedContact{}, ErrChallengeInvalid
		}
		return NormalizedContact{Kind: ContactPhone, Value: phone}, nil
	default:
		return NormalizedContact{}, ErrProviderUnavailable
	}
}

func (s *Service) RequestOTP(ctx context.Context, request OTPRequest) (OTPRequestResult, error) {
	runtime, sender, err := s.otpSender(request.Provider)
	if err != nil {
		return OTPRequestResult{}, err
	}
	contact, err := NormalizeOTPContact(request.Provider, request.Target)
	if err != nil {
		return OTPRequestResult{}, err
	}
	now := s.clock.Now()
	digests := runtime.contextDigests(request.Provider, contact.Value, request.Context)
	challengeID, err := s.ids.NewID(ctx, "challenge_")
	if err != nil {
		return OTPRequestResult{}, fmt.Errorf("create OTP challenge identity: %w", err)
	}
	randomMaterial, err := s.secrets.NewSecret(ctx, 24)
	if err != nil {
		return OTPRequestResult{}, fmt.Errorf("create OTP secret: %w", err)
	}
	code := numericOTP(randomMaterial)
	challenge := Challenge{
		ID: challengeID, Purpose: ChallengePurposeLogin, Provider: request.Provider,
		TargetDigest: digests.target, SecretHash: runtime.digest("code", challengeID+"\x00"+code),
		RequestIPHash: digests.ip, DeviceIDHash: digests.device, NetworkHash: digests.network,
		RequestContextSummary: EncodeChallengeRequestContext(digests.device, digests.network, runtime.digestOptional("user-agent", summarizeUserAgent(request.Context.UserAgent))), MaxAttempts: runtime.policy.MaxAttempts,
		ExpiresAt: now.Add(runtime.policy.TTL), CreatedAt: now,
	}
	var retryAfter time.Duration
	err = s.repository.WithinChallengeTransaction(ctx, func(store RepositoryStore) error {
		recent, err := store.RecentChallengesForRateLimit(ctx, now.Add(-maximumOTPWindow(runtime.policy)))
		if err != nil {
			return err
		}
		if retry, allowed := otpRateAllowed(now, runtime.policy, digests, recent); !allowed {
			retryAfter = retry
			return ErrRateLimited
		}
		if err := store.CreateChallenge(ctx, challenge); err != nil {
			return err
		}
		providerCtx, cancel := context.WithTimeout(ctx, runtime.policy.ProviderTimeout)
		deliveryErr := sender(providerCtx, ChallengePurposeLogin, contact.Value, code)
		cancel()
		if deliveryErr != nil {
			return errors.Join(ErrProviderUnavailable, fmt.Errorf("deliver OTP challenge: %w", deliveryErr))
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, ErrRateLimited) {
			return OTPRequestResult{RetryAfter: retryAfter}, ErrRateLimited
		}
		if errors.Is(err, ErrProviderUnavailable) {
			return OTPRequestResult{}, err
		}
		return OTPRequestResult{}, fmt.Errorf("persist OTP challenge: %w", err)
	}
	return OTPRequestResult{ChallengeID: challengeID, RetryAfter: runtime.policy.TargetCooldown}, nil
}

type otpSendFunc func(context.Context, ChallengePurpose, string, string) error

func (s *Service) otpSender(provider ProviderID) (*otpRuntime, otpSendFunc, error) {
	if s == nil || s.otp == nil {
		return nil, nil, ErrProviderUnavailable
	}
	switch provider {
	case ProviderEmail:
		if s.otp.email == nil {
			return nil, nil, ErrProviderUnavailable
		}
		return s.otp, s.otp.email.SendCode, nil
	case ProviderSMS:
		if s.otp.sms == nil {
			return nil, nil, ErrProviderUnavailable
		}
		return s.otp, s.otp.sms.SendCode, nil
	default:
		return nil, nil, ErrProviderUnavailable
	}
}

func numericOTP(material string) string {
	digest := sha256.Sum256([]byte(material))
	number := binary.BigEndian.Uint32(digest[:4]) % 1_000_000
	return fmt.Sprintf("%06d", number)
}

func (s *Service) VerifyOTP(ctx context.Context, request OTPVerifyRequest) (IssuedSession, error) {
	runtime, _, err := s.otpSender(request.Provider)
	if err != nil {
		return IssuedSession{}, err
	}
	contact, err := NormalizeOTPContact(request.Provider, request.Target)
	if err != nil || request.ChallengeID == "" || len(request.Code) != otpCodeDigits {
		return IssuedSession{}, ErrChallengeInvalid
	}
	for _, r := range request.Code {
		if r < '0' || r > '9' {
			return IssuedSession{}, ErrChallengeInvalid
		}
	}
	targetDigest := runtime.digest("target:"+string(request.Provider), contact.Value)
	return s.verifyOTPTransaction(ctx, runtime, request, contact, targetDigest)
}

func (s *Service) verifyOTPTransaction(ctx context.Context, runtime *otpRuntime, request OTPVerifyRequest, contact NormalizedContact, targetDigest string) (IssuedSession, error) {
	var issued IssuedSession
	var resultErr error
	for transactionAttempt := 0; transactionAttempt < 2; transactionAttempt++ {
		var verificationErr error
		resultErr = s.repository.WithinTransaction(ctx, func(store RepositoryStore) error {
			now := s.clock.Now()
			challenge, err := store.FindChallengeForUpdate(ctx, request.ChallengeID)
			if err != nil {
				return ErrChallengeInvalid
			}
			if challenge.Purpose != ChallengePurposeLogin || challenge.Provider != request.Provider || subtle.ConstantTimeCompare([]byte(challenge.TargetDigest), []byte(targetDigest)) != 1 {
				return ErrChallengeInvalid
			}
			if challenge.ConsumedAt != nil {
				return ErrChallengeConsumed
			}
			if !now.Before(challenge.ExpiresAt) {
				return ErrChallengeExpired
			}
			if challenge.Attempts >= challenge.MaxAttempts {
				return ErrChallengeAttemptsExceeded
			}
			candidate := runtime.digest("code", challenge.ID+"\x00"+request.Code)
			if subtle.ConstantTimeCompare([]byte(candidate), []byte(challenge.SecretHash)) != 1 {
				challenge.Attempts++
				if err := store.UpdateChallenge(ctx, challenge); err != nil {
					return err
				}
				if challenge.Attempts >= challenge.MaxAttempts {
					verificationErr = ErrChallengeAttemptsExceeded
					return nil
				}
				verificationErr = ErrChallengeInvalid
				return nil
			}

			user, err := s.verifiedOTPUser(ctx, store, request.Provider, contact, now)
			if err != nil {
				return err
			}
			if user.Status != UserStatusActive {
				return ErrUnauthorized
			}
			role, permissions, err := store.RoleForUser(ctx, user.ID)
			if err != nil {
				return err
			}
			issuedSession, persisted, err := s.newSession(ctx, user.ID, "", now, time.Time{})
			if err != nil {
				return err
			}
			persisted.ClientIPHash = runtime.digestOptional("ip", request.Context.IP)
			persisted.DeviceIDHash = runtime.digestOptional("device", request.Context.DeviceID)
			persisted.UserAgentSummary = summarizeUserAgent(request.Context.UserAgent)
			if err := store.CreateSession(ctx, persisted); err != nil {
				return err
			}
			challenge.ConsumedAt = &now
			if err := store.UpdateChallenge(ctx, challenge); err != nil {
				return err
			}
			issuedSession.Session.User, issuedSession.Session.Role, issuedSession.Session.Permissions = user, role, permissions
			issued = issuedSession
			return nil
		})
		if resultErr == nil && verificationErr != nil {
			return IssuedSession{}, verificationErr
		}
		if !errors.Is(resultErr, ErrIdentityConflict) {
			break
		}
	}
	if resultErr != nil {
		return IssuedSession{}, resultErr
	}
	return issued, nil
}

func (s *Service) verifiedOTPUser(ctx context.Context, store RepositoryStore, provider ProviderID, contact NormalizedContact, now time.Time) (User, error) {
	identityProvider, ok := IdentityProviderForTransport(provider)
	if !ok {
		return User{}, ErrProviderUnavailable
	}
	identity, err := store.FindIdentity(ctx, identityProvider, contact.Value)
	if err == nil {
		user, lockErr := store.FindUserForUpdate(ctx, identity.UserID)
		if lockErr != nil {
			return User{}, lockErr
		}
		if markErr := store.MarkVerifiedContact(ctx, user.ID, contact, now); markErr != nil {
			return User{}, markErr
		}
		return user, nil
	}
	if !errors.Is(err, ErrNotFound) && !errors.Is(err, ErrInvalidCredentials) {
		return User{}, err
	}
	user, err := store.FindUserByNormalizedContact(ctx, contact)
	if err != nil && !errors.Is(err, ErrNotFound) && !errors.Is(err, ErrInvalidCredentials) {
		return User{}, err
	}
	if err != nil {
		userID, idErr := s.ids.NewID(ctx, "user_")
		if idErr != nil {
			return User{}, idErr
		}
		user = User{ID: userID, DisplayName: "Creator", Status: UserStatusActive, CreatedAt: now, UpdatedAt: now}
		if contact.Kind == ContactEmail {
			user.NormalizedEmail = contact.Value
		} else {
			user.NormalizedPhone = contact.Value
		}
		if err := store.CreateUser(ctx, user); err != nil {
			return User{}, err
		}
	} else {
		user, err = store.FindUserForUpdate(ctx, user.ID)
		if err != nil {
			return User{}, err
		}
		if err := store.MarkVerifiedContact(ctx, user.ID, contact, now); err != nil {
			return User{}, err
		}
	}
	identityID, err := s.ids.NewID(ctx, "identity_")
	if err != nil {
		return User{}, err
	}
	identity = Identity{ID: identityID, UserID: user.ID, Provider: identityProvider, ProviderSubject: contact.Value, CreatedAt: now, UpdatedAt: now}
	if contact.Kind == ContactEmail {
		identity.NormalizedEmail, identity.EmailVerifiedAt = contact.Value, &now
	} else {
		identity.NormalizedPhone, identity.PhoneVerifiedAt = contact.Value, &now
	}
	if err := store.CreateIdentity(ctx, identity); err != nil {
		return User{}, err
	}
	return user, nil
}

func (r *otpRuntime) digest(domain, value string) string {
	hash := hmac.New(sha256.New, r.pepper)
	_, _ = hash.Write([]byte(domain))
	_, _ = hash.Write([]byte{0})
	_, _ = hash.Write([]byte(value))
	return hex.EncodeToString(hash.Sum(nil))
}

func (r *otpRuntime) digestOptional(domain, value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	return r.digest(domain, value)
}

type otpContextDigests struct {
	provider                    ProviderID
	target, ip, device, network string
}

func (r *otpRuntime) contextDigests(provider ProviderID, target string, request OTPRequestContext) otpContextDigests {
	return otpContextDigests{
		provider: provider,
		target:   r.digest("target:"+string(provider), target), ip: r.digestOptional("ip", request.IP),
		device: r.digestOptional("device", request.DeviceID), network: r.digestOptional("network", request.Network),
	}
}

func summarizeUserAgent(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	var result []rune
	for _, r := range raw {
		if !unicode.IsControl(r) {
			result = append(result, r)
		}
		if len(result) == 190 {
			break
		}
	}
	return string(result)
}

func maximumOTPWindow(policy OTPPolicy) time.Duration {
	maximum := policy.TargetDailyWindow
	for _, candidate := range []time.Duration{policy.TargetCooldown, policy.IPWindow, policy.DeviceWindow, policy.NetworkWindow} {
		if candidate > maximum {
			maximum = candidate
		}
	}
	return maximum
}

func otpRateAllowed(now time.Time, policy OTPPolicy, values otpContextDigests, records []ChallengeRateRecord) (time.Duration, bool) {
	type limit struct {
		window   time.Duration
		capacity int
		match    func(ChallengeRateRecord) bool
	}
	limits := []limit{
		{window: policy.TargetCooldown, capacity: 1, match: func(record ChallengeRateRecord) bool {
			return record.Provider == values.provider && record.TargetDigest == values.target
		}},
		{window: policy.TargetDailyWindow, capacity: policy.TargetDailyLimit, match: func(record ChallengeRateRecord) bool {
			return record.Provider == values.provider && record.TargetDigest == values.target
		}},
	}
	if values.ip != "" {
		limits = append(limits, limit{window: policy.IPWindow, capacity: policy.IPLimit, match: func(record ChallengeRateRecord) bool { return record.RequestIPHash == values.ip }})
	}
	if values.device != "" {
		limits = append(limits, limit{window: policy.DeviceWindow, capacity: policy.DeviceLimit, match: func(record ChallengeRateRecord) bool {
			device, _, _, ok := DecodeChallengeRequestContext(record.RequestContextSummary)
			return ok && device == values.device
		}})
	}
	if values.network != "" {
		limits = append(limits, limit{window: policy.NetworkWindow, capacity: policy.NetworkLimit, match: func(record ChallengeRateRecord) bool {
			_, network, _, ok := DecodeChallengeRequestContext(record.RequestContextSummary)
			return ok && network == values.network
		}})
	}
	var retryAfter time.Duration
	for _, current := range limits {
		matched := make([]ChallengeRateRecord, 0, current.capacity)
		for _, record := range records {
			// A future timestamp indicates clock skew or corrupted data. Count it
			// conservatively so malformed records cannot weaken abuse controls.
			if now.Sub(record.CreatedAt) < current.window && current.match(record) {
				matched = append(matched, record)
			}
		}
		if len(matched) < current.capacity {
			continue
		}
		oldest := matched[0].CreatedAt
		for _, record := range matched[1:] {
			if record.CreatedAt.Before(oldest) {
				oldest = record.CreatedAt
			}
		}
		if candidate := oldest.Add(current.window).Sub(now); candidate > retryAfter {
			retryAfter = candidate
		}
	}
	return retryAfter, retryAfter <= 0
}

// EncodeChallengeRequestContext stores only versioned SHA-256/HMAC digests in
// migration 005's existing user_agent_summary column. The fixed-arity format
// is v1:<device|->:<network|->:<user-agent|-> and never exceeds 201 bytes.
func EncodeChallengeRequestContext(deviceHash, networkHash, userAgentHash string) string {
	parts := []string{deviceHash, networkHash, userAgentHash}
	for index, value := range parts {
		switch {
		case value == "":
			parts[index] = "-"
		case !validLowerHexDigest(value):
			return ""
		}
	}
	return "v1:" + strings.Join(parts, ":")
}

func DecodeChallengeRequestContext(value string) (deviceHash, networkHash, userAgentHash string, ok bool) {
	parts := strings.Split(value, ":")
	if len(parts) != 4 || parts[0] != "v1" || len(value) > 201 {
		return "", "", "", false
	}
	decoded := make([]string, 3)
	for index, part := range parts[1:] {
		if part == "-" {
			continue
		}
		if !validLowerHexDigest(part) {
			return "", "", "", false
		}
		decoded[index] = part
	}
	return decoded[0], decoded[1], decoded[2], true
}

func validLowerHexDigest(value string) bool {
	if len(value) != 64 {
		return false
	}
	for _, r := range value {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f')) {
			return false
		}
	}
	return true
}
