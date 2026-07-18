package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/authn"
)

func TestAuthMySQLMigration005RoundTrip(t *testing.T) {
	dsn := os.Getenv("YK_AUTH_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("YK_AUTH_TEST_MYSQL_DSN is not configured; refusing to use a development database")
	}
	parsed, err := mysql.ParseDSN(dsn)
	if err != nil {
		t.Fatal("YK_AUTH_TEST_MYSQL_DSN is invalid")
	}
	if !strings.HasPrefix(strings.ToLower(parsed.DBName), "yk_test_auth_") || len(parsed.DBName) == len("yk_test_auth_") {
		t.Fatal("YK_AUTH_TEST_MYSQL_DSN database must use the yk_test_auth_<suffix> prefix")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM yk_schema_migrations WHERE version = '005'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatal("isolated authentication integration database must have migration 005 applied")
	}

	repository, err := NewMySQLAuthRepository(db)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	suffix := fmt.Sprintf("%d", now.UnixNano())
	userID, sessionID := "auth_test_user_"+suffix, "auth_test_session_"+suffix
	rollback := errors.New("authentication integration rollback")
	err = repository.WithinTransaction(ctx, func(store authn.RepositoryStore) error {
		user := authn.User{ID: userID, DisplayName: "Authentication Integration", Status: authn.UserStatusActive, CreatedAt: now, UpdatedAt: now}
		if err := store.CreateUser(ctx, user); err != nil {
			return err
		}
		session := authn.Session{ID: sessionID, UserID: userID, TokenHash: authn.DigestSecret("integration-session-secret"), CSRFHash: authn.DigestSecret("integration-csrf-secret"), CreatedAt: now, LastActivityAt: now, ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(2 * time.Hour)}
		if err := store.CreateSession(ctx, session); err != nil {
			return err
		}
		loaded, err := store.FindSessionForUpdate(ctx, session.TokenHash)
		if err != nil {
			return err
		}
		if loaded.ID != session.ID || loaded.TokenHash != session.TokenHash || loaded.CSRFHash != session.CSRFHash {
			return errors.New("authentication session round-trip mismatch")
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatalf("round-trip transaction must finish through rollback sentinel: %v", err)
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM yk_users WHERE id = ?`, userID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatal("authentication integration fixture escaped rollback")
	}
}
