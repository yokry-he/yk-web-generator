package storage

import (
	"context"
	"database/sql"
	"errors"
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
	if query := queries["find_password_email"]; !strings.Contains(query, "normalized_email IS NULL") || !strings.Contains(query, "LOWER(email)") || !strings.Contains(query, "COLLATE utf8mb4_0900_ai_ci") || !strings.Contains(query, "ORDER BY") {
		t.Fatalf("email lookup does not prioritize normalized contact with legacy fallback: %s", query)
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
func (t *authTestTx) QueryContext(context.Context, string, ...any) (authRows, error) {
	return nil, errors.New("unexpected rows query")
}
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
	if args[2] != disabledPasswordHash || args[3] != "basic-creator" {
		t.Fatalf("disabled hash/role args=%v", args)
	}
	hasher, _ := authn.NewArgon2idHasher(authn.Argon2Params{Memory: 64, Time: 1, Threads: 1, KeyLength: 32, SaltLength: 16})
	if _, err := hasher.Verify(t.Context(), []byte("anything"), args[2].(string)); !errors.Is(err, authn.ErrInvalidPasswordHash) {
		t.Fatalf("disabled sentinel unexpectedly accepted by Argon2 parser: %v", err)
	}
}

func TestAuthMySQLEmailLookupUsesLegacyFallbackArguments(t *testing.T) {
	now := time.Now().UTC()
	tx := &authTestTx{rows: map[string]authTestRow{"normalized_email IS NULL": {values: []any{"legacy", "Legacy", "active", now, now, "$argon2id$encoded"}}}}
	reader := mysqlAuthReader{queryer: tx}
	credential, err := reader.FindPasswordCredentialByNormalizedContact(t.Context(), authn.NormalizedContact{Kind: authn.ContactEmail, Value: "legacy@example.com"})
	if err != nil || credential.User.ID != "legacy" {
		t.Fatalf("credential=%+v err=%v", credential, err)
	}
	if got := tx.args[0]; len(got) != 2 || got[0] != "legacy@example.com" || got[1] != "legacy@example.com" {
		t.Fatalf("lookup args=%v", got)
	}
}

func TestAuthMySQLMapsDisabledSentinelToNoPasswordCredential(t *testing.T) {
	now := time.Now().UTC()
	tx := &authTestTx{rows: map[string]authTestRow{"normalized_email IS NULL": {values: []any{"u", "YK", "active", now, now, disabledPasswordHash}}}}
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
