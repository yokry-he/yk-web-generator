package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/go-sql-driver/mysql"
)

// Theme Studio 存储层的稳定 sentinel；HTTP 层据此映射状态码，调用方不应解析错误文本。
var (
	ErrThemeNotFound        = errors.New("theme_not_found")
	ErrThemeVersionConflict = errors.New("theme_version_conflict")
	ErrThemePersistence     = errors.New("theme_persistence_failed")
)

// Theme 是 themes 表的完整行模型；Tokens 保存原始 theme/v2 JSON 文档。
type Theme struct {
	ID                 string
	OwnerID            string
	Name               string
	Description        string
	Mode               string
	Visibility         string
	Type               string
	Tags               []string
	Tokens             json.RawMessage
	ComponentLibraries []string
	SeedColor          string
	Version            int
	ParentID           string
	CreatedAt          time.Time
	UpdatedAt          time.Time
}

// ThemeVersion 是 theme_versions 表的不可变快照行。
type ThemeVersion struct {
	ID        string
	ThemeID   string
	Version   int
	Tokens    json.RawMessage
	CreatedBy string
	CreatedAt time.Time
}

// Theme 列表作用域；未知值按 ThemeScopeAll 处理。
const (
	ThemeScopeAll     = "all"
	ThemeScopeMine    = "mine"
	ThemeScopeBuiltin = "builtin"
)

// ThemeFilter 描述 List 的可见性边界。OwnerID 为调用者身份：
// all 返回 public 内置/公开主题加调用者本人的 private 主题。
type ThemeFilter struct {
	OwnerID string
	Scope   string
}

// ThemeStore 是 Theme Studio 的存储契约（docs/theme-studio-p0-plan.md 第 3 节）。
// Update 使用 version 乐观锁：WHERE version 匹配才生效，冲突返回 ErrThemeVersionConflict。
type ThemeStore interface {
	List(ctx context.Context, filter ThemeFilter) ([]Theme, error)
	Get(ctx context.Context, id string) (Theme, error)
	Create(ctx context.Context, theme Theme) (Theme, error)
	Update(ctx context.Context, theme Theme, updatedBy string) (Theme, error)
	Delete(ctx context.Context, id string) error
	ListVersions(ctx context.Context, themeID string) ([]ThemeVersion, error)
	AppendVersion(ctx context.Context, version ThemeVersion) error
}

// MySQLThemeStore 是 ThemeStore 的 MySQL 8 实现，组织方式仿 MySQLAuthRepository。
type MySQLThemeStore struct {
	db  *sql.DB
	now func() time.Time
}

func NewMySQLThemeStore(db *sql.DB) (*MySQLThemeStore, error) {
	if db == nil {
		return nil, errors.New("theme database is not configured")
	}
	return &MySQLThemeStore{db: db, now: func() time.Time { return time.Now().UTC() }}, nil
}

const themeColumns = "id, owner_id, name, description, mode, visibility, type, tags, tokens, component_libraries, seed_color, version, parent_id, created_at, updated_at"

func (s *MySQLThemeStore) List(ctx context.Context, filter ThemeFilter) ([]Theme, error) {
	where := "WHERE visibility = 'public' OR owner_id = ?"
	args := []any{filter.OwnerID}
	switch filter.Scope {
	case ThemeScopeMine:
		where = "WHERE owner_id = ?"
	case ThemeScopeBuiltin:
		where = "WHERE type = 'built-in'"
		args = nil
	}
	rows, err := s.db.QueryContext(ctx, "SELECT "+themeColumns+" FROM themes "+where+" ORDER BY (type = 'built-in') DESC, created_at ASC, id ASC", args...)
	if err != nil {
		return nil, themePersistenceError("list themes", err)
	}
	defer rows.Close()
	themes := []Theme{}
	for rows.Next() {
		theme, err := scanTheme(rows)
		if err != nil {
			return nil, themePersistenceError("scan theme", err)
		}
		themes = append(themes, theme)
	}
	if err := rows.Err(); err != nil {
		return nil, themePersistenceError("iterate themes", err)
	}
	return themes, nil
}

func (s *MySQLThemeStore) Get(ctx context.Context, id string) (Theme, error) {
	theme, err := scanTheme(s.db.QueryRowContext(ctx, "SELECT "+themeColumns+" FROM themes WHERE id = ?", id))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Theme{}, fmt.Errorf("get theme %s: %w", id, ErrThemeNotFound)
		}
		return Theme{}, themePersistenceError("get theme", err)
	}
	return theme, nil
}

// Create 写入新主题，并在同一事务中把 version 1 快照写入 theme_versions，
// 使版本历史从创建起完整。重复的显式 ID 映射为 ErrThemeVersionConflict。
func (s *MySQLThemeStore) Create(ctx context.Context, theme Theme) (Theme, error) {
	if theme.Version <= 0 {
		theme.Version = 1
	}
	now := s.clock()()
	theme.CreatedAt, theme.UpdatedAt = now, now
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Theme{}, themePersistenceError("begin create theme transaction", err)
	}
	defer func() { _ = tx.Rollback() }()
	tags, libraries, err := encodeThemeJSONFields(theme.Tags, theme.ComponentLibraries)
	if err != nil {
		return Theme{}, err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO themes (`+themeColumns+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		theme.ID, theme.OwnerID, theme.Name, theme.Description, theme.Mode, theme.Visibility, theme.Type, tags, theme.Tokens, libraries, theme.SeedColor, theme.Version, theme.ParentID, theme.CreatedAt, theme.UpdatedAt)
	if err != nil {
		return Theme{}, themeWriteError("create theme", err)
	}
	if err := appendThemeVersion(ctx, tx, ThemeVersion{ID: NewThemeVersionID(), ThemeID: theme.ID, Version: theme.Version, Tokens: theme.Tokens, CreatedBy: theme.OwnerID, CreatedAt: now}); err != nil {
		return Theme{}, err
	}
	if err := tx.Commit(); err != nil {
		return Theme{}, themePersistenceError("commit create theme transaction", err)
	}
	return theme, nil
}

// Update 以 theme.Version 为期望值做乐观锁更新；成功时 version 递增 1，
// 并在同一事务把新快照写入 theme_versions（created_by 取 updatedBy）。
// owner_id、type、parent_id、created_at 不可通过本方法改写。
func (s *MySQLThemeStore) Update(ctx context.Context, theme Theme, updatedBy string) (Theme, error) {
	if theme.Version <= 0 {
		return Theme{}, fmt.Errorf("update theme %s: expected version must be positive: %w", theme.ID, ErrThemeVersionConflict)
	}
	now := s.clock()()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Theme{}, themePersistenceError("begin update theme transaction", err)
	}
	defer func() { _ = tx.Rollback() }()
	tags, libraries, err := encodeThemeJSONFields(theme.Tags, theme.ComponentLibraries)
	if err != nil {
		return Theme{}, err
	}
	result, err := tx.ExecContext(ctx, `UPDATE themes SET name = ?, description = ?, mode = ?, visibility = ?, tags = ?, tokens = ?, component_libraries = ?, seed_color = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?`,
		theme.Name, theme.Description, theme.Mode, theme.Visibility, tags, theme.Tokens, libraries, theme.SeedColor, now, theme.ID, theme.Version)
	if err != nil {
		return Theme{}, themeWriteError("update theme", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return Theme{}, themePersistenceError("read theme update count", err)
	}
	if affected != 1 {
		var exists int
		if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM themes WHERE id = ?", theme.ID).Scan(&exists); err != nil {
			return Theme{}, themePersistenceError("check theme existence after update miss", err)
		}
		if exists == 0 {
			return Theme{}, fmt.Errorf("update theme %s: %w", theme.ID, ErrThemeNotFound)
		}
		return Theme{}, fmt.Errorf("update theme %s at version %d: %w", theme.ID, theme.Version, ErrThemeVersionConflict)
	}
	newVersion := theme.Version + 1
	if err := appendThemeVersion(ctx, tx, ThemeVersion{ID: NewThemeVersionID(), ThemeID: theme.ID, Version: newVersion, Tokens: theme.Tokens, CreatedBy: updatedBy, CreatedAt: now}); err != nil {
		return Theme{}, err
	}
	if err := tx.Commit(); err != nil {
		return Theme{}, themePersistenceError("commit update theme transaction", err)
	}
	theme.Version = newVersion
	theme.UpdatedAt = now
	return theme, nil
}

// Delete 删除主题并在同一事务清理其全部版本快照（theme_versions 无外键，
// 由存储层保证不留孤儿行）。
func (s *MySQLThemeStore) Delete(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return themePersistenceError("begin delete theme transaction", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, "DELETE FROM theme_versions WHERE theme_id = ?", id); err != nil {
		return themePersistenceError("delete theme versions", err)
	}
	result, err := tx.ExecContext(ctx, "DELETE FROM themes WHERE id = ?", id)
	if err != nil {
		return themePersistenceError("delete theme", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return themePersistenceError("read theme delete count", err)
	}
	if affected != 1 {
		return fmt.Errorf("delete theme %s: %w", id, ErrThemeNotFound)
	}
	if err := tx.Commit(); err != nil {
		return themePersistenceError("commit delete theme transaction", err)
	}
	return nil
}

func (s *MySQLThemeStore) ListVersions(ctx context.Context, themeID string) ([]ThemeVersion, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT id, theme_id, version, tokens, created_by, created_at FROM theme_versions WHERE theme_id = ? ORDER BY version DESC", themeID)
	if err != nil {
		return nil, themePersistenceError("list theme versions", err)
	}
	defer rows.Close()
	versions := []ThemeVersion{}
	for rows.Next() {
		var version ThemeVersion
		if err := rows.Scan(&version.ID, &version.ThemeID, &version.Version, &version.Tokens, &version.CreatedBy, &version.CreatedAt); err != nil {
			return nil, themePersistenceError("scan theme version", err)
		}
		versions = append(versions, version)
	}
	if err := rows.Err(); err != nil {
		return nil, themePersistenceError("iterate theme versions", err)
	}
	return versions, nil
}

// AppendVersion 追加一条不可变版本快照；(theme_id, version) 重复映射为
// ErrThemeVersionConflict，防止并发写入产生分叉历史。
func (s *MySQLThemeStore) AppendVersion(ctx context.Context, version ThemeVersion) error {
	if version.ID == "" {
		version.ID = NewThemeVersionID()
	}
	if version.CreatedAt.IsZero() {
		version.CreatedAt = s.clock()()
	}
	if err := appendThemeVersion(ctx, s.db, version); err != nil {
		return err
	}
	return nil
}

func (s *MySQLThemeStore) clock() func() time.Time {
	if s.now != nil {
		return func() time.Time { return s.now().UTC().Truncate(time.Microsecond) }
	}
	return func() time.Time { return time.Now().UTC().Truncate(time.Microsecond) }
}

type themeExecutor interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func appendThemeVersion(ctx context.Context, exec themeExecutor, version ThemeVersion) error {
	_, err := exec.ExecContext(ctx, "INSERT INTO theme_versions (id, theme_id, version, tokens, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)",
		version.ID, version.ThemeID, version.Version, version.Tokens, version.CreatedBy, version.CreatedAt)
	return themeWriteError("append theme version", err)
}

// NewThemeVersionID 生成 theme_versions 主键（thv- 前缀 + 24 字节随机十六进制）。
func NewThemeVersionID() string {
	buffer := make([]byte, 24)
	if _, err := rand.Read(buffer); err != nil {
		return "thv-" + hex.EncodeToString(make([]byte, 24))
	}
	return "thv-" + hex.EncodeToString(buffer)
}

type themeScanner interface{ Scan(...any) error }

func scanTheme(scanner themeScanner) (Theme, error) {
	var theme Theme
	var tags, libraries []byte
	if err := scanner.Scan(&theme.ID, &theme.OwnerID, &theme.Name, &theme.Description, &theme.Mode, &theme.Visibility, &theme.Type, &tags, &theme.Tokens, &libraries, &theme.SeedColor, &theme.Version, &theme.ParentID, &theme.CreatedAt, &theme.UpdatedAt); err != nil {
		return Theme{}, err
	}
	if err := json.Unmarshal(tags, &theme.Tags); err != nil {
		return Theme{}, fmt.Errorf("decode theme tags: %w", err)
	}
	if err := json.Unmarshal(libraries, &theme.ComponentLibraries); err != nil {
		return Theme{}, fmt.Errorf("decode theme component libraries: %w", err)
	}
	if theme.Tags == nil {
		theme.Tags = []string{}
	}
	if theme.ComponentLibraries == nil {
		theme.ComponentLibraries = []string{}
	}
	return theme, nil
}

func encodeThemeJSONFields(tags, libraries []string) (string, string, error) {
	if tags == nil {
		tags = []string{}
	}
	if libraries == nil {
		libraries = []string{}
	}
	encodedTags, err := json.Marshal(tags)
	if err != nil {
		return "", "", fmt.Errorf("encode theme tags: %w", errors.Join(ErrThemePersistence, err))
	}
	encodedLibraries, err := json.Marshal(libraries)
	if err != nil {
		return "", "", fmt.Errorf("encode theme component libraries: %w", errors.Join(ErrThemePersistence, err))
	}
	return string(encodedTags), string(encodedLibraries), nil
}

func themePersistenceError(operation string, err error) error {
	return fmt.Errorf("%s: %w", operation, errors.Join(ErrThemePersistence, err))
}

func themeWriteError(operation string, err error) error {
	if err == nil {
		return nil
	}
	var mysqlError *mysql.MySQLError
	if errors.As(err, &mysqlError) && mysqlError.Number == 1062 {
		return fmt.Errorf("%s: %w", operation, errors.Join(ErrThemeVersionConflict, err))
	}
	return themePersistenceError(operation, err)
}

var _ ThemeStore = (*MySQLThemeStore)(nil)
