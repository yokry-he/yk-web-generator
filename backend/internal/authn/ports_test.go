package authn

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

type passwordCredentialLookupContract interface {
	FindPasswordCredentialByNormalizedContact(context.Context, NormalizedContact) (PasswordCredential, error)
}

var _ passwordCredentialLookupContract = (RepositoryReader)(nil)

type sessionForUpdateLookupContract interface {
	FindSessionForUpdate(context.Context, string) (Session, error)
}

var _ sessionForUpdateLookupContract = (RepositoryStore)(nil)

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
