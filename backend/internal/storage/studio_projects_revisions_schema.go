package storage

import "yk-web-generator/backend/internal/generator"

const studioRevisionKey = "uq_studio_project_revision"

// StudioProjectRevisionsMigration 只建表。011 当前稿在第一次更新时按项目补入，避免停写期间全量复制图片。
func StudioProjectRevisionsMigration() generator.MigrationDefinition {
	table := generator.SchemaTable{
		Name:         "yk_studio_project_revisions",
		Purpose:      "保存账号项目的有界完整修订历史。",
		TableComment: "Studio 项目完整快照。按项目内部主键和修订号唯一定位、倒序读取和淘汰，归属由项目表确定。升级时不批量回填。",
		CharacterSet: generator.DefaultSchemaCharacterSet,
		Collation:    generator.DefaultSchemaCollation,
		Columns: []generator.SchemaColumn{
			{Name: "id", SQLType: "BINARY(16)", Comment: "快照内部随机主键，非空，无默认值，写入时生成，不对外暴露。"},
			{Name: "project_key", SQLType: "BINARY(16)", Comment: "引用 yk_studio_projects.id，非空，无默认值，禁止级联更新或删除，不是对外项目 ID。"},
			{Name: "revision", SQLType: "BIGINT", Comment: "项目原修订号，正整数，非空，无默认值，同项目内唯一，首次补录可大于 1。"},
			{Name: "updated_ms", SQLType: "BIGINT", Comment: "原稿保存时的 Unix 毫秒正整数，非空，无默认值，允许同毫秒多次保存。"},
			{Name: "document_json", SQLType: "JSON", Comment: "原稿完整对象，含设计、内嵌素材和归档状态，非空，无默认值，不从文档取账号。"},
		},
		Indexes: []generator.SchemaIndex{
			{Name: studioRevisionKey, Columns: []string{"project_key", "revision"}, Unique: true},
		},
		ForeignKeys: []generator.SchemaForeignKey{
			{Name: "fk_studio_revision_project", Columns: []string{"project_key"}, ReferenceTable: "yk_studio_projects", ReferenceColumns: []string{"id"}, OnDelete: "RESTRICT", OnUpdate: "RESTRICT"},
		},
		Checks: []generator.SchemaCheck{
			{Name: "chk_studio_revision_number", Expression: "revision > 0"},
			{Name: "chk_studio_revision_updated", Expression: "updated_ms > 0"},
		},
	}
	up, err := generator.RenderCreateTable(table)
	if err != nil {
		panic(err)
	}
	up += "\n"
	down := "DROP TABLE IF EXISTS yk_studio_project_revisions;\n\nDELETE FROM yk_schema_migrations WHERE version = '012';\n"
	return generator.MigrationDefinition{
		Version: "012", Name: "studio_project_revisions", Tables: []generator.SchemaTable{table},
		UpPath: "deployments/mysql/012_studio_project_revisions.up.sql", DownPath: "deployments/mysql/012_studio_project_revisions.down.sql",
		UpSQL: up, DownSQL: down, UpChecksum: checksum(up), DownChecksum: checksum(down),
	}
}
