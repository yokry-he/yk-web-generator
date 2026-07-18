// Package storage 放置私有化部署需要的持久化基础设施。
//
// 当前文件只负责 MySQL 连接、建表迁移和内置资产种子数据写入。平台账号和资产仓储
// 后续也应放在这个包中，但要通过接口暴露给业务层，避免 HTTP handler 直接依赖 SQL 细节。
package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strings"

	_ "github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/platform"
)

type Result = sql.Result

// SQLExecutor 抽象 sql.DB 和测试替身都具备的 ExecContext 能力。
//
// 迁移函数只需要执行 SQL，不需要知道底层是 MySQL 连接、事务，还是测试里的记录器。
type SQLExecutor interface {
	ExecContext(ctx context.Context, query string, args ...any) (Result, error)
}

// MySQLConfig 是私有化部署数据库连接配置。
//
// Params 会被排序后写入 DSN，保证测试和日志中的 DSN 生成顺序稳定。
type MySQLConfig struct {
	Host     string
	Port     string
	Database string
	User     string
	Password string
	Params   map[string]string
}

// String 返回可安全记录的连接摘要。它刻意不采用 DSN 语法且永不包含 Password，
// 避免 fmt、结构化日志或错误包装在排障时意外泄漏数据库凭据。
func (config MySQLConfig) String() string {
	return fmt.Sprintf("mysql endpoint=%s:%s database=%s user=%s", config.Host, config.Port, config.Database, config.User)
}

// MigrationPlan 描述一次私有化资产迁移。
//
// Schema 是建表 SQL 和表元数据，SeedStatements 是基于内置模板目录生成的种子数据。
type MigrationPlan struct {
	Schema         generator.AssetSchemaResponse
	SeedStatements []SeedStatement
}

// SeedStatement 是一条幂等种子写入语句。
//
// Table 用于测试和排查时定位语句来源，SQL 使用 ON DUPLICATE KEY UPDATE，
// 让重复执行迁移时可以刷新内置目录而不产生重复记录。
type SeedStatement struct {
	Table string
	SQL   string
	Args  []any
}

var (
	ErrPrivateAssetSeed = errors.New("private_asset_seed_failed")
	ErrMySQLConnect     = errors.New("mysql_connect_failed")
)

// PrivateAssetSeedPlan 是独立于 schema DDL 的幂等内置目录写入计划。
type AssetSeedPlan struct{ Statements []SeedStatement }

// MySQLConfigFromEnv 从环境变量读取 MySQL 配置。
//
// 默认值面向本地私有化开发环境；生产部署通常通过 deployments/private.env 覆盖。
func MySQLConfigFromEnv(getenv func(string) string) MySQLConfig {
	config := MySQLConfig{
		Host:     envOr(getenv, "MYSQL_HOST", "127.0.0.1"),
		Port:     envOr(getenv, "MYSQL_PORT", "3306"),
		Database: envOr(getenv, "MYSQL_DATABASE", "yk_web_generator"),
		User:     envOr(getenv, "MYSQL_USER", "yk_admin"),
		Password: getenv("MYSQL_PASSWORD"),
		Params: map[string]string{
			"charset":         "utf8mb4",
			"loc":             "UTC",
			"multiStatements": "true",
			"parseTime":       "true",
		},
	}
	return config
}

// DSN 生成 go-sql-driver/mysql 使用的数据源字符串。
//
// parseTime=true 让 DATETIME 字段可以正确扫描为 time.Time，multiStatements=true
// 允许一次执行包含多张表的 baseline schema。
func (config MySQLConfig) DSN() string {
	params := url.Values{}
	keys := make([]string, 0, len(config.Params))
	for key := range config.Params {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		params.Set(key, config.Params[key])
	}

	return fmt.Sprintf("%s:%s@tcp(%s:%s)/%s?%s", config.User, config.Password, config.Host, config.Port, config.Database, params.Encode())
}

// OpenMySQL 打开并验证 MySQL 连接。
//
// PingContext 提前发现地址、账号、密码或数据库名错误，避免迁移执行到一半才失败。
func OpenMySQL(ctx context.Context, config MySQLConfig) (*sql.DB, error) {
	db, err := sql.Open("mysql", config.DSN())
	if err != nil {
		return nil, fmt.Errorf("open mysql driver: %w", errors.Join(ErrMySQLConnect, err))
	}
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		// 错误只提供连接阶段上下文，不拼接 DSN，避免账号和密码进入日志或 HTTP 响应。
		return nil, fmt.Errorf("ping mysql database: %w", errors.Join(ErrMySQLConnect, err))
	}
	return db, nil
}

// PrivateAssetMigrationPlan 生成私有化部署的 baseline 迁移计划。
//
// 建表 SQL 来自 generator.AssetSchema，种子数据来自当前内置权限、角色、模板家族、
// 行业包、模板、预设和主题目录。这样数据库初始化后的目录与代码中的内置目录保持一致。
func PrivateAssetMigrationPlan() MigrationPlan {
	seedPlan := PrivateAssetSeedPlan()
	return MigrationPlan{Schema: generator.AssetSchema(), SeedStatements: seedPlan.Statements}
}

// PrivateAssetSeedPlan 只生成 ON DUPLICATE KEY UPDATE DML，使 ledger 已提交后的 seed
// 失败可以安全重试，而不会重复执行任何 CREATE TABLE。
func PrivateAssetSeedPlan() AssetSeedPlan {
	catalog := generator.StackCatalog()
	statements := []SeedStatement{}

	for _, permission := range platform.DefaultPermissions() {
		statements = append(statements, SeedStatement{
			Table: "yk_permissions",
			SQL:   "INSERT INTO yk_permissions (id, code, label, scope, description) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE code = VALUES(code), label = VALUES(label), scope = VALUES(scope), description = VALUES(description)",
			Args:  []any{permission.ID, permission.Code, permission.Label, permission.Scope, permission.Description},
		})
	}
	for _, role := range platform.DefaultRoles() {
		// 只收敛代码声明的稳定内置角色（包括 basic-creator）；未出现在目录中的客户自定义
		// 角色不会被查询或更新，继续沿用既有 catalog seed 的幂等边界。
		statements = append(statements, SeedStatement{
			Table: "yk_roles",
			SQL:   "INSERT INTO yk_roles (id, name, label, description, permission_codes_json) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name), label = VALUES(label), description = VALUES(description), permission_codes_json = VALUES(permission_codes_json)",
			Args:  []any{role.ID, role.Name, role.Label, role.Description, jsonString(role.PermissionCodes)},
		})
	}
	for _, family := range catalog.TemplateFamilies {
		statements = append(statements, SeedStatement{
			Table: "yk_template_families",
			SQL:   "INSERT INTO yk_template_families (id, label, category, description, examples_json, use_cases_json, tags_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), category = VALUES(category), description = VALUES(description), examples_json = VALUES(examples_json), use_cases_json = VALUES(use_cases_json), tags_json = VALUES(tags_json)",
			Args:  []any{family.ID, family.Label, family.Category, family.Description, jsonString(family.Examples), jsonString(family.UseCases), jsonString(family.Tags)},
		})
	}
	for _, pack := range catalog.IndustryPacks {
		statements = append(statements, SeedStatement{
			Table: "yk_industry_packs",
			SQL:   "INSERT INTO yk_industry_packs (id, label, description, sectors_json, recommended_families_json, default_variables_json, sections_json, presets_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), description = VALUES(description), sectors_json = VALUES(sectors_json), recommended_families_json = VALUES(recommended_families_json), default_variables_json = VALUES(default_variables_json), sections_json = VALUES(sections_json), presets_json = VALUES(presets_json)",
			Args:  []any{pack.ID, pack.Label, pack.Description, jsonString(pack.Sectors), jsonString(pack.RecommendedFamilies), jsonString(pack.DefaultVariables), jsonString(pack.Sections), jsonString(pack.Presets)},
		})
	}
	for _, template := range catalog.Templates {
		statements = append(statements, SeedStatement{
			Table: "yk_templates",
			SQL:   "INSERT INTO yk_templates (id, family_id, prototype, label, description, category, status, version, owner, risk_level, asset_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE family_id = VALUES(family_id), prototype = VALUES(prototype), label = VALUES(label), description = VALUES(description), category = VALUES(category), status = VALUES(status), version = VALUES(version), owner = VALUES(owner), risk_level = VALUES(risk_level), asset_json = VALUES(asset_json)",
			Args:  []any{template.ID, template.FamilyID, template.Prototype, template.Label, template.Description, template.Category, template.Status, template.Version, template.Owner, template.RiskLevel, jsonString(template)},
		})
	}
	for _, preset := range catalog.Presets {
		statements = append(statements, SeedStatement{
			Table: "yk_presets",
			SQL:   "INSERT INTO yk_presets (id, label, description, status, tags_json, asset_json) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), description = VALUES(description), status = VALUES(status), tags_json = VALUES(tags_json), asset_json = VALUES(asset_json)",
			Args:  []any{preset.ID, preset.Label, preset.Description, preset.Status, jsonString(preset.Tags), jsonString(preset)},
		})
	}
	for _, theme := range catalog.Themes {
		statements = append(statements, SeedStatement{
			Table: "yk_themes",
			SQL:   "INSERT INTO yk_themes (id, label, mode, type, tokens_json, tags_json) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), mode = VALUES(mode), type = VALUES(type), tokens_json = VALUES(tokens_json), tags_json = VALUES(tags_json)",
			Args:  []any{theme.ID, theme.Label, theme.Mode, theme.Type, jsonString(theme.Tokens), jsonString(theme.Tags)},
		})
	}

	return AssetSeedPlan{Statements: statements}
}

// RunPrivateAssetSeeds 在一个数据库事务中按稳定顺序执行全部幂等 DML。任一语句失败
// 都停止后续写入并回滚，避免权限、角色和模板目录只更新一部分；ON DUPLICATE KEY UPDATE
// 仍保留，使 begin/commit 等瞬时故障后可以安全重跑整个计划。
func RunPrivateAssetSeeds(ctx context.Context, db *sql.DB, plan AssetSeedPlan) error {
	if db == nil {
		return fmt.Errorf("begin private asset seed transaction: %w", errors.Join(ErrPrivateAssetSeed, errors.New("database is required")))
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin private asset seed transaction: %w", errors.Join(ErrPrivateAssetSeed, err))
	}
	for _, statement := range plan.Statements {
		if _, err := tx.ExecContext(ctx, statement.SQL, statement.Args...); err != nil {
			seedErr := fmt.Errorf("seed table %s: %w", statement.Table, errors.Join(ErrPrivateAssetSeed, err))
			if rollbackErr := tx.Rollback(); rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
				return errors.Join(seedErr, fmt.Errorf("rollback private asset seed transaction: %w", rollbackErr))
			}
			return seedErr
		}
	}
	if err := tx.Commit(); err != nil {
		// database/sql 在 Commit 返回后把事务标记为 done；不能再假定 Rollback 可执行。
		// 幂等 seed 允许操作者在确认数据库连接恢复后安全重试并收敛到完整目录。
		return fmt.Errorf("commit private asset seed transaction: %w", errors.Join(ErrPrivateAssetSeed, err))
	}
	return nil
}

// RunPrivateAssetMigration 先执行 schema，再按顺序写入种子数据。
//
// schema 为空通常代表生成器配置错误，应立即失败；种子写入保持顺序执行，方便定位
// 哪一类内置资产在初始化时出错。
func RunPrivateAssetMigration(ctx context.Context, exec SQLExecutor, plan MigrationPlan) error {
	if strings.TrimSpace(plan.Schema.SQL) == "" {
		return fmt.Errorf("migration schema SQL is empty")
	}
	if _, err := exec.ExecContext(ctx, plan.Schema.SQL); err != nil {
		return err
	}
	for _, statement := range plan.SeedStatements {
		if _, err := exec.ExecContext(ctx, statement.SQL, statement.Args...); err != nil {
			return err
		}
	}
	return nil
}

// envOr 读取环境变量；空值时使用默认值。
func envOr(getenv func(string) string, key string, fallback string) string {
	if value := strings.TrimSpace(getenv(key)); value != "" {
		return value
	}
	return fallback
}

// jsonString 把内置目录结构序列化为 JSON 字符串。
//
// 内置结构理论上都应可序列化；如果出现异常，返回空对象以避免迁移 SQL 拼接崩溃，
// 同时让测试覆盖具体目录结构的合法性。
func jsonString(value any) string {
	payload, err := json.Marshal(value)
	if err != nil {
		return "{}"
	}
	return string(payload)
}
