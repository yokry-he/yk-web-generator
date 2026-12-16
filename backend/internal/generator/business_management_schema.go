package generator

// BusinessManagementMigration 仅保存动作契约与平台账号授权，业务表和修订号由外部库所有者维护。
func BusinessManagementMigration() MigrationDefinition {
	actions := SchemaTable{
		Name: "yk_business_actions", Purpose: "保存项目管理页面引用的不可变商品维护动作。", TableComment: "项目商品维护动作。发布版本绑定动作 ID，重新登记生成新 ID。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "动作修订的全局唯一 ID，非空，无默认值，由服务端分配。"},
			{Name: "connection_id", SQLType: "VARCHAR(64)", Comment: "绑定连接 ID，非空，无默认值。连接所属文档决定项目范围；删除连接时级联删除动作。"},
			{Name: "definition_json", SQLType: "JSON", Comment: "不可变的动作名称、连接 ID、业务表及五列映射，非空，无默认值。"},
		},
		Indexes:     []SchemaIndex{{Name: "idx_business_actions_connection", Columns: []string{"connection_id"}}},
		ForeignKeys: []SchemaForeignKey{{Name: "fk_business_action_connection", Columns: []string{"connection_id"}, ReferenceTable: "yk_business_connections", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"}},
	}
	members := SchemaTable{
		Name: "yk_business_members", Purpose: "为指定文档的已发布管理页授予平台账号读或编辑权限。", TableComment: "管理页成员授权。在同一文档中每个账号最多有一条，撤销时删除该条。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "成员授权记录的全局唯一 ID，非空，无默认值，由服务端分配。"},
			{Name: "document_id", SQLType: "VARCHAR(64)", Comment: "管理页所属文档 ID，非空，无默认值；删除文档时级联清理授权。"},
			{Name: "user_id", SQLType: "VARCHAR(64)", Comment: "被授权的平台账号 ID，非空，无默认值；删除账号时级联清理授权。"},
			{Name: "access_level", SQLType: "VARCHAR(8)", Comment: "已发布管理页权限，非空，无默认值。read 允许查看，edit 允许查看与更新。"},
		},
		Indexes:     []SchemaIndex{{Name: "uq_business_members_doc_user", Unique: true, Columns: []string{"document_id", "user_id"}}, {Name: "idx_business_members_user", Columns: []string{"user_id"}}},
		ForeignKeys: []SchemaForeignKey{{Name: "fk_business_member_document", Columns: []string{"document_id"}, ReferenceTable: "yk_builder_documents", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"}, {Name: "fk_business_member_user", Columns: []string{"user_id"}, ReferenceTable: "yk_users", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"}},
		Checks:      []SchemaCheck{{Name: "chk_business_member_access", Expression: "access_level IN ('read', 'edit')"}},
	}
	tables := []SchemaTable{actions, members}
	existing := []SchemaTable{builderDocumentsTable(), authenticationBaselineTable("yk_users"), BusinessDataMigration().Tables[0]}
	if err := validateSchemaCollection(append(existing, tables...)); err != nil {
		panic(err)
	}
	up := renderSchemaCollection(tables)
	down := "DROP TABLE IF EXISTS yk_business_members;\n\nDROP TABLE IF EXISTS yk_business_actions;\n\nDELETE FROM yk_schema_migrations WHERE version = '009';\n"
	return MigrationDefinition{Version: "009", Name: "builder_business_management", UpPath: "deployments/mysql/009_builder_business_management.up.sql", DownPath: "deployments/mysql/009_builder_business_management.down.sql", Tables: tables, UpSQL: up, DownSQL: down, UpChecksum: migrationChecksum(up), DownChecksum: migrationChecksum(down)}
}
