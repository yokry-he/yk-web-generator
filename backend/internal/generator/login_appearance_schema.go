package generator

// LoginAppearanceMigration 只创建平台登录主题策略表。空表表示使用内置目录，首次发布才写入。
func LoginAppearanceMigration() MigrationDefinition {
	tables := []SchemaTable{{
		Name: "yk_login_appearance", Purpose: "保存当前平台登录页公开的主题顺序与默认主题。", TableComment: "平台登录主题发布策略，仅保存最新快照，无历史数据需要回填。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "TINYINT UNSIGNED", Comment: "单行主键，非空，无默认值，固定为 1。读取及并发首次发布通过此主键定位。"},
			{Name: "enabled_ids_json", SQLType: "JSON", Comment: "有序内置主题 ID 字符串数组，非空，无默认值，至少包含一项且不可重复。引用随应用分发的资源，无外键。"},
			{Name: "default_id", SQLType: "VARCHAR(64)", Comment: "平台默认主题 ID，非空，无默认值，须属于同一行的启用列表，由发布服务校验。"},
			{Name: "revision", SQLType: "INT UNSIGNED", Comment: "已发布修订号，非空，无默认值，从 1 起逐次递增，写入方用上次读取的值检测并发覆盖。"},
		},
		Checks: []SchemaCheck{
			{Name: "chk_login_appearance_singleton", Expression: "id = 1"},
			{Name: "chk_login_appearance_revision", Expression: "revision > 0"},
		},
	}}
	if err := validateSchemaCollection(tables); err != nil {
		panic(err)
	}
	up := renderSchemaCollection(tables)
	down := "DROP TABLE IF EXISTS yk_login_appearance;\n\nDELETE FROM yk_schema_migrations WHERE version = '010';\n"
	return MigrationDefinition{Version: "010", Name: "login_appearance", UpPath: "deployments/mysql/010_login_appearance.up.sql", DownPath: "deployments/mysql/010_login_appearance.down.sql", Tables: tables, UpSQL: up, DownSQL: down, UpChecksum: migrationChecksum(up), DownChecksum: migrationChecksum(down)}
}
