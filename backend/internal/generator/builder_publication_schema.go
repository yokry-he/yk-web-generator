package generator

import "fmt"

// BuilderPublicationMigration 定义文档的当前公开版本。只创建指针表，历史文档与
// 已保存版本都保持私有，直到所有者首次显式发布。
func BuilderPublicationMigration() MigrationDefinition {
	table := SchemaTable{
		Name: "yk_builder_publications", Purpose: "按文档 ID 解析固定访客地址对应的快照。",
		TableComment: "个人站点当前发布指针。首次发布前没有记录，重新发布只替换版本号。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "文档稳定 ID，同时作为发布记录主键。每个文档最多发布一个当前版本，无默认值。"},
			{Name: "version_number", SQLType: "BIGINT UNSIGNED", Comment: "已发布的文档内版本号，从 1 开始，无默认值。与 id 一同引用同文档的不可变版本，删除该版本时级联清理。"},
		},
		Indexes: []SchemaIndex{{Name: "idx_builder_publications_version", Columns: []string{"id", "version_number"}}},
		ForeignKeys: []SchemaForeignKey{{
			Name: "fk_builder_publications_version", Columns: []string{"id", "version_number"},
			ReferenceTable: "yk_builder_versions", ReferenceColumns: []string{"document_id", "version_number"}, OnDelete: "CASCADE",
		}},
	}
	// 使用 002 的实际表定义校验跨版本外键，只为 007 自有表生成 DDL。
	if err := validateSchemaCollection([]SchemaTable{builderDocumentsTable(), builderVersionsTable(), table}); err != nil {
		panic(fmt.Sprintf("validate builder publication migration: %v", err))
	}
	tables := []SchemaTable{table}
	upSQL := renderSchemaCollection(tables)
	downSQL := "DROP TABLE IF EXISTS yk_builder_publications;\n\nDELETE FROM yk_schema_migrations WHERE version = '007';\n"
	return MigrationDefinition{
		Version: "007", Name: "builder_publications",
		UpPath: "deployments/mysql/007_builder_publications.up.sql", DownPath: "deployments/mysql/007_builder_publications.down.sql",
		UpSQL: upSQL, DownSQL: downSQL, UpChecksum: migrationChecksum(upSQL), DownChecksum: migrationChecksum(downSQL), Tables: tables,
	}
}
