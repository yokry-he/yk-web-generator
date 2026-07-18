package authn

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

type passwordCredentialLookupContract interface {
	FindPasswordCredentialByNormalizedContact(context.Context, NormalizedContact) (PasswordCredential, error)
}

var _ passwordCredentialLookupContract = (RepositoryReader)(nil)

type identityLookupContract interface {
	FindIdentity(context.Context, IdentityProvider, string) (Identity, error)
}

var _ identityLookupContract = (RepositoryReader)(nil)

type sessionForUpdateLookupContract interface {
	FindSessionForUpdate(context.Context, string) (Session, error)
}

var _ sessionForUpdateLookupContract = (RepositoryStore)(nil)

type passwordHashCurrentForUpdateContract interface {
	PasswordCredentialIsCurrentForUpdate(context.Context, string, string) (bool, bool, error)
}

var _ passwordHashCurrentForUpdateContract = (RepositoryStore)(nil)

type passwordHashMutationContract interface {
	CompareAndSwapPasswordHash(context.Context, string, string, string, time.Time) (bool, error)
	ReplacePasswordHash(context.Context, string, string, time.Time) error
}

var _ passwordHashMutationContract = (RepositoryStore)(nil)

type publishedBrandLookupContract interface {
	PublishedBrand(context.Context) (*BrandConfig, error)
}

var _ publishedBrandLookupContract = (RepositoryReader)(nil)

func TestPasswordCredentialDoesNotSerializePersistentHash(t *testing.T) {
	t.Parallel()

	encoded, err := json.Marshal(PasswordCredential{
		User:         User{ID: "user_1", DisplayName: "Creator", Status: UserStatusActive},
		PasswordHash: "persistent-password-hash",
	})
	if err != nil {
		t.Fatalf("marshal PasswordCredential: %v", err)
	}
	text := string(encoded)
	if strings.Contains(text, "persistent-password-hash") || strings.Contains(text, "passwordHash") {
		t.Fatalf("PasswordCredential leaked persistent hash: %s", text)
	}
	if !strings.Contains(text, "user_1") {
		t.Fatalf("PasswordCredential omitted safe user snapshot: %s", text)
	}
}
