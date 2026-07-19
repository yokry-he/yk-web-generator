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

func TestAuthMySQLAdapterRoundTripOnPreapplied005(t *testing.T) {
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
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM yk_roles WHERE id = 'basic-creator'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatal("isolated authentication integration database must include the basic-creator catalog seed")
	}
	db.SetMaxOpenConns(4)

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

	challengeID := "auth_test_challenge_" + suffix
	contextSummary := authn.EncodeChallengeRequestContext(strings.Repeat("a", 64), strings.Repeat("b", 64), strings.Repeat("c", 64))
	err = repository.WithinChallengeTransaction(ctx, func(store authn.RepositoryStore) error {
		challenge := authn.Challenge{ID: challengeID, Purpose: authn.ChallengePurposeLogin, Provider: authn.ProviderEmail, TargetDigest: strings.Repeat("d", 64), SecretHash: strings.Repeat("e", 64), RequestIPHash: strings.Repeat("f", 64), RequestContextSummary: contextSummary, MaxAttempts: 5, ExpiresAt: now.Add(5 * time.Minute), CreatedAt: now}
		if err := store.CreateChallenge(ctx, challenge); err != nil {
			return err
		}
		loaded, err := store.FindChallengeForUpdate(ctx, challengeID)
		if err != nil {
			return err
		}
		if loaded.TargetDigest != challenge.TargetDigest || loaded.RequestIPHash != challenge.RequestIPHash || loaded.RequestContextSummary != contextSummary || loaded.DeviceIDHash != strings.Repeat("a", 64) || loaded.NetworkHash != strings.Repeat("b", 64) {
			return errors.New("authentication challenge context round-trip mismatch")
		}
		records, err := store.RecentChallengesForRateLimit(ctx, now.Add(-time.Minute))
		if err != nil {
			return err
		}
		found := false
		for _, record := range records {
			if record.TargetDigest == challenge.TargetDigest && record.RequestContextSummary == contextSummary {
				found = true
			}
		}
		if !found {
			return errors.New("challenge missing from locked rate snapshot")
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatalf("challenge round-trip transaction must roll back: %v", err)
	}

	// Two independent repositories/process analogues must not enter the rate
	// decision concurrently. The stable database row gate serializes callbacks.
	repositoryTwo, err := NewMySQLAuthRepository(db)
	if err != nil {
		t.Fatal(err)
	}
	gateCtx, gateCancel := context.WithTimeout(ctx, 5*time.Second)
	defer gateCancel()
	firstEntered, releaseFirst := make(chan struct{}), make(chan struct{})
	firstDone := make(chan error, 1)
	go func() {
		firstDone <- repository.WithinChallengeTransaction(gateCtx, func(authn.RepositoryStore) error {
			close(firstEntered)
			<-releaseFirst
			return rollback
		})
	}()
	<-firstEntered
	secondEntered := make(chan struct{})
	secondDone := make(chan error, 1)
	go func() {
		secondDone <- repositoryTwo.WithinChallengeTransaction(gateCtx, func(authn.RepositoryStore) error {
			close(secondEntered)
			return rollback
		})
	}()
	bypassed := false
	select {
	case <-secondEntered:
		bypassed = true
	case <-time.After(150 * time.Millisecond):
	}
	close(releaseFirst)
	var firstErr error
	select {
	case firstErr = <-firstDone:
	case <-gateCtx.Done():
		firstErr = gateCtx.Err()
	}
	select {
	case <-secondEntered:
	case <-gateCtx.Done():
	}
	var secondErr error
	select {
	case secondErr = <-secondDone:
	case <-gateCtx.Done():
		secondErr = gateCtx.Err()
	}
	if bypassed || !errors.Is(firstErr, rollback) || !errors.Is(secondErr, rollback) {
		t.Fatalf("database rate gate bypassed=%v first=%v second=%v", bypassed, firstErr, secondErr)
	}

	// Commit one isolated fixture to exercise a real two-connection
	// disable-vs-login row-lock race, then delete it before returning.
	if err := repository.WithinTransaction(ctx, func(store authn.RepositoryStore) error {
		return store.CreateUser(ctx, authn.User{ID: userID, DisplayName: "Authentication Lock Race", Status: authn.UserStatusActive, CreatedAt: now, UpdatedAt: now})
	}); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = db.ExecContext(context.Background(), `DELETE FROM yk_users WHERE id = ?`, userID) }()
	if _, err := db.ExecContext(ctx, `UPDATE yk_users SET password_hash = ? WHERE id = ?`, "expected-hash", userID); err != nil {
		t.Fatal(err)
	}
	tx, err := db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		t.Fatal(err)
	}
	lockedStore := &mysqlAuthStore{mysqlAuthReader: mysqlAuthReader{queryer: mysqlAuthTransaction{Tx: tx}}}
	current, active, err := lockedStore.PasswordCredentialIsCurrentForUpdate(ctx, userID, "expected-hash")
	if err != nil || !current || !active {
		t.Fatalf("gate current=%v active=%v err=%v", current, active, err)
	}
	disableDone := make(chan error, 1)
	disableStarted := make(chan struct{})
	go func() {
		close(disableStarted)
		_, err := db.ExecContext(ctx, `UPDATE yk_users SET status = 'disabled' WHERE id = ?`, userID)
		disableDone <- err
	}()
	<-disableStarted
	select {
	case err := <-disableDone:
		t.Fatalf("disable bypassed login row lock: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	if err := tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	if err := <-disableDone; err != nil {
		t.Fatal(err)
	}
	if err := repository.WithinTransaction(ctx, func(store authn.RepositoryStore) error {
		current, active, err := store.PasswordCredentialIsCurrentForUpdate(ctx, userID, "expected-hash")
		if err != nil {
			return err
		}
		if !current || active {
			return errors.New("disabled user passed locked credential gate")
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

// TestAuthMySQLUpdateSessionNoOpRefresh 回归测试：MySQL 默认的 CLIENT_FOUND_ROWS=0
// 行为下，值完全相同的 UPDATE 返回 0 行受影响。空闲会话刷新的时间戳列为秒级
// 精度，同一秒内的连续授权会写入相同值——UpdateSession 不得把这种 no-op 误判
// 为会话丢失（曾导致同一秒内的第二个请求收到 401）。
func TestAuthMySQLUpdateSessionNoOpRefresh(t *testing.T) {
	dsn := os.Getenv("YK_AUTH_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("YK_AUTH_TEST_MYSQL_DSN is not configured; refusing to use a development database")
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

	repository, err := NewMySQLAuthRepository(db)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Truncate(time.Second)
	suffix := fmt.Sprintf("%d", now.UnixNano())
	userID, sessionID := "auth_noop_user_"+suffix, "auth_noop_session_"+suffix
	session := authn.Session{ID: sessionID, UserID: userID, TokenHash: authn.DigestSecret("noop-session-secret-" + suffix), CSRFHash: authn.DigestSecret("noop-csrf-secret-" + suffix), CreatedAt: now, LastActivityAt: now, ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(2 * time.Hour)}

	if err := repository.WithinTransaction(ctx, func(store authn.RepositoryStore) error {
		user := authn.User{ID: userID, DisplayName: "No-Op Refresh", Status: authn.UserStatusActive, CreatedAt: now, UpdatedAt: now}
		if err := store.CreateUser(ctx, user); err != nil {
			return err
		}
		return store.CreateSession(ctx, session)
	}); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := db.ExecContext(ctx, `DELETE FROM yk_sessions WHERE id = ?`, sessionID); err != nil {
			t.Errorf("cleanup session: %v", err)
		}
		if _, err := db.ExecContext(ctx, `DELETE FROM yk_users WHERE id = ?`, userID); err != nil {
			t.Errorf("cleanup user: %v", err)
		}
	}()

	// 两次写入完全相同的会话快照：第二次必然是 no-op 更新，两次都必须成功。
	for i := 1; i <= 2; i++ {
		if err := repository.WithinTransaction(ctx, func(store authn.RepositoryStore) error {
			return store.UpdateSession(ctx, session)
		}); err != nil {
			t.Fatalf("no-op session refresh call %d must not fail closed: %v", i, err)
		}
	}
}
