package authn

import (
	"context"
	"strings"
	"testing"
)

func TestArgon2idHashVerifyAndRehash(t *testing.T) {
	current := Argon2Params{Memory: 64, Time: 1, Threads: 1, KeyLength: 32, SaltLength: 16}
	hasher, err := NewArgon2idHasher(current)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := hasher.Hash(t.Context(), []byte("correct horse battery staple"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(encoded, "$argon2id$v=19$m=64,t=1,p=1$") {
		t.Fatalf("unexpected encoded hash: %q", encoded)
	}
	second, err := hasher.Hash(t.Context(), []byte("correct horse battery staple"))
	if err != nil || second == encoded {
		t.Fatalf("hashes must use independent random salts: second=%q err=%v", second, err)
	}
	verification, err := hasher.Verify(t.Context(), []byte("correct horse battery staple"), encoded)
	if err != nil || !verification.Match || verification.NeedsRehash {
		t.Fatalf("verification=%+v err=%v", verification, err)
	}
	verification, err = hasher.Verify(t.Context(), []byte("wrong"), encoded)
	if err != nil || verification.Match {
		t.Fatalf("wrong password verification=%+v err=%v", verification, err)
	}

	stronger, err := NewArgon2idHasher(Argon2Params{Memory: 128, Time: 2, Threads: 1, KeyLength: 32, SaltLength: 16})
	if err != nil {
		t.Fatal(err)
	}
	verification, err = stronger.Verify(t.Context(), []byte("correct horse battery staple"), encoded)
	if err != nil || !verification.Match || !verification.NeedsRehash {
		t.Fatalf("rehash verification=%+v err=%v", verification, err)
	}
}

func TestArgon2idRejectsMalformedAndUnreasonableHashesBeforeWork(t *testing.T) {
	hasher, err := NewArgon2idHasher(Argon2Params{Memory: 64, Time: 1, Threads: 1, KeyLength: 32, SaltLength: 16})
	if err != nil {
		t.Fatal(err)
	}
	bad := []string{
		"", "$argon2i$v=19$m=64,t=1,p=1$c2FsdHNhbHQ$YWJj",
		"$argon2id$v=18$m=64,t=1,p=1$c2FsdHNhbHQ$YWJj",
		"$argon2id$v=19$m=1073741824,t=1,p=1$c2FsdHNhbHQ$YWJj",
		"$argon2id$v=19$m=64,t=99,p=1$c2FsdHNhbHQ$YWJj",
		"$argon2id$v=19$m=64,t=1,p=99$c2FsdHNhbHQ$YWJj",
		"$argon2id$v=19$m=64,t=1,p=1$%%%$YWJj",
		"$argon2id$v=19$m=64,t=1,p=1$c2FsdA$" + strings.Repeat("A", 1000),
	}
	for _, encoded := range bad {
		if _, err := hasher.Verify(t.Context(), []byte("password"), encoded); err == nil {
			t.Errorf("Verify accepted %q", encoded)
		}
	}
}

func TestArgon2idHonorsCancelledContext(t *testing.T) {
	hasher, err := NewArgon2idHasher(Argon2Params{Memory: 64, Time: 1, Threads: 1, KeyLength: 32, SaltLength: 16})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := hasher.Hash(ctx, []byte("password")); err == nil {
		t.Fatal("Hash accepted cancelled context")
	}
}
