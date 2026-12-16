package generator

import "fmt"

// BusinessDataMigration 将工作台项目与外部库的读取契约关联。工作台只保存凭据引用，
// 所有业务行保留在业务库。一个项目只有一个 Builder 文档，其主键提供项目隔离。
func BusinessDataMigration() MigrationDefinition {
	connection := SchemaTable{
		Name: "yk_business_connections", Purpose: "按文档管理只读 MySQL 连接。",
		TableComment: "项目业务库连接。连接目标创建后固定，可停用或轮换引用的环境密钥。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "服务端生成的连接 ID，非空全局唯一，无默认值。"},
			{Name: "document_id", SQLType: "VARCHAR(64)", Comment: "拥有连接的 Builder 文档。非空，删除文档时级联清理连接与查询。"},
			{Name: "name", SQLType: "VARCHAR(100)", Comment: "管理员填写的连接名称，非空，无默认值，允许重名。"},
			{Name: "host_name", SQLType: "VARCHAR(253)", Comment: "MySQL TCP 主机名或 IP，非空，无默认值。"},
			{Name: "port_number", SQLType: "INT UNSIGNED", Comment: "TCP 端口，非空，服务端接受 1 至 65535。"},
			{Name: "database_name", SQLType: "VARCHAR(64)", Comment: "业务数据库名，非空，仅允许受限标识符。"},
			{Name: "user_name", SQLType: "VARCHAR(32)", Comment: "业务库只读账号名称，非空，无默认值。"},
			{Name: "secret_ref", SQLType: "VARCHAR(128)", Comment: "服务进程环境中的专用密码引用，非空，无默认值。"},
			{Name: "enabled", SQLType: "TINYINT(1)", Comment: "1 表示允许执行，0 表示停用；非空，创建接口默认启用。"},
		},
		Indexes: []SchemaIndex{{Name: "idx_business_connections_doc", Columns: []string{"document_id"}}},
		ForeignKeys: []SchemaForeignKey{{
			Name: "fk_business_connection_doc", Columns: []string{"document_id"},
			ReferenceTable: "yk_builder_documents", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE",
		}},
	}
	query := SchemaTable{
		Name: "yk_business_queries", Purpose: "为项目保存不可变的查询修订。",
		TableComment: "不可变的项目命名查询。项目由所属连接确定，每次登记分配独立修订 ID。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "查询修订 ID，非空全局唯一；页面保存此 ID，重复登记产生新修订。"},
			{Name: "connection_id", SQLType: "VARCHAR(64)", Comment: "查询使用的不可变连接，非空；删除连接时级联清理所属查询。"},
			{Name: "definition_json", SQLType: "JSON", Comment: "非空查询声明，无默认值。包含名称、连接 ID、表、列、有序投影、可选等值筛选与升序字段、公开许可。"},
		},
		Indexes: []SchemaIndex{{Name: "idx_business_queries_connection", Columns: []string{"connection_id"}}},
		ForeignKeys: []SchemaForeignKey{{
			Name: "fk_business_query_connection", Columns: []string{"connection_id"},
			ReferenceTable: "yk_business_connections", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE",
		}},
	}
	if err := validateSchemaCollection([]SchemaTable{builderDocumentsTable(), connection, query}); err != nil {
		panic(fmt.Sprintf("业务查询迁移定义错误: %v", err))
	}
	tables := []SchemaTable{connection, query}
	up := renderSchemaCollection(tables)
	down := "DROP TABLE IF EXISTS yk_business_queries;\n\nDROP TABLE IF EXISTS yk_business_connections;\n\nDELETE FROM yk_schema_migrations WHERE version = '008';\n"
	return MigrationDefinition{
		Version: "008", Name: "builder_business_data",
		UpPath:   "deployments/mysql/008_builder_business_data.up.sql",
		DownPath: "deployments/mysql/008_builder_business_data.down.sql",
		Tables:   tables, UpSQL: up, DownSQL: down,
		UpChecksum: migrationChecksum(up), DownChecksum: migrationChecksum(down),
	}
}
