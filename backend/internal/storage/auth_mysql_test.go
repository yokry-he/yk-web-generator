package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/authn"
)

func TestAuthMySQLQueriesUseDigestsAndRequiredRowLocks(t *testing.T) {
	queries := authMySQLQueries()
	for name, fragment := range map[string]string{
		"password_gate":  "SELECT password_hash, status FROM yk_users",
		"user_lock":      "FROM yk_users",
		"session_lock":   "FROM yk_sessions",
		"challenge_lock": "FROM yk_auth_challenges",
	} {
		query := queries[name]
		if !strings.Contains(query, fragment) || !strings.Contains(query, "FOR UPDATE") {
			t.Errorf("%s lacks row lock: %s", name, query)
		}
	}
	if strings.Contains(queries["create_session"], "session_token") || !strings.Contains(queries["create_session"], "token_hash") || !strings.Contains(queries["create_session"], "csrf_hash") {
		t.Fatalf("unsafe session insert: %s", queries["create_session"])
	}
	if query := queries["find_password_email"]; strings.Contains(query, "normalized_email IS NULL") {
		t.Fatalf("normalized lookup merged legacy candidates: %s", query)
	}
	if query := queries["find_password_email_legacy"]; !strings.Contains(query, "normalized_email IS NULL") || !strings.Contains(query, "COLLATE utf8mb4_0900_ai_ci") || !strings.Contains(query, "LIMIT 2") {
		t.Fatalf("legacy lookup is not ambiguity-safe: %s", query)
	}
}

type authTestResult int64

func (r authTestResult) LastInsertId() (int64, error) { return 0, nil }
func (r authTestResult) RowsAffected() (int64, error) { return int64(r), nil }

type authTestRow struct {
	values []any
	err    error
}

func (r authTestRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	if len(dest) != len(r.values) {
		return errors.New("scan arity mismatch")
	}
	for i, value := range r.values {
		switch pointer := dest[i].(type) {
		case *sql.NullString:
			if value != nil {
				pointer.String = value.(string)
				pointer.Valid = true
			}
		case *sql.NullTime:
			if value != nil {
				pointer.Time = value.(time.Time)
				pointer.Valid = true
			}
		default:
			target := reflect.ValueOf(dest[i]).Elem()
			if value == nil {
				target.SetZero()
				continue
			}
			source := reflect.ValueOf(value)
			if source.Type().ConvertibleTo(target.Type()) {
				target.Set(source.Convert(target.Type()))
			} else {
				return errors.New("scan type mismatch")
			}
		}
	}
	return nil
}

type authTestTx struct {
	rows                   map[string]authTestRow
	rowSets                map[string][]authTestRow
	calls                  []string
	args                   [][]any
	affected               int64
	committed, rolledBack  bool
	commitErr, rollbackErr error
}

func (t *authTestTx) QueryRowContext(_ context.Context, query string, args ...any) authRowScanner {
	t.calls = append(t.calls, query)
	t.args = append(t.args, args)
	for fragment, row := range t.rows {
		if strings.Contains(query, fragment) {
			return row
		}
	}
	return authTestRow{err: sql.ErrNoRows}
}
func (t *authTestTx) QueryContext(_ context.Context, query string, _ ...any) (authRows, error) {
	for fragment, rows := range t.rowSets {
		if strings.Contains(query, fragment) {
			return &authTestRows{rows: rows, index: -1}, nil
		}
	}
	return &authTestRows{index: -1}, nil
}

type authTestRows struct {
	rows  []authTestRow
	index int
}

func (r *authTestRows) Next() bool             { r.index++; return r.index < len(r.rows) }
func (r *authTestRows) Scan(dest ...any) error { return r.rows[r.index].Scan(dest...) }
func (r *authTestRows) Err() error             { return nil }
func (r *authTestRows) Close() error           { return nil }
func (t *authTestTx) ExecContext(_ context.Context, query string, args ...any) (sql.Result, error) {
	t.calls = append(t.calls, query)
	t.args = append(t.args, args)
	return authTestResult(t.affected), nil
}
func (t *authTestTx) Commit() error   { t.committed = true; return t.commitErr }
func (t *authTestTx) Rollback() error { t.rolledBack = true; return t.rollbackErr }

func TestAuthMySQLScansPasswordAndSessionWithoutExposingSecrets(t *testing.T) {
	now := time.Now().UTC()
	q := &authTestTx{rows: map[string]authTestRow{
		"normalized_email": {values: []any{"u", "YK", "active", now, now, "$argon2id$encoded"}},
		"token_hash":       {values: []any{"s", "u", strings.Repeat("a", 64), strings.Repeat("b", 64), "active", now, now, now.Add(time.Hour), now.Add(2 * time.Hour), nil, nil, nil, nil, nil, nil, nil}},
	}}
	reader := mysqlAuthReader{queryer: q}
	credential, err := reader.FindPasswordCredentialByNormalizedContact(t.Context(), authn.NormalizedContact{Kind: authn.ContactEmail, Value: "user@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if credential.User.ID != "u" || credential.PasswordHash != "$argon2id$encoded" {
		t.Fatalf("credential=%+v", credential)
	}
	session, err := reader.FindSessionByTokenHash(t.Context(), strings.Repeat("a", 64))
	if err != nil {
		t.Fatal(err)
	}
	if session.ID != "s" || len(session.TokenHash) != 64 || len(session.CSRFHash) != 64 {
		t.Fatalf("session=%+v", session)
	}
}

func TestAuthMySQLTransactionRollsBackAndPasswordGateUsesRowLock(t *testing.T) {
	tx := &authTestTx{rows: map[string]authTestRow{"SELECT password_hash": {values: []any{"expected", "active"}}}}
	repository := &MySQLAuthRepository{beginTx: func(context.Context) (authTransaction, error) { return tx, nil }}
	sentinel := errors.New("stop")
	err := repository.WithinTransaction(t.Context(), func(store authn.RepositoryStore) error {
		current, active, err := store.PasswordCredentialIsCurrentForUpdate(t.Context(), "u", "expected")
		if err != nil || !current || !active {
			t.Fatalf("current=%v active=%v err=%v", current, active, err)
		}
		return sentinel
	})
	if !errors.Is(err, sentinel) || !tx.rolledBack || tx.committed {
		t.Fatalf("err=%v commit=%v rollback=%v", err, tx.committed, tx.rolledBack)
	}
	if len(tx.calls) != 1 || !strings.Contains(tx.calls[0], "FOR UPDATE") {
		t.Fatalf("calls=%v", tx.calls)
	}
}

func TestAuthMySQLTransactionJoinsRollbackFailureAndClosesEscapedStore(t *testing.T) {
	sentinel := errors.New("callback failed")
	rollbackFailure := errors.New("rollback failed")
	tx := &authTestTx{rollbackErr: rollbackFailure, affected: 1}
	repository := &MySQLAuthRepository{beginTx: func(context.Context) (authTransaction, error) { return tx, nil }}
	var escaped authn.RepositoryStore
	err := repository.WithinTransaction(t.Context(), func(store authn.RepositoryStore) error { escaped = store; return sentinel })
	if !errors.Is(err, sentinel) || !errors.Is(err, rollbackFailure) {
		t.Fatalf("err=%v", err)
	}
	if err := escaped.CreateSession(t.Context(), authn.Session{}); !errors.Is(err, authn.ErrPersistence) {
		t.Fatalf("escaped store err=%v", err)
	}
}

func TestAuthMySQLTransactionRollsBackBeforeRepanicking(t *testing.T) {
	tx := &authTestTx{}
	repository := &MySQLAuthRepository{beginTx: func(context.Context) (authTransaction, error) { return tx, nil }}
	defer func() {
		if recover() != "boom" {
			t.Fatal("panic was not preserved")
		}
		if !tx.rolledBack {
			t.Fatal("panic did not rollback")
		}
	}()
	_ = repository.WithinTransaction(t.Context(), func(authn.RepositoryStore) error { panic("boom") })
}

func TestAuthQueryLeaseHoldsReadLockUntilResultsAreConsumed(t *testing.T) {
	assertCloseBlocked := func(t *testing.T, lease *authQueryLease) <-chan struct{} {
		t.Helper()
		started := make(chan struct{})
		done := make(chan struct{})
		go func() {
			close(started)
			lease.close()
			close(done)
		}()
		<-started
		select {
		case <-done:
			t.Fatal("lease closed before result consumption completed")
		case <-time.After(50 * time.Millisecond):
		}
		return done
	}
	assertCloseCompletes := func(t *testing.T, done <-chan struct{}) {
		t.Helper()
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Fatal("lease close remained blocked after result consumption")
		}
	}

	t.Run("row scan", func(t *testing.T) {
		lease := newAuthQueryLease(&authTestTx{rows: map[string]authTestRow{"row": {values: []any{"value"}}}})
		row := lease.QueryRowContext(t.Context(), "row")
		done := assertCloseBlocked(t, lease)
		var value string
		if err := row.Scan(&value); err != nil || value != "value" {
			t.Fatalf("value=%q err=%v", value, err)
		}
		assertCloseCompletes(t, done)
	})

	t.Run("rows close", func(t *testing.T) {
		lease := newAuthQueryLease(&authTestTx{rowSets: map[string][]authTestRow{"rows": {}}})
		rows, err := lease.QueryContext(t.Context(), "rows")
		if err != nil {
			t.Fatal(err)
		}
		done := assertCloseBlocked(t, lease)
		if err := rows.Close(); err != nil {
			t.Fatal(err)
		}
		assertCloseCompletes(t, done)
	})

	t.Run("rows eof releases once", func(t *testing.T) {
		lease := newAuthQueryLease(&authTestTx{rowSets: map[string][]authTestRow{"rows": {{values: []any{"value"}}}}})
		rows, err := lease.QueryContext(t.Context(), "rows")
		if err != nil {
			t.Fatal(err)
		}
		done := assertCloseBlocked(t, lease)
		if !rows.Next() {
			t.Fatal("expected row")
		}
		var value string
		if err := rows.Scan(&value); err != nil {
			t.Fatal(err)
		}
		if rows.Next() {
			t.Fatal("unexpected second row")
		}
		assertCloseCompletes(t, done)
		if err := rows.Close(); err != nil {
			t.Fatal(err)
		}
	})
}

func TestAuthMySQLCreateUserUsesUniqueLegacyPlaceholderDisabledHashAndStableRoleID(t *testing.T) {
	tx := &authTestTx{affected: 1}
	store := &mysqlAuthStore{mysqlAuthReader: mysqlAuthReader{queryer: tx}}
	now := time.Now().UTC()
	if err := store.CreateUser(t.Context(), authn.User{ID: "user-123", DisplayName: "YK", Status: authn.UserStatusActive, CreatedAt: now, UpdatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if len(tx.calls) != 1 || !strings.Contains(tx.calls[0], "role_id") || !strings.Contains(tx.calls[0], "password_hash") {
		t.Fatalf("create user query=%v", tx.calls)
	}
	args := tx.args[0]
	if len(args) < 5 {
		t.Fatalf("create user args=%v", args)
	}
	email, ok := args[1].(string)
	if !ok || !strings.HasSuffix(email, "@auth.invalid") || !strings.HasPrefix(email, "unbound+") || len(email) != len("unbound+")+64+len("@auth.invalid") {
		t.Fatalf("legacy placeholder email=%v", args[1])
	}
	if args[4] != disabledPasswordHash || args[5] != "basic-creator" {
		t.Fatalf("disabled hash/role args=%v", args)
	}
	hasher, _ := authn.NewArgon2idHasher(authn.Argon2Params{Memory: 64, Time: 1, Threads: 1, KeyLength: 32, SaltLength: 16})
	if _, err := hasher.Verify(t.Context(), []byte("anything"), args[4].(string)); !errors.Is(err, authn.ErrInvalidPasswordHash) {
		t.Fatalf("disabled sentinel unexpectedly accepted by Argon2 parser: %v", err)
	}
}

func TestAuthMySQLVerifiedOTPUserAndChallengeContextRoundTrip(t *testing.T) {
	now := time.Date(2026, 7, 19, 2, 0, 0, 0, time.UTC)
	tx := &authTestTx{affected: 1}
	store := &mysqlAuthStore{mysqlAuthReader: mysqlAuthReader{queryer: tx}}
	user := authn.User{ID: "otp-user", DisplayName: "Creator", Status: authn.UserStatusActive, NormalizedEmail: "user@example.com", CreatedAt: now, UpdatedAt: now}
	if err := store.CreateUser(t.Context(), user); err != nil {
		t.Fatal(err)
	}
	args := tx.args[0]
	if args[2] != "user@example.com" || args[3] != nil || args[8] != now || args[9] != nil || !strings.Contains(tx.calls[0], "normalized_email") || !strings.Contains(tx.calls[0], "email_verified_at") {
		t.Fatalf("verified user args=%v query=%s", args, tx.calls[0])
	}
	if err := store.MarkVerifiedContact(t.Context(), "otp-user", authn.NormalizedContact{Kind: authn.ContactPhone, Value: "+8613800138000"}, now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	if query := tx.calls[1]; !strings.Contains(query, "normalized_phone") || !strings.Contains(query, "phone_verified_at") {
		t.Fatalf("verified contact query=%s", query)
	}

	device, network, ua := strings.Repeat("a", 64), strings.Repeat("b", 64), strings.Repeat("c", 64)
	summary := authn.EncodeChallengeRequestContext(device, network, ua)
	challenge := authn.Challenge{ID: "challenge", Purpose: authn.ChallengePurposeLogin, Provider: authn.ProviderEmail, TargetDigest: strings.Repeat("d", 64), SecretHash: strings.Repeat("e", 64), RequestIPHash: strings.Repeat("f", 64), DeviceIDHash: device, NetworkHash: network, RequestContextSummary: summary, MaxAttempts: 5, ExpiresAt: now.Add(5 * time.Minute), CreatedAt: now}
	if err := store.CreateChallenge(t.Context(), challenge); err != nil {
		t.Fatal(err)
	}
	challengeArgs := tx.args[2]
	joined := fmt.Sprint(challengeArgs)
	if !strings.Contains(joined, summary) || strings.Contains(joined, "user@example.com") || strings.Contains(joined, "203.0.113") || !strings.Contains(tx.calls[2], "request_ip_hash") || !strings.Contains(tx.calls[2], "user_agent_summary") {
		t.Fatalf("challenge query=%s args=%v", tx.calls[2], challengeArgs)
	}
	row := authTestRow{values: []any{"challenge", "login", "email", strings.Repeat("d", 64), strings.Repeat("e", 64), nil, nil, nil, uint32(5), uint32(0), now.Add(5 * time.Minute), nil, strings.Repeat("f", 64), summary, now}}
	decoded, err := scanAuthChallenge(row)
	if err != nil || decoded.DeviceIDHash != device || decoded.NetworkHash != network || decoded.RequestContextSummary != summary {
		t.Fatalf("decoded=%+v err=%v", decoded, err)
	}
}

func TestAuthMySQLMarkVerifiedContactAcceptsAnIdempotentNoOp(t *testing.T) {
	now := time.Date(2026, 7, 19, 2, 0, 0, 0, time.UTC)
	tx := &authTestTx{
		affected: 0,
		rows: map[string]authTestRow{
			"SELECT 1 FROM yk_users": {values: []any{1}},
		},
	}
	store := &mysqlAuthStore{mysqlAuthReader: mysqlAuthReader{queryer: tx}}
	if err := store.MarkVerifiedContact(t.Context(), "otp-user", authn.NormalizedContact{Kind: authn.ContactEmail, Value: "user@example.com"}, now); err != nil {
		t.Fatalf("idempotent verified contact failed: %v", err)
	}
}

func TestAuthMySQLChallengeRateGateAndSnapshotAreDatabaseLockedAcrossProviders(t *testing.T) {
	now := time.Date(2026, 7, 19, 2, 0, 0, 0, time.UTC)
	summary := authn.EncodeChallengeRequestContext(strings.Repeat("a", 64), strings.Repeat("b", 64), "")
	tx := &authTestTx{
		rows: map[string]authTestRow{"FROM yk_roles": {values: []any{"basic-creator"}}},
		rowSets: map[string][]authTestRow{"purpose = 'login'": {
			{values: []any{"email", strings.Repeat("c", 64), strings.Repeat("d", 64), summary, now}},
			{values: []any{"sms", strings.Repeat("e", 64), strings.Repeat("d", 64), summary, now}},
		}},
	}
	repository := &MySQLAuthRepository{beginChallengeTx: func(context.Context) (authTransaction, error) { return tx, nil }}
	var records []authn.ChallengeRateRecord
	err := repository.WithinChallengeTransaction(t.Context(), func(store authn.RepositoryStore) error {
		var readErr error
		records, readErr = store.RecentChallengesForRateLimit(t.Context(), now.Add(-time.Hour))
		return readErr
	})
	if err != nil || !tx.committed || len(records) != 2 || records[0].Provider != authn.ProviderEmail || records[1].Provider != authn.ProviderSMS {
		t.Fatalf("records=%+v committed=%v err=%v", records, tx.committed, err)
	}
	if len(tx.calls) == 0 || !strings.Contains(tx.calls[0], "basic-creator") || !strings.Contains(tx.calls[0], "FOR UPDATE") || strings.Contains(authQueries["challenge_rate_snapshot"], "provider = ?") || !strings.Contains(authQueries["challenge_rate_snapshot"], "FOR UPDATE") {
		t.Fatalf("calls=%v rate query=%s", tx.calls, authQueries["challenge_rate_snapshot"])
	}
}

func TestAuthMySQLEmailLookupUsesLegacyFallbackArguments(t *testing.T) {
	now := time.Now().UTC()
	tx := &authTestTx{
		rows: map[string]authTestRow{},
		rowSets: map[string][]authTestRow{
			"normalized_email IS NULL": {{values: []any{"legacy", "Legacy", "active", now, now, "$argon2id$encoded"}}},
		},
	}
	reader := mysqlAuthReader{queryer: tx}
	credential, err := reader.FindPasswordCredentialByNormalizedContact(t.Context(), authn.NormalizedContact{Kind: authn.ContactEmail, Value: "legacy@example.com"})
	if err != nil || credential.User.ID != "legacy" {
		t.Fatalf("credential=%+v err=%v", credential, err)
	}
}

func TestAuthMySQLEmailLegacyAmbiguityFailsClosed(t *testing.T) {
	now := time.Now().UTC()
	rows := []authTestRow{
		{values: []any{"u1", "One", "active", now, now, "hash1"}},
		{values: []any{"u2", "Two", "active", now, now, "hash2"}},
	}
	reader := mysqlAuthReader{queryer: &authTestTx{
		rows:    map[string]authTestRow{},
		rowSets: map[string][]authTestRow{"normalized_email IS NULL": rows},
	}}
	if _, err := reader.FindPasswordCredentialByNormalizedContact(t.Context(), authn.NormalizedContact{Kind: authn.ContactEmail, Value: "duplicate@example.com"}); !errors.Is(err, authn.ErrPersistence) {
		t.Fatalf("err=%v", err)
	}
}

func TestAuthMySQLMapsDisabledSentinelToNoPasswordCredential(t *testing.T) {
	now := time.Now().UTC()
	tx := &authTestTx{
		rows: map[string]authTestRow{},
		rowSets: map[string][]authTestRow{
			"normalized_email IS NULL": {{values: []any{"u", "YK", "active", now, now, disabledPasswordHash}}},
		},
	}
	reader := mysqlAuthReader{queryer: tx}
	credential, err := reader.FindPasswordCredentialByNormalizedContact(t.Context(), authn.NormalizedContact{Kind: authn.ContactEmail, Value: "u@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if credential.PasswordHash != "" {
		t.Fatalf("password hash=%q", credential.PasswordHash)
	}
}

func TestAuthMySQLPersistenceErrorsJoinDomainClassification(t *testing.T) {
	cause := errors.New("database unavailable")
	reader := mysqlAuthReader{queryer: &authTestTx{rows: map[string]authTestRow{"normalized_email": {err: cause}}}}
	_, err := reader.FindPasswordCredentialByNormalizedContact(t.Context(), authn.NormalizedContact{Kind: authn.ContactEmail, Value: "user@example.com"})
	if !errors.Is(err, authn.ErrPersistence) || !errors.Is(err, ErrAuthPersistence) || !errors.Is(err, cause) {
		t.Fatalf("err=%v", err)
	}
}

func TestAuthMySQLIdentityUsesSanitizedProfileJSONAndRejectsCorruption(t *testing.T) {
	now := time.Now().UTC()
	tx := &authTestTx{rows: map[string]authTestRow{"provider = ?": {values: []any{"i", "u", "google", "subject", "u@example.com", nil, true, now, `{"displayName":"YK","avatarUrl":"https://example.com/a.png"}`, now, now}}}}
	reader := mysqlAuthReader{queryer: tx}
	identity, err := reader.FindIdentity(t.Context(), authn.IdentityProviderGoogle, "subject")
	if err != nil {
		t.Fatal(err)
	}
	if identity.Profile.DisplayName != "YK" || identity.Profile.AvatarURL == "" {
		t.Fatalf("identity=%+v", identity)
	}
	tx.rows["provider = ?"] = authTestRow{values: []any{"i", "u", "unknown", "subject", nil, nil, false, nil, `{"secret":"leak"}`, now, now}}
	if _, err := reader.FindIdentity(t.Context(), authn.IdentityProviderGoogle, "subject"); !errors.Is(err, authn.ErrPersistence) {
		t.Fatalf("corrupt identity err=%v", err)
	}
	store := &mysqlAuthStore{mysqlAuthReader: mysqlAuthReader{queryer: &authTestTx{affected: 1}}}
	if err := store.CreateIdentity(t.Context(), identity); err != nil {
		t.Fatal(err)
	}
}

func TestAuthMySQLRejectsCorruptUserAndPermissionRows(t *testing.T) {
	now := time.Now().UTC()
	if _, err := scanAuthUser(authTestRow{values: []any{"u", "YK", "unknown", now, now}}); !errors.Is(err, authn.ErrPersistence) {
		t.Fatalf("user err=%v", err)
	}
	reader := mysqlAuthReader{queryer: &authTestTx{rows: map[string]authTestRow{"JOIN yk_roles": {values: []any{"role", "basic-creator", `["", "projects.create", "projects.create"]`}}}}}
	if _, _, err := reader.RoleForUser(t.Context(), "u"); !errors.Is(err, authn.ErrPersistence) {
		t.Fatalf("role err=%v", err)
	}
}

func TestAuthMySQLRowValidationPreservesLegalLegacyNullsAndRejectsCorruption(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Microsecond)

	t.Run("legacy user nullable timestamps", func(t *testing.T) {
		user, err := scanAuthUser(authTestRow{values: []any{"u", "YK", "active", nil, nil}})
		if err != nil || user.ID != "u" || !user.CreatedAt.IsZero() || !user.UpdatedAt.IsZero() {
			t.Fatalf("user=%+v err=%v", user, err)
		}
		if _, err := scanAuthUser(authTestRow{values: []any{"u", "YK", "active", now, nil}}); !errors.Is(err, authn.ErrPersistence) {
			t.Fatalf("partially-null user timestamps err=%v", err)
		}
	})

	t.Run("password credential reuses user validation", func(t *testing.T) {
		if _, err := scanPasswordCredential(authTestRow{values: []any{"u", "YK", "unknown", now, now, "hash"}}); !errors.Is(err, authn.ErrPersistence) {
			t.Fatalf("credential err=%v", err)
		}
	})

	t.Run("legacy session nullable auth metadata", func(t *testing.T) {
		row := authTestRow{values: []any{
			"s", "u", strings.Repeat("a", 64), nil, "active",
			now, now.Add(time.Minute), now.Add(time.Hour), nil,
			nil, nil, nil, nil, nil, nil, nil,
		}}
		if session, err := scanAuthSession(row); err != nil || session.ID != "s" || session.CSRFHash != "" || !session.AbsoluteExpiresAt.IsZero() {
			t.Fatalf("session=%+v err=%v", session, err)
		}
	})

	t.Run("session timestamp ordering", func(t *testing.T) {
		row := authTestRow{values: []any{
			"s", "u", strings.Repeat("a", 64), strings.Repeat("b", 64), "active",
			now, now.Add(-time.Minute), now.Add(time.Hour), now.Add(2 * time.Hour),
			nil, nil, nil, nil, nil, nil, nil,
		}}
		if _, err := scanAuthSession(row); !errors.Is(err, authn.ErrPersistence) {
			t.Fatalf("session err=%v", err)
		}
	})

	t.Run("identity timestamp ordering", func(t *testing.T) {
		reader := mysqlAuthReader{queryer: &authTestTx{rows: map[string]authTestRow{
			"provider = ?": {values: []any{"i", "u", "google", "subject", nil, nil, false, nil, nil, now, now.Add(-time.Minute)}},
		}}}
		if _, err := reader.FindIdentity(t.Context(), authn.IdentityProviderGoogle, "subject"); !errors.Is(err, authn.ErrPersistence) {
			t.Fatalf("identity err=%v", err)
		}
	})

	t.Run("challenge timestamp ordering", func(t *testing.T) {
		row := authTestRow{values: []any{
			"c", "login", "email", strings.Repeat("a", 64), strings.Repeat("b", 64), nil, nil, nil,
			uint32(5), uint32(0), now, nil, now,
		}}
		if _, err := scanAuthChallenge(row); !errors.Is(err, authn.ErrPersistence) {
			t.Fatalf("challenge err=%v", err)
		}
	})
}

func TestAuthMySQLCASAndSessionInsertAreDigestOnly(t *testing.T) {
	tx := &authTestTx{affected: 1}
	store := &mysqlAuthStore{mysqlAuthReader: mysqlAuthReader{queryer: tx}}
	swapped, err := store.CompareAndSwapPasswordHash(t.Context(), "u", "old", "new", time.Now().UTC())
	if err != nil || !swapped {
		t.Fatalf("swapped=%v err=%v", swapped, err)
	}
	session := authn.Session{ID: "s", UserID: "u", TokenHash: authn.DigestSecret("raw-token"), CSRFHash: authn.DigestSecret("raw-csrf"), CreatedAt: time.Now().UTC(), LastActivityAt: time.Now().UTC(), ExpiresAt: time.Now().Add(time.Hour), AbsoluteExpiresAt: time.Now().Add(2 * time.Hour)}
	if err := store.CreateSession(t.Context(), session); err != nil {
		t.Fatal(err)
	}
	last := tx.args[len(tx.args)-1]
	for _, arg := range last {
		if arg == "raw-token" || arg == "raw-csrf" {
			t.Fatalf("raw secret persisted in args: %v", last)
		}
	}
	if last[2] != session.TokenHash || last[3] != session.CSRFHash {
		t.Fatalf("digest args=%v", last)
	}
}

func TestAuthMySQLMapsMissingCredentialAndSessionToStableErrors(t *testing.T) {
	reader := mysqlAuthReader{queryer: &authTestTx{rows: map[string]authTestRow{}}}
	if _, err := reader.FindPasswordCredentialByNormalizedContact(t.Context(), authn.NormalizedContact{Kind: authn.ContactEmail, Value: "missing@example.com"}); !errors.Is(err, authn.ErrNotFound) {
		t.Fatalf("credential err=%v", err)
	}
	if _, err := reader.FindSessionByTokenHash(t.Context(), strings.Repeat("a", 64)); !errors.Is(err, authn.ErrNotFound) {
		t.Fatalf("session err=%v", err)
	}
}
