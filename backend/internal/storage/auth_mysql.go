package storage

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"yk-web-generator/backend/internal/authn"
)

var ErrAuthPersistence = errors.New("authentication persistence failed")

type MySQLAuthRepository struct {
	db      *sql.DB
	beginTx func(context.Context) (authTransaction, error)
}

func NewMySQLAuthRepository(db *sql.DB) (*MySQLAuthRepository, error) {
	if db == nil {
		return nil, errors.New("authentication database is not configured")
	}
	return &MySQLAuthRepository{db: db, beginTx: func(ctx context.Context) (authTransaction, error) {
		tx, err := db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
		if err != nil {
			return nil, err
		}
		return mysqlAuthTransaction{Tx: tx}, nil
	}}, nil
}

func (r *MySQLAuthRepository) reader() mysqlAuthReader {
	return mysqlAuthReader{queryer: mysqlAuthDB{DB: r.db}}
}

func (r *MySQLAuthRepository) WithinTransaction(ctx context.Context, fn func(authn.RepositoryStore) error) (returnErr error) {
	if fn == nil {
		return errors.New("authentication transaction callback is nil")
	}
	tx, err := r.beginTx(ctx)
	if err != nil {
		return authStorageError("begin transaction", err)
	}
	lease := newAuthQueryLease(tx)
	store := &mysqlAuthStore{mysqlAuthReader: mysqlAuthReader{queryer: lease}}
	defer func() {
		lease.close()
		panicValue := recover()
		rollbackErr := tx.Rollback()
		if rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
			returnErr = errors.Join(returnErr, authStorageError("rollback transaction", rollbackErr))
		}
		if panicValue != nil {
			panic(panicValue)
		}
	}()
	if err := fn(store); err != nil {
		return err
	}
	lease.close()
	if err := tx.Commit(); err != nil {
		return authStorageError("commit transaction", err)
	}
	return nil
}

func (r *MySQLAuthRepository) FindUserByID(ctx context.Context, id string) (authn.User, error) {
	return r.reader().FindUserByID(ctx, id)
}
func (r *MySQLAuthRepository) FindUserByNormalizedContact(ctx context.Context, contact authn.NormalizedContact) (authn.User, error) {
	return r.reader().FindUserByNormalizedContact(ctx, contact)
}
func (r *MySQLAuthRepository) FindPasswordCredentialByNormalizedContact(ctx context.Context, contact authn.NormalizedContact) (authn.PasswordCredential, error) {
	return r.reader().FindPasswordCredentialByNormalizedContact(ctx, contact)
}
func (r *MySQLAuthRepository) FindIdentity(ctx context.Context, provider authn.IdentityProvider, subject string) (authn.Identity, error) {
	return r.reader().FindIdentity(ctx, provider, subject)
}
func (r *MySQLAuthRepository) FindSessionByTokenHash(ctx context.Context, hash string) (authn.Session, error) {
	return r.reader().FindSessionByTokenHash(ctx, hash)
}
func (r *MySQLAuthRepository) RoleForUser(ctx context.Context, id string) (authn.RoleSnapshot, []authn.PermissionSnapshot, error) {
	return r.reader().RoleForUser(ctx, id)
}
func (r *MySQLAuthRepository) PublishedBrand(ctx context.Context) (*authn.BrandConfig, error) {
	return r.reader().PublishedBrand(ctx)
}

type authSQLQueryer interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
	QueryContext(context.Context, string, ...any) (authRows, error)
	QueryRowContext(context.Context, string, ...any) authRowScanner
}

type authRows interface {
	Next() bool
	Scan(...any) error
	Err() error
	Close() error
}
type authTransaction interface {
	authSQLQueryer
	Commit() error
	Rollback() error
}
type authQueryLease struct {
	queryer authSQLQueryer
	active  atomic.Bool
	mu      sync.RWMutex
}

func newAuthQueryLease(queryer authSQLQueryer) *authQueryLease {
	lease := &authQueryLease{queryer: queryer}
	lease.active.Store(true)
	return lease
}
func (l *authQueryLease) close() { l.active.Store(false); l.mu.Lock(); l.mu.Unlock() }
func (l *authQueryLease) enter() error {
	l.mu.RLock()
	if !l.active.Load() {
		l.mu.RUnlock()
		return errors.Join(authn.ErrPersistence, ErrAuthPersistence, errors.New("authentication transaction store lease expired"))
	}
	return nil
}
func (l *authQueryLease) leave() { l.mu.RUnlock() }
func (l *authQueryLease) ExecContext(ctx context.Context, q string, args ...any) (sql.Result, error) {
	if err := l.enter(); err != nil {
		return nil, err
	}
	defer l.leave()
	return l.queryer.ExecContext(ctx, q, args...)
}
func (l *authQueryLease) QueryContext(ctx context.Context, q string, args ...any) (authRows, error) {
	if err := l.enter(); err != nil {
		return nil, err
	}
	defer l.leave()
	return l.queryer.QueryContext(ctx, q, args...)
}
func (l *authQueryLease) QueryRowContext(ctx context.Context, q string, args ...any) authRowScanner {
	if err := l.enter(); err != nil {
		return authErrorRow{err}
	}
	defer l.leave()
	return l.queryer.QueryRowContext(ctx, q, args...)
}

type authErrorRow struct{ err error }

func (r authErrorRow) Scan(...any) error { return r.err }

type mysqlAuthDB struct{ *sql.DB }

func (q mysqlAuthDB) QueryContext(ctx context.Context, query string, args ...any) (authRows, error) {
	return q.DB.QueryContext(ctx, query, args...)
}
func (q mysqlAuthDB) QueryRowContext(ctx context.Context, query string, args ...any) authRowScanner {
	return q.DB.QueryRowContext(ctx, query, args...)
}

type mysqlAuthTransaction struct{ *sql.Tx }

func (q mysqlAuthTransaction) QueryContext(ctx context.Context, query string, args ...any) (authRows, error) {
	return q.Tx.QueryContext(ctx, query, args...)
}
func (q mysqlAuthTransaction) QueryRowContext(ctx context.Context, query string, args ...any) authRowScanner {
	return q.Tx.QueryRowContext(ctx, query, args...)
}

type mysqlAuthReader struct{ queryer authSQLQueryer }

var authQueries = map[string]string{
	"find_user_id":        `SELECT id, display_name, status, created_at, updated_at FROM yk_users WHERE id = ?`,
	"find_user_email":     `SELECT id, display_name, status, created_at, updated_at FROM yk_users WHERE normalized_email = ? OR (normalized_email IS NULL AND LOWER(email) COLLATE utf8mb4_0900_ai_ci = LOWER(?) COLLATE utf8mb4_0900_ai_ci) ORDER BY (normalized_email IS NULL) ASC LIMIT 1`,
	"find_user_phone":     `SELECT id, display_name, status, created_at, updated_at FROM yk_users WHERE normalized_phone = ?`,
	"find_password_email": `SELECT id, display_name, status, created_at, updated_at, password_hash FROM yk_users WHERE normalized_email = ? OR (normalized_email IS NULL AND LOWER(email) COLLATE utf8mb4_0900_ai_ci = LOWER(?) COLLATE utf8mb4_0900_ai_ci) ORDER BY (normalized_email IS NULL) ASC LIMIT 1`,
	"find_password_phone": `SELECT id, display_name, status, created_at, updated_at, password_hash FROM yk_users WHERE normalized_phone = ?`,
	"find_identity":       `SELECT id, user_id, provider, provider_subject, normalized_email, normalized_phone, verified, verified_at, profile_summary_json, created_at, updated_at FROM yk_auth_identities WHERE provider = ? AND provider_subject = ?`,
	"find_session":        `SELECT id, user_id, token_hash, csrf_hash, status, created_at, last_seen_at, expires_at, absolute_expires_at, rotated_from_session_id, rotated_at, revoked_at, revocation_reason, client_ip_hash, device_id_hash, user_agent_summary FROM yk_sessions WHERE token_hash = ?`,
	"session_lock":        `SELECT id, user_id, token_hash, csrf_hash, status, created_at, last_seen_at, expires_at, absolute_expires_at, rotated_from_session_id, rotated_at, revoked_at, revocation_reason, client_ip_hash, device_id_hash, user_agent_summary FROM yk_sessions WHERE token_hash = ? FOR UPDATE`,
	"role":                `SELECT r.id, r.name, r.permission_codes_json FROM yk_users u JOIN yk_roles r ON r.id = u.role_id WHERE u.id = ?`,
	"password_gate":       `SELECT password_hash, status FROM yk_users WHERE id = ? FOR UPDATE`,
	"create_session":      `INSERT INTO yk_sessions (id, user_id, token_hash, csrf_hash, status, expires_at, absolute_expires_at, last_seen_at, created_at, rotated_from_session_id, rotated_at, revoked_at, revocation_reason, client_ip_hash, device_id_hash, user_agent_summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	"challenge_lock":      `SELECT id, purpose, provider, target_digest, secret_hash, state_hash, pkce_verifier_hash, expected_redirect, max_attempts, attempts, expires_at, consumed_at, created_at FROM yk_auth_challenges WHERE id = ? FOR UPDATE`,
}

func authMySQLQueries() map[string]string {
	copy := make(map[string]string, len(authQueries))
	for key, query := range authQueries {
		copy[key] = query
	}
	return copy
}

func (r mysqlAuthReader) FindUserByID(ctx context.Context, id string) (authn.User, error) {
	return scanAuthUser(r.queryer.QueryRowContext(ctx, authQueries["find_user_id"], id))
}

func (r mysqlAuthReader) FindUserByNormalizedContact(ctx context.Context, contact authn.NormalizedContact) (authn.User, error) {
	query, args, err := contactQuery(contact, authQueries["find_user_email"], authQueries["find_user_phone"])
	if err != nil {
		return authn.User{}, err
	}
	return scanAuthUser(r.queryer.QueryRowContext(ctx, query, args...))
}

func (r mysqlAuthReader) FindPasswordCredentialByNormalizedContact(ctx context.Context, contact authn.NormalizedContact) (authn.PasswordCredential, error) {
	query, args, err := contactQuery(contact, authQueries["find_password_email"], authQueries["find_password_phone"])
	if err != nil {
		return authn.PasswordCredential{}, authn.ErrInvalidCredentials
	}
	var user authn.User
	var created, updated sql.NullTime
	var hash sql.NullString
	err = r.queryer.QueryRowContext(ctx, query, args...).Scan(&user.ID, &user.DisplayName, &user.Status, &created, &updated, &hash)
	if errors.Is(err, sql.ErrNoRows) {
		return authn.PasswordCredential{}, authn.ErrNotFound
	}
	if err != nil {
		return authn.PasswordCredential{}, authStorageError("find password credential", err)
	}
	user.CreatedAt, user.UpdatedAt = created.Time, updated.Time
	if hash.String == disabledPasswordHash {
		hash.String = ""
	}
	return authn.PasswordCredential{User: user, PasswordHash: hash.String}, nil
}

func (r mysqlAuthReader) FindIdentity(ctx context.Context, provider authn.IdentityProvider, subject string) (authn.Identity, error) {
	var identity authn.Identity
	var email, phone, profile sql.NullString
	var verified bool
	var verifiedAt sql.NullTime
	err := r.queryer.QueryRowContext(ctx, authQueries["find_identity"], provider, subject).Scan(&identity.ID, &identity.UserID, &identity.Provider, &identity.ProviderSubject, &email, &phone, &verified, &verifiedAt, &profile, &identity.CreatedAt, &identity.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return authn.Identity{}, authn.ErrInvalidCredentials
	}
	if err != nil {
		return authn.Identity{}, authStorageError("find identity", err)
	}
	identity.NormalizedEmail, identity.NormalizedPhone = email.String, phone.String
	if profile.Valid {
		if len(profile.String) > 4096 {
			return authn.Identity{}, authStorageError("decode identity profile", errors.New("profile summary exceeds limit"))
		}
		decoder := json.NewDecoder(bytes.NewReader([]byte(profile.String)))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&identity.Profile); err != nil {
			return authn.Identity{}, authStorageError("decode identity profile", err)
		}
		if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
			return authn.Identity{}, authStorageError("decode identity profile", errors.New("multiple JSON values"))
		}
	}
	if err := validateProviderProfile(identity.Profile); err != nil {
		return authn.Identity{}, authStorageError("validate identity profile", err)
	}
	if verified && verifiedAt.Valid {
		if email.Valid {
			value := verifiedAt.Time
			identity.EmailVerifiedAt = &value
		}
		if phone.Valid {
			value := verifiedAt.Time
			identity.PhoneVerifiedAt = &value
		}
	}
	if !identity.Provider.Valid() || identity.ID == "" || identity.UserID == "" || identity.ProviderSubject == "" || identity.CreatedAt.IsZero() || identity.UpdatedAt.IsZero() || verified != verifiedAt.Valid {
		return authn.Identity{}, authStorageError("validate identity row", errors.New("corrupt identity row"))
	}
	return identity, nil
}

func (r mysqlAuthReader) FindSessionByTokenHash(ctx context.Context, hash string) (authn.Session, error) {
	return scanAuthSession(r.queryer.QueryRowContext(ctx, authQueries["find_session"], hash))
}

func (r mysqlAuthReader) RoleForUser(ctx context.Context, userID string) (authn.RoleSnapshot, []authn.PermissionSnapshot, error) {
	var role authn.RoleSnapshot
	var raw []byte
	if err := r.queryer.QueryRowContext(ctx, authQueries["role"], userID).Scan(&role.ID, &role.Name, &raw); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return authn.RoleSnapshot{}, nil, authn.ErrUnauthorized
		}
		return authn.RoleSnapshot{}, nil, authStorageError("find user role", err)
	}
	var codes []string
	if err := json.Unmarshal(raw, &codes); err != nil {
		return authn.RoleSnapshot{}, nil, authStorageError("decode role permissions", err)
	}
	permissions := make([]authn.PermissionSnapshot, len(codes))
	seen := make(map[string]struct{}, len(codes))
	for i, code := range codes {
		if !validPermissionCode(code) {
			return authn.RoleSnapshot{}, nil, authStorageError("validate role permissions", errors.New("empty permission code"))
		}
		if _, exists := seen[code]; exists {
			return authn.RoleSnapshot{}, nil, authStorageError("validate role permissions", errors.New("duplicate permission code"))
		}
		seen[code] = struct{}{}
		permissions[i] = authn.PermissionSnapshot{Code: code}
	}
	if role.ID == "" || role.Name == "" {
		return authn.RoleSnapshot{}, nil, authStorageError("validate role row", errors.New("corrupt role row"))
	}
	return role, permissions, nil
}

func (r mysqlAuthReader) PublishedBrand(ctx context.Context) (*authn.BrandConfig, error) {
	var configID string
	var raw []byte
	err := r.queryer.QueryRowContext(ctx, `SELECT id, config_json FROM yk_auth_brand_configs WHERE status = 'published' ORDER BY version DESC LIMIT 1`).Scan(&configID, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, authStorageError("find published brand", err)
	}
	var config authn.BrandConfig
	if err := json.Unmarshal(raw, &config); err != nil {
		return nil, authStorageError("decode published brand", err)
	}
	rows, err := r.queryer.QueryContext(ctx, `SELECT ref.purpose, asset.id, asset.visibility, asset.purpose, asset.safety_scan_status, asset.status FROM yk_auth_brand_asset_references ref JOIN yk_media_assets asset ON asset.id = ref.asset_id WHERE ref.config_id = ?`, configID)
	if err != nil {
		return nil, authStorageError("find published brand assets", err)
	}
	defer rows.Close()
	config.AssetCatalog = make(map[string]authn.BrandAsset)
	for rows.Next() {
		var slot authn.BrandAssetSlot
		var asset authn.BrandAsset
		var purpose, safety, status sql.NullString
		if err := rows.Scan(&slot, &asset.ID, &asset.Visibility, &purpose, &safety, &status); err != nil {
			return nil, authStorageError("scan published brand asset", err)
		}
		asset.Source = authn.BrandAssetSourceUpload
		asset.Purpose = authn.BrandAssetPurpose(purpose.String)
		asset.Approved = safety.String == "approved"
		asset.Safe = asset.Approved && status.String == "ready"
		switch slot {
		case authn.BrandAssetSlotLogo, authn.BrandAssetSlotLogoDark:
			asset.Kind = authn.BrandAssetKindLogo
		case authn.BrandAssetSlotFavicon:
			asset.Kind = authn.BrandAssetKindFavicon
		default:
			asset.Kind = authn.BrandAssetKindBackground
		}
		config.AssetCatalog[asset.ID] = asset
	}
	if err := rows.Err(); err != nil {
		return nil, authStorageError("iterate published brand assets", err)
	}
	return &config, nil
}

type mysqlAuthStore struct{ mysqlAuthReader }

const disabledPasswordHash = "!disabled-password-login-v1!"

func (s *mysqlAuthStore) CreateUser(ctx context.Context, user authn.User) error {
	placeholderDigest := sha256.Sum256([]byte(user.ID))
	// The reserved .invalid TLD cannot receive mail. The full digest keeps the
	// NOT NULL/UNIQUE legacy column deterministic without exposing the user ID.
	legacyPlaceholder := "unbound+" + hex.EncodeToString(placeholderDigest[:]) + "@auth.invalid"
	_, err := s.queryer.ExecContext(ctx, `INSERT INTO yk_users (id, email, password_hash, role_id, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, user.ID, legacyPlaceholder, disabledPasswordHash, "basic-creator", user.DisplayName, user.Status, user.CreatedAt, user.UpdatedAt)
	return authExecError("create user", err)
}
func (s *mysqlAuthStore) CreateIdentity(ctx context.Context, identity authn.Identity) error {
	verifiedAt := identity.EmailVerifiedAt
	if verifiedAt == nil {
		verifiedAt = identity.PhoneVerifiedAt
	}
	verified := verifiedAt != nil
	if !identity.Provider.Valid() || identity.ID == "" || identity.UserID == "" || identity.ProviderSubject == "" || identity.CreatedAt.IsZero() || identity.UpdatedAt.IsZero() {
		return errors.Join(authn.ErrPersistence, errors.New("invalid identity persistence value"))
	}
	var profileJSON any
	if identity.Profile != (authn.ProviderProfileSummary{}) {
		if err := validateProviderProfile(identity.Profile); err != nil {
			return authStorageError("validate identity profile", err)
		}
		encoded, err := json.Marshal(identity.Profile)
		if err != nil {
			return authStorageError("encode identity profile", err)
		}
		profileJSON = encoded
	}
	_, err := s.queryer.ExecContext(ctx, `INSERT INTO yk_auth_identities (id,user_id,provider,provider_subject,normalized_email,normalized_phone,verified,verified_at,profile_summary_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`, identity.ID, identity.UserID, identity.Provider, identity.ProviderSubject, nullString(identity.NormalizedEmail), nullString(identity.NormalizedPhone), verified, verifiedAt, profileJSON, identity.CreatedAt, identity.UpdatedAt)
	return authExecError("create identity", err)
}
func (s *mysqlAuthStore) PasswordCredentialIsCurrentForUpdate(ctx context.Context, userID, expected string) (bool, bool, error) {
	var current sql.NullString
	var status authn.UserStatus
	if err := s.queryer.QueryRowContext(ctx, authQueries["password_gate"], userID).Scan(&current, &status); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return false, false, nil
		}
		return false, false, authStorageError("lock password credential", err)
	}
	return current.Valid && subtle.ConstantTimeCompare([]byte(current.String), []byte(expected)) == 1, status == authn.UserStatusActive, nil
}
func (s *mysqlAuthStore) CompareAndSwapPasswordHash(ctx context.Context, userID, expected, replacement string, changedAt time.Time) (bool, error) {
	result, err := s.queryer.ExecContext(ctx, `UPDATE yk_users SET password_hash=?, password_hash_algorithm='argon2id', password_hash_parameters_json=JSON_OBJECT('encoding','phc'), password_changed_at=?, updated_at=? WHERE id=? AND password_hash=?`, replacement, changedAt, changedAt, userID, expected)
	if err != nil {
		return false, authStorageError("replace current password hash", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return false, authStorageError("read password replacement result", err)
	}
	return affected == 1, nil
}
func (s *mysqlAuthStore) ReplacePasswordHash(ctx context.Context, userID, replacement string, changedAt time.Time) error {
	result, err := s.queryer.ExecContext(ctx, `UPDATE yk_users SET password_hash=?, password_hash_algorithm='argon2id', password_hash_parameters_json=JSON_OBJECT('encoding','phc'), password_changed_at=?, updated_at=? WHERE id=?`, replacement, changedAt, changedAt, userID)
	if err != nil {
		return authStorageError("reset password hash", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return authStorageError("read password reset result", err)
	}
	if affected != 1 {
		return authn.ErrInvalidCredentials
	}
	return nil
}
func (s *mysqlAuthStore) CreateSession(ctx context.Context, session authn.Session) error {
	_, err := s.queryer.ExecContext(ctx, authQueries["create_session"], session.ID, session.UserID, session.TokenHash, session.CSRFHash, "active", session.ExpiresAt, session.AbsoluteExpiresAt, session.LastActivityAt, session.CreatedAt, nullString(session.RotatedFromID), session.RotatedAt, session.RevokedAt, nullString(session.RevocationReason), nullString(session.ClientIPHash), nullString(session.DeviceIDHash), nullString(session.UserAgentSummary))
	return authExecError("create session", err)
}
func (s *mysqlAuthStore) FindSessionForUpdate(ctx context.Context, hash string) (authn.Session, error) {
	return scanAuthSession(s.queryer.QueryRowContext(ctx, authQueries["session_lock"], hash))
}
func (s *mysqlAuthStore) UpdateSession(ctx context.Context, session authn.Session) error {
	status := "active"
	if session.RevokedAt != nil {
		status = "revoked"
	}
	result, err := s.queryer.ExecContext(ctx, `UPDATE yk_sessions SET csrf_hash=?,status=?,expires_at=?,absolute_expires_at=?,last_seen_at=?,rotated_from_session_id=?,rotated_at=?,revoked_at=?,revocation_reason=?,client_ip_hash=?,device_id_hash=?,user_agent_summary=? WHERE id=? AND token_hash=?`, session.CSRFHash, status, session.ExpiresAt, session.AbsoluteExpiresAt, session.LastActivityAt, nullString(session.RotatedFromID), session.RotatedAt, session.RevokedAt, nullString(session.RevocationReason), nullString(session.ClientIPHash), nullString(session.DeviceIDHash), nullString(session.UserAgentSummary), session.ID, session.TokenHash)
	if err != nil {
		return authStorageError("update session", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return authStorageError("read session update result", err)
	}
	if affected != 1 {
		return authn.ErrUnauthorized
	}
	return nil
}
func (s *mysqlAuthStore) RevokeUserSessions(ctx context.Context, userID, reason string, at time.Time) error {
	_, err := s.queryer.ExecContext(ctx, `UPDATE yk_sessions SET status='revoked',revoked_at=?,revocation_reason=? WHERE user_id=? AND revoked_at IS NULL`, at, reason, userID)
	return authExecError("revoke user sessions", err)
}
func (s *mysqlAuthStore) CreateChallenge(ctx context.Context, c authn.Challenge) error {
	_, err := s.queryer.ExecContext(ctx, `INSERT INTO yk_auth_challenges (id,purpose,provider,target_digest,secret_hash,state_hash,pkce_verifier_hash,expected_redirect,max_attempts,attempts,expires_at,consumed_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, c.ID, c.Purpose, c.Provider, nullString(c.TargetDigest), nullString(c.SecretHash), nullString(c.StateHash), nullString(c.PKCEVerifierHash), nullString(c.RedirectTarget), c.MaxAttempts, c.Attempts, c.ExpiresAt, c.ConsumedAt, c.CreatedAt)
	return authExecError("create challenge", err)
}
func (s *mysqlAuthStore) FindChallengeForUpdate(ctx context.Context, id string) (authn.Challenge, error) {
	return scanAuthChallenge(s.queryer.QueryRowContext(ctx, authQueries["challenge_lock"], id))
}
func (s *mysqlAuthStore) UpdateChallenge(ctx context.Context, c authn.Challenge) error {
	result, err := s.queryer.ExecContext(ctx, `UPDATE yk_auth_challenges SET attempts=?,consumed_at=? WHERE id=?`, c.Attempts, c.ConsumedAt, c.ID)
	if err != nil {
		return authStorageError("update challenge", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return authStorageError("read challenge update result", err)
	}
	if affected != 1 {
		return authn.ErrChallengeInvalid
	}
	return nil
}

type authRowScanner interface{ Scan(...any) error }

func scanAuthUser(row authRowScanner) (authn.User, error) {
	var user authn.User
	var created, updated sql.NullTime
	err := row.Scan(&user.ID, &user.DisplayName, &user.Status, &created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return authn.User{}, authn.ErrNotFound
	}
	if err != nil {
		return authn.User{}, authStorageError("find user", err)
	}
	user.CreatedAt = created.Time
	user.UpdatedAt = updated.Time
	if user.ID == "" || (user.Status != authn.UserStatusActive && user.Status != authn.UserStatusDisabled) || user.CreatedAt.IsZero() || user.UpdatedAt.IsZero() || user.UpdatedAt.Before(user.CreatedAt) {
		return authn.User{}, authStorageError("validate user row", errors.New("corrupt user row"))
	}
	return user, nil
}
func scanAuthSession(row authRowScanner) (authn.Session, error) {
	var v authn.Session
	var status string
	var csrf, rotatedFrom, reason, ip, device, ua sql.NullString
	var created, lastSeen, expires, absolute, rotatedAt, revokedAt sql.NullTime
	err := row.Scan(&v.ID, &v.UserID, &v.TokenHash, &csrf, &status, &created, &lastSeen, &expires, &absolute, &rotatedFrom, &rotatedAt, &revokedAt, &reason, &ip, &device, &ua)
	if errors.Is(err, sql.ErrNoRows) {
		return authn.Session{}, authn.ErrNotFound
	}
	if err != nil {
		return authn.Session{}, authStorageError("find session", err)
	}
	v.CSRFHash = csrf.String
	v.CreatedAt = created.Time
	v.LastActivityAt = lastSeen.Time
	v.ExpiresAt = expires.Time
	v.AbsoluteExpiresAt = absolute.Time
	v.RotatedFromID = rotatedFrom.String
	v.RevocationReason = reason.String
	v.ClientIPHash = ip.String
	v.DeviceIDHash = device.String
	v.UserAgentSummary = ua.String
	if rotatedAt.Valid {
		v.RotatedAt = &rotatedAt.Time
	}
	if revokedAt.Valid {
		v.RevokedAt = &revokedAt.Time
	} else if status != "active" {
		// Legacy rows may carry only the baseline status marker. Fail closed even
		// when their 005 revoked_at backfill is absent.
		legacyRevoked := time.Unix(0, 0).UTC()
		v.RevokedAt = &legacyRevoked
	}
	if v.ID == "" || v.UserID == "" || len(v.TokenHash) != 64 || len(v.CSRFHash) != 64 || v.CreatedAt.IsZero() || v.LastActivityAt.IsZero() || v.ExpiresAt.IsZero() || v.AbsoluteExpiresAt.IsZero() || (status != "active" && status != "revoked") {
		return authn.Session{}, authStorageError("validate session row", errors.New("corrupt session row"))
	}
	return v, nil
}
func scanAuthChallenge(row authRowScanner) (authn.Challenge, error) {
	var c authn.Challenge
	var target, secret, state, pkce, redirect sql.NullString
	var consumed sql.NullTime
	err := row.Scan(&c.ID, &c.Purpose, &c.Provider, &target, &secret, &state, &pkce, &redirect, &c.MaxAttempts, &c.Attempts, &c.ExpiresAt, &consumed, &c.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return authn.Challenge{}, authn.ErrChallengeInvalid
	}
	if err != nil {
		return authn.Challenge{}, authStorageError("find challenge", err)
	}
	c.TargetDigest = target.String
	c.SecretHash = secret.String
	c.StateHash = state.String
	c.PKCEVerifierHash = pkce.String
	c.RedirectTarget = redirect.String
	if consumed.Valid {
		c.ConsumedAt = &consumed.Time
	}
	if c.ID == "" || !c.Purpose.Valid() || !c.Provider.Valid() || c.CreatedAt.IsZero() || c.ExpiresAt.IsZero() || c.MaxAttempts == 0 || c.Attempts > c.MaxAttempts {
		return authn.Challenge{}, authStorageError("validate challenge row", errors.New("corrupt challenge row"))
	}
	return c, nil
}
func contactQuery(contact authn.NormalizedContact, email, phone string) (string, []any, error) {
	switch contact.Kind {
	case authn.ContactEmail:
		return email, []any{contact.Value, contact.Value}, nil
	case authn.ContactPhone:
		return phone, []any{contact.Value}, nil
	default:
		return "", nil, authn.ErrInvalidCredentials
	}
}
func nullString(value string) any {
	if value == "" {
		return nil
	}
	return value
}
func validPermissionCode(code string) bool {
	if code == "" || len(code) > 120 {
		return false
	}
	for _, r := range code {
		if !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == '.' || r == ':' || r == '_' || r == '-') {
			return false
		}
	}
	return true
}
func validateProviderProfile(profile authn.ProviderProfileSummary) error {
	if !utf8.ValidString(profile.DisplayName) || len([]rune(profile.DisplayName)) > 190 || strings.IndexFunc(profile.DisplayName, unicode.IsControl) >= 0 {
		return errors.New("invalid profile display name")
	}
	if profile.AvatarURL != "" {
		if len(profile.AvatarURL) > 2048 {
			return errors.New("profile avatar URL too long")
		}
		parsed, err := url.Parse(profile.AvatarURL)
		if err != nil || parsed.User != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Hostname() == "" {
			return errors.New("invalid profile avatar URL")
		}
	}
	return nil
}
func authExecError(operation string, err error) error {
	if err == nil {
		return nil
	}
	return authStorageError(operation, err)
}
func authStorageError(operation string, err error) error {
	return fmt.Errorf("%s: %w", operation, errors.Join(authn.ErrPersistence, ErrAuthPersistence, err))
}

var _ authn.Repository = (*MySQLAuthRepository)(nil)
var _ authn.RepositoryStore = (*mysqlAuthStore)(nil)
