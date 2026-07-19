package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"yk-web-generator/backend/internal/generator"
)

// builtInThemeOwner 是平台内置主题的属主约定；与迁移 006 表注释一致。
const builtInThemeOwner = "system"

// EnsureBuiltInThemes 幂等写入内置主题目录（mist/sage/sky/rose/sand）：
// token 取自 generator 的内置目录并映射为 theme/v2 文档，统一以
// owner_id='system'、type='built-in'、visibility='public' 入库。
// 服务端在持久化开启的启动路径调用；重复执行只刷新内置内容，不产生重复行。
func EnsureBuiltInThemes(ctx context.Context, db *sql.DB) error {
	if db == nil {
		return fmt.Errorf("ensure built-in themes: %w", errors.Join(ErrThemePersistence, errors.New("database is required")))
	}
	catalog := generator.BuiltInThemeCatalog()
	if len(catalog) == 0 {
		return fmt.Errorf("ensure built-in themes: %w", errors.Join(ErrThemePersistence, errors.New("built-in theme catalog is empty")))
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin built-in theme seed transaction: %w", errors.Join(ErrThemePersistence, err))
	}
	defer func() { _ = tx.Rollback() }()
	for _, option := range catalog {
		tokens, err := generator.ThemeV2DocumentFromV1Tokens(option.Tokens)
		if err != nil {
			return fmt.Errorf("encode built-in theme %s tokens: %w", option.ID, errors.Join(ErrThemePersistence, err))
		}
		// 内置目录是发布产物的一部分；任何契约回归（含 WCAG 对比度）都应在启动时 fail fast。
		if _, err := generator.ValidateThemeV2Document(tokens); err != nil {
			return fmt.Errorf("validate built-in theme %s: %w", option.ID, errors.Join(ErrThemePersistence, err))
		}
		tags, err := encodeThemeStringSlice(option.Tags)
		if err != nil {
			return fmt.Errorf("encode built-in theme %s tags: %w", option.ID, errors.Join(ErrThemePersistence, err))
		}
		libraries, err := encodeThemeStringSlice(option.ComponentLibraries)
		if err != nil {
			return fmt.Errorf("encode built-in theme %s component libraries: %w", option.ID, errors.Join(ErrThemePersistence, err))
		}
		seedColor := option.Tokens["accent"]
		_, err = tx.ExecContext(ctx, `INSERT INTO themes (id, owner_id, name, description, mode, visibility, type, tags, tokens, component_libraries, seed_color, version, parent_id, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, 'public', 'built-in', ?, ?, ?, ?, 1, '', ?, ?)
			ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), mode = VALUES(mode), visibility = VALUES(visibility), type = VALUES(type), tags = VALUES(tags), tokens = VALUES(tokens), component_libraries = VALUES(component_libraries), seed_color = VALUES(seed_color), updated_at = VALUES(updated_at)`,
			option.ID, builtInThemeOwner, option.Label, option.Description, option.Mode, tags, tokens, libraries, seedColor, now, now)
		if err != nil {
			return fmt.Errorf("seed built-in theme %s: %w", option.ID, errors.Join(ErrThemePersistence, err))
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit built-in theme seed transaction: %w", errors.Join(ErrThemePersistence, err))
	}
	return nil
}

// encodeThemeStringSlice 把标签类切片编码为 JSON 数组；空值统一为 []，避免 NULL。
func encodeThemeStringSlice(values []string) (string, error) {
	if values == nil {
		values = []string{}
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}
