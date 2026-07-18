package main

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"yk-web-generator/backend/internal/authn"
)

type developmentOTPMessage struct {
	Provider authn.ProviderID `json:"provider"`
	Target   string           `json:"target"`
	Code     string           `json:"code"`
	SentAt   time.Time        `json:"sentAt"`
}

type developmentInboxReader interface {
	Latest(authn.ProviderID, string) (developmentOTPMessage, bool)
}

type developmentOTPInbox struct {
	mu       sync.Mutex
	now      func() time.Time
	capacity int
	ttl      time.Duration
	messages []developmentOTPMessage
}

func newDevelopmentOTPInbox(now func() time.Time, capacity int) *developmentOTPInbox {
	if now == nil {
		now = time.Now
	}
	if capacity <= 0 {
		capacity = 512
	}
	return &developmentOTPInbox{now: now, capacity: capacity, ttl: 10 * time.Minute}
}

func (i *developmentOTPInbox) pruneExpiredLocked(now time.Time) {
	first := 0
	for first < len(i.messages) && now.Sub(i.messages[first].SentAt) >= i.ttl {
		first++
	}
	if first > 0 {
		copy(i.messages, i.messages[first:])
		i.messages = i.messages[:len(i.messages)-first]
	}
}

func (i *developmentOTPInbox) append(provider authn.ProviderID, target, code string) {
	i.mu.Lock()
	defer i.mu.Unlock()
	now := i.now().UTC()
	i.pruneExpiredLocked(now)
	i.messages = append(i.messages, developmentOTPMessage{Provider: provider, Target: target, Code: code, SentAt: now})
	if overflow := len(i.messages) - i.capacity; overflow > 0 {
		copy(i.messages, i.messages[overflow:])
		i.messages = i.messages[:i.capacity]
	}
}

func (i *developmentOTPInbox) Latest(provider authn.ProviderID, target string) (developmentOTPMessage, bool) {
	if i == nil {
		return developmentOTPMessage{}, false
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	i.pruneExpiredLocked(i.now().UTC())
	for index := len(i.messages) - 1; index >= 0; index-- {
		message := i.messages[index]
		if message.Provider == provider && message.Target == target {
			return message, true
		}
	}
	return developmentOTPMessage{}, false
}

type developmentOTPSender struct {
	provider authn.ProviderID
	inbox    *developmentOTPInbox
}

func (s developmentOTPSender) SendCode(ctx context.Context, purpose authn.ChallengePurpose, target, code string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if s.inbox == nil || purpose != authn.ChallengePurposeLogin || (s.provider != authn.ProviderEmail && s.provider != authn.ProviderSMS) {
		return authn.ErrProviderUnavailable
	}
	s.inbox.append(s.provider, target, code)
	return nil
}

type otpProviderRuntime struct {
	email  authn.EmailSender
	sms    authn.SMSSender
	inbox  *developmentOTPInbox
	pepper []byte
}

func otpProviderRuntimeFromEnv(getenv func(string) string, now func() time.Time) (otpProviderRuntime, error) {
	if getenv == nil {
		return otpProviderRuntime{}, errors.New("OTP provider environment reader is not configured")
	}
	environment := strings.ToLower(strings.TrimSpace(getenv("AUTH_RUNTIME_ENV")))
	if environment == "" {
		environment = "production"
	}
	if environment != "development" && environment != "production" && environment != "test" {
		return otpProviderRuntime{}, errors.New("AUTH_RUNTIME_ENV must be development, test, or production")
	}
	devInbox, err := strictEnvironmentBool(getenv("AUTH_DEV_INBOX_ENABLED"), "AUTH_DEV_INBOX_ENABLED")
	if err != nil {
		return otpProviderRuntime{}, err
	}
	if devInbox && environment != "development" && environment != "test" {
		return otpProviderRuntime{}, errors.New("development OTP inbox is forbidden outside development or test")
	}
	emailProvider := strings.ToLower(strings.TrimSpace(getenv("AUTH_EMAIL_PROVIDER")))
	smsProvider := strings.ToLower(strings.TrimSpace(getenv("AUTH_SMS_PROVIDER")))
	for name, provider := range map[string]string{"AUTH_EMAIL_PROVIDER": emailProvider, "AUTH_SMS_PROVIDER": smsProvider} {
		if provider != "" && provider != "disabled" && provider != "development_inbox" {
			return otpProviderRuntime{}, errors.New(name + " selects an unsupported provider")
		}
		if provider == "development_inbox" && !devInbox {
			return otpProviderRuntime{}, errors.New(name + " requires AUTH_DEV_INBOX_ENABLED=true")
		}
	}
	enabled := emailProvider == "development_inbox" || smsProvider == "development_inbox"
	if !enabled {
		return otpProviderRuntime{}, nil
	}
	pepper := []byte(getenv("AUTH_OTP_PEPPER"))
	if len(pepper) < 32 {
		return otpProviderRuntime{}, errors.New("AUTH_OTP_PEPPER must contain at least 32 bytes when OTP is enabled")
	}
	inbox := newDevelopmentOTPInbox(now, 512)
	runtime := otpProviderRuntime{inbox: inbox, pepper: append([]byte(nil), pepper...)}
	if emailProvider == "development_inbox" {
		runtime.email = developmentOTPSender{provider: authn.ProviderEmail, inbox: inbox}
	}
	if smsProvider == "development_inbox" {
		runtime.sms = developmentOTPSender{provider: authn.ProviderSMS, inbox: inbox}
	}
	return runtime, nil
}

func strictEnvironmentBool(raw, name string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "false":
		return false, nil
	case "true":
		return true, nil
	default:
		return false, errors.New(name + " must be true or false")
	}
}
