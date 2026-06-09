package generator

import "strings"

type AssetSchemaResponse struct {
	Engine        string       `json:"engine"`
	Version       string       `json:"version"`
	MigrationPath string       `json:"migrationPath"`
	Tables        []AssetTable `json:"tables"`
	SQL           string       `json:"sql"`
}

type AssetTable struct {
	Name    string   `json:"name"`
	Purpose string   `json:"purpose"`
	Columns []string `json:"columns"`
	Indexes []string `json:"indexes"`
}

func AssetSchema() AssetSchemaResponse {
	tables := assetTables()
	return AssetSchemaResponse{
		Engine:        "mysql",
		Version:       "001",
		MigrationPath: "deployments/mysql/001_private_asset_model.sql",
		Tables:        tables,
		SQL:           assetSchemaSQL(tables),
	}
}

func assetTables() []AssetTable {
	return []AssetTable{
		{Name: "users", Purpose: "Platform accounts for private deployments.", Columns: []string{"id", "email", "display_name", "role_id", "password_hash", "status", "last_login_at", "created_at", "updated_at"}, Indexes: []string{"email", "role_id"}},
		{Name: "roles", Purpose: "Platform roles used by administrators, template editors, and deployment operators.", Columns: []string{"id", "name", "label", "description", "permission_codes_json", "created_at", "updated_at"}, Indexes: []string{"name"}},
		{Name: "permissions", Purpose: "Named platform permissions for generation, asset governance, deployment, and settings.", Columns: []string{"id", "code", "label", "scope", "description", "created_at"}, Indexes: []string{"code", "scope"}},
		{Name: "sessions", Purpose: "Platform login sessions and expiration state for private console access.", Columns: []string{"id", "user_id", "token_hash", "status", "expires_at", "last_seen_at", "created_at"}, Indexes: []string{"user_id", "token_hash", "expires_at"}},
		{Name: "template_families", Purpose: "Governed template families such as marketing, portals, ecommerce, and dashboards.", Columns: []string{"id", "label", "category", "description", "examples_json", "use_cases_json", "tags_json", "created_at", "updated_at"}, Indexes: []string{"category"}},
		{Name: "templates", Purpose: "Template records with family, prototype, compatibility, and governance metadata.", Columns: []string{"id", "family_id", "prototype", "label", "description", "category", "status", "version", "owner", "risk_level", "asset_json", "created_at", "updated_at"}, Indexes: []string{"family_id", "status"}},
		{Name: "template_versions", Purpose: "Versioned template payloads for rollback, review, and commercial governance.", Columns: []string{"id", "template_id", "version", "status", "asset_json", "created_by", "created_at"}, Indexes: []string{"template_id", "version"}},
		{Name: "industry_packs", Purpose: "Industry defaults that adapt template prototypes without duplicating full source trees.", Columns: []string{"id", "label", "description", "sectors_json", "recommended_families_json", "default_variables_json", "sections_json", "presets_json", "created_at", "updated_at"}, Indexes: []string{"label"}},
		{Name: "presets", Purpose: "Composable feature presets such as auth, i18n, data table, booking, and analytics.", Columns: []string{"id", "label", "description", "status", "tags_json", "asset_json", "created_at", "updated_at"}, Indexes: []string{"status"}},
		{Name: "themes", Purpose: "Built-in and custom design token themes for generated projects.", Columns: []string{"id", "label", "mode", "type", "tokens_json", "tags_json", "created_at", "updated_at"}, Indexes: []string{"mode", "type"}},
		{Name: "projects", Purpose: "Saved generated project intents, selected assets, and current blueprint summary.", Columns: []string{"id", "name", "description", "template_id", "industry_pack_id", "stack_json", "features_json", "variables_json", "status", "created_by", "created_at", "updated_at"}, Indexes: []string{"template_id", "industry_pack_id", "status"}},
		{Name: "generation_runs", Purpose: "Every generate, package, or local write run with quality results and artifacts.", Columns: []string{"id", "project_id", "mode", "status", "quality_json", "artifact_path", "file_count", "created_by", "created_at"}, Indexes: []string{"project_id", "status"}},
		{Name: "preview_sessions", Purpose: "Local preview worker sessions, ports, process metadata, logs, and cleanup state.", Columns: []string{"id", "project_id", "status", "url", "runtime", "pid", "port", "command_json", "workspace_dir", "log_path", "file_count", "expires_at", "created_by", "created_at", "updated_at"}, Indexes: []string{"project_id", "status", "expires_at"}},
		{Name: "deploy_targets", Purpose: "Local static, local Docker, and SSH deployment targets for private customer environments.", Columns: []string{"id", "name", "type", "status", "description", "host", "port", "url", "username", "credential_ref", "settings_json", "created_by", "created_at", "updated_at"}, Indexes: []string{"type", "host", "status"}},
		{Name: "deployment_runs", Purpose: "Deployment attempts with target, process metadata, logs, artifacts, and resulting endpoint.", Columns: []string{"id", "project_id", "deploy_target_id", "target_name", "target_type", "status", "runtime", "url", "pid", "port", "command_json", "workspace_dir", "artifact_path", "log_path", "file_count", "created_by", "created_at", "updated_at"}, Indexes: []string{"project_id", "deploy_target_id", "status"}},
		{Name: "audit_events", Purpose: "Security and governance audit trail for assets, users, generation, and deployments.", Columns: []string{"id", "actor_id", "action", "resource_type", "resource_id", "detail_json", "created_at"}, Indexes: []string{"actor_id", "action", "resource_type"}},
	}
}

func assetSchemaSQL(tables []AssetTable) string {
	var statements []string
	for _, table := range tables {
		statements = append(statements, createTableSQL(table))
	}
	return strings.Join(statements, "\n\n") + "\n"
}

func createTableSQL(table AssetTable) string {
	var columns []string
	for _, column := range table.Columns {
		columns = append(columns, "  "+column+" "+columnType(column))
	}
	columns = append(columns, "  PRIMARY KEY (id)")
	for _, index := range table.Indexes {
		columns = append(columns, "  KEY idx_"+table.Name+"_"+index+" ("+index+")")
	}
	return "CREATE TABLE IF NOT EXISTS " + table.Name + " (\n" + strings.Join(columns, ",\n") + "\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;"
}

func columnType(column string) string {
	switch {
	case column == "id":
		return "VARCHAR(64) NOT NULL"
	case strings.HasSuffix(column, "_id"), column == "actor_id", column == "created_by", column == "credential_ref":
		return "VARCHAR(64) NULL"
	case column == "email":
		return "VARCHAR(190) NOT NULL"
	case column == "password_hash", column == "token_hash":
		return "VARCHAR(255) NOT NULL"
	case column == "status", column == "mode", column == "type", column == "target_type", column == "version", column == "version_label", column == "risk_level", column == "prototype", column == "category", column == "action", column == "resource_type", column == "scope", column == "runtime":
		return "VARCHAR(80) NOT NULL"
	case column == "name", column == "target_name", column == "label", column == "display_name", column == "owner", column == "username", column == "host", column == "resource_id":
		return "VARCHAR(190) NOT NULL"
	case column == "code":
		return "VARCHAR(120) NOT NULL"
	case column == "url", column == "remote_url", column == "workspace_dir", column == "artifact_path", column == "log_path":
		return "VARCHAR(512) NULL"
	case column == "port", column == "pid", column == "file_count":
		return "INT NULL"
	case strings.HasSuffix(column, "_json"):
		return "JSON NOT NULL"
	case strings.HasSuffix(column, "_at"):
		return "DATETIME NULL"
	case column == "description":
		return "TEXT NULL"
	default:
		return "TEXT NULL"
	}
}
