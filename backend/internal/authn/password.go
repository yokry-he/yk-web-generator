package authn

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"

	"golang.org/x/crypto/argon2"
)

var ErrInvalidPasswordHash = errors.New("invalid password hash")

// Argon2Params are persisted in the standard PHC-like encoding. Memory is in
// KiB. The upper bounds are deliberately checked before allocating memory.
type Argon2Params struct {
	Memory     uint32
	Time       uint32
	Threads    uint8
	KeyLength  uint32
	SaltLength uint32
}

type Argon2Limits struct {
	MaxMemory  uint32
	MaxTime    uint32
	MaxThreads uint8
	MaxWork    uint64
}

func DefaultArgon2Limits() Argon2Limits {
	return Argon2Limits{MaxMemory: 64 * 1024, MaxTime: 3, MaxThreads: 4, MaxWork: 64 * 1024 * 3}
}

func DefaultArgon2Params() Argon2Params {
	return Argon2Params{Memory: 64 * 1024, Time: 3, Threads: 4, KeyLength: 32, SaltLength: 16}
}

func (p Argon2Params) validate() error {
	if p.Memory < 8 || p.Time < 1 || p.Threads < 1 ||
		p.Memory < 8*uint32(p.Threads) || p.KeyLength < 16 || p.KeyLength > 64 || p.SaltLength < 8 || p.SaltLength > 64 {
		return ErrInvalidPasswordHash
	}
	return nil
}

type Argon2idHasher struct {
	params Argon2Params
	random io.Reader
	limits Argon2Limits
	work   chan struct{}
}

func NewArgon2idHasher(params Argon2Params) (*Argon2idHasher, error) {
	return NewArgon2idHasherWithRand(params, rand.Reader)
}

func NewArgon2idHasherWithRand(params Argon2Params, random io.Reader) (*Argon2idHasher, error) {
	return NewArgon2idHasherWithOptions(params, random, DefaultArgon2Limits(), 2)
}

func NewArgon2idHasherWithOptions(params Argon2Params, random io.Reader, limits Argon2Limits, capacity int) (*Argon2idHasher, error) {
	if err := params.validate(); err != nil || random == nil || capacity < 1 || !limits.accepts(params) {
		return nil, ErrInvalidPasswordHash
	}
	return &Argon2idHasher{params: params, random: random, limits: limits, work: make(chan struct{}, capacity)}, nil
}

func (l Argon2Limits) accepts(p Argon2Params) bool {
	return l.MaxMemory > 0 && l.MaxTime > 0 && l.MaxThreads > 0 && l.MaxWork > 0 && p.Memory <= l.MaxMemory && p.Time <= l.MaxTime && p.Threads <= l.MaxThreads && uint64(p.Memory)*uint64(p.Time) <= l.MaxWork
}

func (h *Argon2idHasher) acquire(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case h.work <- struct{}{}:
		return nil
	default:
		return ErrRateLimited
	}
}
func (h *Argon2idHasher) release() { <-h.work }

func (h *Argon2idHasher) Hash(ctx context.Context, password []byte) (string, error) {
	if err := h.acquire(ctx); err != nil {
		return "", err
	}
	defer h.release()
	salt := make([]byte, h.params.SaltLength)
	if _, err := io.ReadFull(h.random, salt); err != nil {
		return "", fmt.Errorf("generate password salt: %w", err)
	}
	passwordCopy := append([]byte(nil), password...)
	defer clear(passwordCopy)
	// IDKey cannot be interrupted once entered. The work lease intentionally
	// remains held until it returns; cancellation is observed immediately after.
	derived := argon2.IDKey(passwordCopy, salt, h.params.Time, h.params.Memory, h.params.Threads, h.params.KeyLength)
	defer clear(derived)
	if err := ctx.Err(); err != nil {
		return "", err
	}
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s", argon2.Version, h.params.Memory, h.params.Time, h.params.Threads,
		base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(derived)), nil
}

func (h *Argon2idHasher) Verify(ctx context.Context, password []byte, encoded string) (PasswordVerification, error) {
	if err := h.acquire(ctx); err != nil {
		return PasswordVerification{}, err
	}
	defer h.release()
	params, salt, expected, err := parseArgon2id(encoded, h.limits)
	if err != nil {
		return PasswordVerification{}, err
	}
	defer clear(salt)
	defer clear(expected)
	passwordCopy := append([]byte(nil), password...)
	defer clear(passwordCopy)
	actual := argon2.IDKey(passwordCopy, salt, params.Time, params.Memory, params.Threads, params.KeyLength)
	defer clear(actual)
	if err := ctx.Err(); err != nil {
		return PasswordVerification{}, err
	}
	match := subtle.ConstantTimeCompare(actual, expected) == 1
	return PasswordVerification{Match: match, NeedsRehash: match && params != h.params}, nil
}

func parseArgon2id(encoded string, limits Argon2Limits) (Argon2Params, []byte, []byte, error) {
	if len(encoded) == 0 || len(encoded) > 512 {
		return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
	}
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[0] != "" || parts[1] != "argon2id" || parts[2] != "v=19" {
		return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
	}
	var memory, iterations uint64
	var threads uint64
	fields := strings.Split(parts[3], ",")
	if len(fields) != 3 {
		return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
	}
	values := []*uint64{&memory, &iterations, &threads}
	keys := []string{"m=", "t=", "p="}
	for i := range fields {
		if !strings.HasPrefix(fields[i], keys[i]) || len(fields[i]) == len(keys[i]) {
			return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
		}
		value, err := strconv.ParseUint(strings.TrimPrefix(fields[i], keys[i]), 10, 32)
		if err != nil {
			return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
		}
		*values[i] = value
	}
	if base64.RawStdEncoding.DecodedLen(len(parts[4])) > 64 || base64.RawStdEncoding.DecodedLen(len(parts[5])) > 64 {
		return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
	}
	salt, err := base64.RawStdEncoding.Strict().DecodeString(parts[4])
	if err != nil {
		return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
	}
	key, err := base64.RawStdEncoding.Strict().DecodeString(parts[5])
	if err != nil {
		clear(salt)
		return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
	}
	params := Argon2Params{Memory: uint32(memory), Time: uint32(iterations), Threads: uint8(threads), KeyLength: uint32(len(key)), SaltLength: uint32(len(salt))}
	if threads > 255 || params.validate() != nil || !limits.accepts(params) {
		clear(salt)
		clear(key)
		return Argon2Params{}, nil, nil, ErrInvalidPasswordHash
	}
	return params, salt, key, nil
}
