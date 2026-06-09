package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/url"
	"sort"
	"strings"

	_ "github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/platform"
)

type Result = sql.Result

type SQLExecutor interface {
	ExecContext(ctx context.Context, query string, args ...any) (Result, error)
}

type MySQLConfig struct {
	Host     string
	Port     string
	Database string
	User     string
	Password string
	Params   map[string]string
}

type MigrationPlan struct {
	Schema         generator.AssetSchemaResponse
	SeedStatements []SeedStatement
}

type SeedStatement struct {
	Table string
	SQL   string
	Args  []any
}

func MySQLConfigFromEnv(getenv func(string) string) MySQLConfig {
	config := MySQLConfig{
		Host:     envOr(getenv, "MYSQL_HOST", "127.0.0.1"),
		Port:     envOr(getenv, "MYSQL_PORT", "3306"),
		Database: envOr(getenv, "MYSQL_DATABASE", "yk_web_generator"),
		User:     envOr(getenv, "MYSQL_USER", "yk_admin"),
		Password: getenv("MYSQL_PASSWORD"),
		Params: map[string]string{
			"charset":         "utf8mb4",
			"multiStatements": "true",
			"parseTime":       "true",
		},
	}
	return config
}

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

func OpenMySQL(ctx context.Context, config MySQLConfig) (*sql.DB, error) {
	db, err := sql.Open("mysql", config.DSN())
	if err != nil {
		return nil, err
	}
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

func PrivateAssetMigrationPlan() MigrationPlan {
	catalog := generator.StackCatalog()
	statements := []SeedStatement{}

	for _, permission := range platform.DefaultPermissions() {
		statements = append(statements, SeedStatement{
			Table: "permissions",
			SQL:   "INSERT INTO permissions (id, code, label, scope, description) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE code = VALUES(code), label = VALUES(label), scope = VALUES(scope), description = VALUES(description)",
			Args:  []any{permission.ID, permission.Code, permission.Label, permission.Scope, permission.Description},
		})
	}
	for _, role := range platform.DefaultRoles() {
		statements = append(statements, SeedStatement{
			Table: "roles",
			SQL:   "INSERT INTO roles (id, name, label, description, permission_codes_json) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name), label = VALUES(label), description = VALUES(description), permission_codes_json = VALUES(permission_codes_json)",
			Args:  []any{role.ID, role.Name, role.Label, role.Description, jsonString(role.PermissionCodes)},
		})
	}
	for _, family := range catalog.TemplateFamilies {
		statements = append(statements, SeedStatement{
			Table: "template_families",
			SQL:   "INSERT INTO template_families (id, label, category, description, examples_json, use_cases_json, tags_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), category = VALUES(category), description = VALUES(description), examples_json = VALUES(examples_json), use_cases_json = VALUES(use_cases_json), tags_json = VALUES(tags_json)",
			Args:  []any{family.ID, family.Label, family.Category, family.Description, jsonString(family.Examples), jsonString(family.UseCases), jsonString(family.Tags)},
		})
	}
	for _, pack := range catalog.IndustryPacks {
		statements = append(statements, SeedStatement{
			Table: "industry_packs",
			SQL:   "INSERT INTO industry_packs (id, label, description, sectors_json, recommended_families_json, default_variables_json, sections_json, presets_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), description = VALUES(description), sectors_json = VALUES(sectors_json), recommended_families_json = VALUES(recommended_families_json), default_variables_json = VALUES(default_variables_json), sections_json = VALUES(sections_json), presets_json = VALUES(presets_json)",
			Args:  []any{pack.ID, pack.Label, pack.Description, jsonString(pack.Sectors), jsonString(pack.RecommendedFamilies), jsonString(pack.DefaultVariables), jsonString(pack.Sections), jsonString(pack.Presets)},
		})
	}
	for _, template := range catalog.Templates {
		statements = append(statements, SeedStatement{
			Table: "templates",
			SQL:   "INSERT INTO templates (id, family_id, prototype, label, description, category, status, version, owner, risk_level, asset_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE family_id = VALUES(family_id), prototype = VALUES(prototype), label = VALUES(label), description = VALUES(description), category = VALUES(category), status = VALUES(status), version = VALUES(version), owner = VALUES(owner), risk_level = VALUES(risk_level), asset_json = VALUES(asset_json)",
			Args:  []any{template.ID, template.FamilyID, template.Prototype, template.Label, template.Description, template.Category, template.Status, template.Version, template.Owner, template.RiskLevel, jsonString(template)},
		})
	}
	for _, preset := range catalog.Presets {
		statements = append(statements, SeedStatement{
			Table: "presets",
			SQL:   "INSERT INTO presets (id, label, description, status, tags_json, asset_json) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), description = VALUES(description), status = VALUES(status), tags_json = VALUES(tags_json), asset_json = VALUES(asset_json)",
			Args:  []any{preset.ID, preset.Label, preset.Description, preset.Status, jsonString(preset.Tags), jsonString(preset)},
		})
	}
	for _, theme := range catalog.Themes {
		statements = append(statements, SeedStatement{
			Table: "themes",
			SQL:   "INSERT INTO themes (id, label, mode, type, tokens_json, tags_json) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), mode = VALUES(mode), type = VALUES(type), tokens_json = VALUES(tokens_json), tags_json = VALUES(tags_json)",
			Args:  []any{theme.ID, theme.Label, theme.Mode, theme.Type, jsonString(theme.Tokens), jsonString(theme.Tags)},
		})
	}

	return MigrationPlan{
		Schema:         generator.AssetSchema(),
		SeedStatements: statements,
	}
}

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

func envOr(getenv func(string) string, key string, fallback string) string {
	if value := strings.TrimSpace(getenv(key)); value != "" {
		return value
	}
	return fallback
}

func jsonString(value any) string {
	payload, err := json.Marshal(value)
	if err != nil {
		return "{}"
	}
	return string(payload)
}
