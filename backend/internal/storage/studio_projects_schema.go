package storage

import "yk-web-generator/backend/internal/generator"

const studioOwnerProjectKey = "uq_studio_projects_owner_project"

// StudioProjectsMigration 返回 011 的静态契约，供迁移目录和服务端迁移响应共用。
// 与已有迁移一致，每次重新构造元数据，避免调用方修改切片影响下次校验。
func StudioProjectsMigration() generator.MigrationDefinition {
	table := generator.SchemaTable{
		Name:         "yk_studio_projects",
		Purpose:      "按平台账号隔离 Studio 项目草稿。",
		TableComment: "Studio 项目最新草稿，初始为空，不回填旧项目。按所有者和项目唯一定位，按所有者、修改时间及项目倒序列出。",
		CharacterSet: generator.DefaultSchemaCharacterSet,
		Collation:    generator.DefaultSchemaCollation,
		Columns: []generator.SchemaColumn{
			{Name: "id", SQLType: "BINARY(16)", Comment: "内部随机主键，非空，无默认值，创建时生成，不作为对外项目 ID。"},
			{Name: "owner_id", SQLType: "VARBINARY(256)", Comment: "服务端 authn 会话中的 yk_users.id，非空，无默认值，最多 64 个 UTF-8 字符，逐字节比较，逻辑引用无外键或级联。"},
			{Name: "project_id", SQLType: "VARBINARY(256)", Comment: "对外项目 ID，非空，无默认值，最多 256 个 UTF-8 字节，同一所有者下按字节唯一，跨账号可重复。"},
			{Name: "document_json", SQLType: "JSON", Comment: "完整草稿对象，非空，无默认值，包含软归档状态，恢复时整份替换，不用文档字段授权。"},
			{Name: "revision", SQLType: "BIGINT", Comment: "修订号，非空，无默认值，创建为 1，按所有者、项目及预期修订号条件更新，每次成功加 1。"},
			{Name: "updated_ms", SQLType: "BIGINT", Comment: "最后保存的 Unix 毫秒正整数，非空，无默认值，由服务端写入，列表同毫秒按项目 ID 倒序。"},
		},
		Indexes: []generator.SchemaIndex{
			{Name: studioOwnerProjectKey, Columns: []string{"owner_id", "project_id"}, Unique: true},
			{Name: "idx_studio_projects_recent", Columns: []string{"owner_id", "updated_ms", "project_id"}},
		},
		Checks: []generator.SchemaCheck{
			{Name: "chk_studio_projects_revision", Expression: "revision > 0"},
			{Name: "chk_studio_projects_updated", Expression: "updated_ms > 0"},
		},
	}
	up, err := generator.RenderCreateTable(table)
	if err != nil {
		panic(err)
	}
	up += "\n"
	down := "DROP TABLE IF EXISTS yk_studio_projects;\n\nDELETE FROM yk_schema_migrations WHERE version = '011';\n"
	return generator.MigrationDefinition{
		Version: "011", Name: "studio_projects", Tables: []generator.SchemaTable{table},
		UpPath: "deployments/mysql/011_studio_projects.up.sql", DownPath: "deployments/mysql/011_studio_projects.down.sql",
		UpSQL: up, DownSQL: down, UpChecksum: checksum(up), DownChecksum: checksum(down),
	}
}
