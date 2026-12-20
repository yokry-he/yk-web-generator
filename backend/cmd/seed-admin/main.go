// seed-admin 私有化部署引导工具：在 MySQL 认证库中创建（或重置）一个
// 平台管理员账号，使其可以通过 /api/auth/login 使用邮箱 + 密码登录。
//
// 背景：phase-3 的认证体系（backend/internal/authn）本身不提供注册端点，
// 常规账号由 OTP 验证流程自动创建；首次部署时若需要密码管理员，就需要
// 一个显式的引导入口。本工具幂等：重复执行会重置密码并恢复 active 状态。
//
// 用法：
//
//	export MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306 MYSQL_DATABASE=yk_web_generator \
//	       MYSQL_USER=yk_admin MYSQL_PASSWORD=... \
//	       PLATFORM_ADMIN_EMAIL=admin@example.local \
//	       PLATFORM_ADMIN_PASSWORD='<强密码>'
//	go run ./backend/cmd/seed-admin
//
// 安全约束：PLATFORM_ADMIN_PASSWORD 必填且无默认值；工具永不在输出中
// 打印密码或哈希；邮箱只记录规范化形式。
package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/platform"
	"yk-web-generator/backend/internal/storage"
)

const (
	adminRoleID = "platform-admin"
	userStatus  = "active"
)

func main() {
	log.SetFlags(0)
	if err := run(context.Background(), os.Getenv); err != nil {
		log.Fatalf("seed-admin: %v", err)
	}
}

func run(ctx context.Context, getenv func(string) string) error {
	email, err := normalizeAdminEmail(getenv("PLATFORM_ADMIN_EMAIL"))
	if err != nil {
		return err
	}
	displayName := strings.TrimSpace(getenv("PLATFORM_ADMIN_NAME"))
	if displayName == "" {
		displayName = "Platform Admin"
	}
	password := strings.TrimSpace(getenv("PLATFORM_ADMIN_PASSWORD"))
	if password == "" {
		return errors.New("PLATFORM_ADMIN_PASSWORD 未设置：请显式提供一个强密码（本工具不接受默认密码）")
	}
	if len(password) < 12 {
		return errors.New("PLATFORM_ADMIN_PASSWORD 长度至少 12 位")
	}

	config := storage.MySQLConfigFromEnv(getenv)
	if strings.TrimSpace(config.Password) == "" {
		return errors.New("MYSQL_PASSWORD 未设置：拒绝以空密码连接数据库")
	}
	db, err := storage.OpenMySQL(ctx, config)
	if err != nil {
		return fmt.Errorf("连接 MySQL 失败: %w", err)
	}
	defer db.Close()

	if err := requireAuthSchema(ctx, db); err != nil {
		return err
	}

	// 管理员角色（以及 OTP 流程依赖的 basic-creator 行）来自平台内置 RBAC
	// 目录。登录时 RoleForUser 会 JOIN yk_roles，因此必须先于管理员写入；
	// 这里与 POST /api/private-deployment/migrate 的种子保持同一数据来源，
	// 且同样幂等，可安全重复执行。
	if err := seedRBACBase(ctx, db); err != nil {
		return err
	}

	hasher, err := authn.NewArgon2idHasher(authn.DefaultArgon2Params())
	if err != nil {
		return fmt.Errorf("初始化 Argon2id 哈希器: %w", err)
	}
	passwordHash, err := hasher.Hash(ctx, []byte(password))
	if err != nil {
		return fmt.Errorf("计算密码哈希: %w", err)
	}

	now := time.Now().UTC()
	userID, created, err := upsertAdmin(ctx, db, email, displayName, passwordHash, now)
	if err != nil {
		return err
	}

	action := "更新"
	if created {
		action = "创建"
	}
	log.Printf("平台管理员已%s: email=%s userID=%s role=%s", action, email, userID, adminRoleID)
	return nil
}

// normalizeAdminEmail 与登录链路的邮箱规范化保持一致（去空白 + 小写），
// 否则 seeded 账号会在 normalized_email 唯一键上匹配失败。
func normalizeAdminEmail(raw string) (string, error) {
	email := strings.ToLower(strings.TrimSpace(raw))
	if email == "" {
		return "", errors.New("PLATFORM_ADMIN_EMAIL 未设置")
	}
	if !strings.Contains(email, "@") || strings.HasPrefix(email, "@") || strings.HasSuffix(email, "@") {
		return "", fmt.Errorf("PLATFORM_ADMIN_EMAIL %q 不是合法邮箱", email)
	}
	return email, nil
}

// requireAuthSchema 失败关闭：认证表不存在说明迁移未执行，此时写入只会
// 得到难以理解的 SQL 错误，不如给出可操作的提示。
func requireAuthSchema(ctx context.Context, db *sql.DB) error {
	var table string
	err := db.QueryRowContext(ctx, "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'yk_users'").Scan(&table)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			catalog := storage.DefaultMigrations()
			return fmt.Errorf("未找到 yk_users 表：请先执行 `go run ./backend/cmd/migrate up --to %s` 应用工作台迁移", catalog[len(catalog)-1].Version)
		}
		return fmt.Errorf("检查认证表: %w", err)
	}
	return nil
}

// upsertAdmin 幂等写入管理员：已存在则重置密码哈希、恢复角色与 active 状态；
// 不存在则插入新行。email 与 normalized_email 都写真实邮箱（管理员账号
// 不需要 OTP 流程的占位邮箱约定），email_verified_at 直接视为已验证。
func upsertAdmin(ctx context.Context, db *sql.DB, email, displayName, passwordHash string, now time.Time) (string, bool, error) {
	var existingID string
	scanErr := db.QueryRowContext(ctx, "SELECT id FROM yk_users WHERE normalized_email = ?", email).Scan(&existingID)
	switch {
	case scanErr == nil:
		result, err := db.ExecContext(ctx,
			`UPDATE yk_users SET password_hash = ?, role_id = ?, display_name = ?, status = ?, email = ?,
			        email_verified_at = COALESCE(email_verified_at, ?), updated_at = ?
			 WHERE id = ?`,
			passwordHash, adminRoleID, displayName, userStatus, email, now, now, existingID)
		if err != nil {
			return "", false, fmt.Errorf("重置管理员账号: %w", err)
		}
		if affected, err := result.RowsAffected(); err != nil || affected > 1 {
			return "", false, fmt.Errorf("重置管理员账号影响行数异常: affected=%d err=%v", affected, err)
		}
		return existingID, false, nil
	case errors.Is(scanErr, sql.ErrNoRows):
		userID, err := newUserID()
		if err != nil {
			return "", false, err
		}
		_, err = db.ExecContext(ctx,
			`INSERT INTO yk_users (id, email, normalized_email, normalized_phone, password_hash, role_id, display_name, status, email_verified_at, phone_verified_at, created_at, updated_at)
			 VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?)`,
			userID, email, email, passwordHash, adminRoleID, displayName, userStatus, now, now, now)
		if err != nil {
			return "", false, fmt.Errorf("创建管理员账号: %w", err)
		}
		return userID, true, nil
	default:
		return "", false, fmt.Errorf("查询管理员账号: %w", scanErr)
	}
}

func newUserID() (string, error) {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("生成用户 ID: %w", err)
	}
	return "user_" + hex.EncodeToString(buf), nil
}

// seedRBACBase 将平台内置权限与角色幂等写入 yk_permissions / yk_roles。
// 语句与 storage.PrivateAssetSeedPlan 保持一致（ON DUPLICATE KEY UPDATE）。
func seedRBACBase(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("开启 RBAC 种子事务: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	for _, permission := range platform.DefaultPermissions() {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO yk_permissions (id, code, label, scope, description) VALUES (?, ?, ?, ?, ?)
			 ON DUPLICATE KEY UPDATE code = VALUES(code), label = VALUES(label), scope = VALUES(scope), description = VALUES(description)`,
			permission.ID, permission.Code, permission.Label, permission.Scope, permission.Description); err != nil {
			return fmt.Errorf("写入权限 %s: %w", permission.Code, err)
		}
	}
	for _, role := range platform.DefaultRoles() {
		codes, err := json.Marshal(role.PermissionCodes)
		if err != nil {
			return fmt.Errorf("编码角色 %s 权限: %w", role.ID, err)
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO yk_roles (id, name, label, description, permission_codes_json) VALUES (?, ?, ?, ?, ?)
			 ON DUPLICATE KEY UPDATE name = VALUES(name), label = VALUES(label), description = VALUES(description), permission_codes_json = VALUES(permission_codes_json)`,
			role.ID, role.Name, role.Label, role.Description, string(codes)); err != nil {
			return fmt.Errorf("写入角色 %s: %w", role.ID, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("提交 RBAC 种子事务: %w", err)
	}
	return nil
}
