package generator

import "fmt"

const (
	themeStudioMigrationVersion  = "006"
	themeStudioMigrationName     = "theme_studio"
	themeStudioMigrationUpPath   = "deployments/mysql/006_theme_studio.up.sql"
	themeStudioMigrationDownPath = "deployments/mysql/006_theme_studio.down.sql"
)

// ThemeStudioMigration 返回 Theme Studio 主题持久化域的 006 迁移。
//
// 迁移只新增 themes 与 theme_versions 两张表，不修改 001-005 的任何既有对象，
// 因此回滚可以安全保留旧版本数据。表结构对应 docs/theme-studio-p0-plan.md 第 2 节
// 的契约；与方案文档的两点刻意差异记录在表注释中：
//   - 时间列沿用仓库统一的 DATETIME(6)（方案写作 TIMESTAMP(6)），与既有迁移的
//     UTC 微秒时间约定保持一致；
//   - theme_versions.id 使用应用生成的 VARCHAR(64)（方案写作 BIGINT AUTO_INCREMENT），
//     因为 information_schema 验收契约拒绝非生成列上的 auto_increment EXTRA 属性。
func ThemeStudioMigration() MigrationDefinition {
	tables := []SchemaTable{themesTable(), themeVersionsTable()}
	if err := validateSchemaCollection(tables); err != nil {
		panic(fmt.Sprintf("validate theme studio migration %s: %v", themeStudioMigrationVersion, err))
	}
	upSQL := renderSchemaCollection(tables)
	downSQL := "DROP TABLE IF EXISTS theme_versions;\nDROP TABLE IF EXISTS themes;\n\nDELETE FROM yk_schema_migrations WHERE version = '006';\n"
	return MigrationDefinition{
		Version: themeStudioMigrationVersion, Name: themeStudioMigrationName,
		UpPath: themeStudioMigrationUpPath, DownPath: themeStudioMigrationDownPath,
		UpSQL: upSQL, DownSQL: downSQL, UpChecksum: migrationChecksum(upSQL), DownChecksum: migrationChecksum(downSQL),
		Tables: cloneSchemaTables(tables),
	}
}

func themesTable() SchemaTable {
	return SchemaTable{
		Name: "themes", Purpose: "保存平台内置与用户自定义的 theme/v2 设计 Token 主题。",
		TableComment: "Theme Studio 主题表；tokens 列保存完整 theme/v2 JSON 文档，内置主题以 owner_id='system' 与 type='built-in' 标识且只读。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "主题主键；内置主题为目录稳定 ID，自定义主题为 theme-<uuid> 形式的不可预测 ID。"},
			{Name: "owner_id", SQLType: "VARCHAR(64)", Comment: "主题属主平台用户 ID；'system' 表示平台内置主题，不建立外键以兼容私有化身份源。"},
			{Name: "name", SQLType: "VARCHAR(120)", Comment: "主题显示名；仅在列表与编辑器中展示，不作为唯一标识。"},
			{Name: "description", SQLType: "VARCHAR(512)", DefaultSQL: "''", Comment: "主题用途说明；缺省为空串，不保存敏感信息。"},
			{Name: "mode", SQLType: "VARCHAR(16)", DefaultSQL: "'light'", Comment: "主题模式，仅允许 light、dark 或 dual；dual 表示同时提供明暗两个变体。"},
			{Name: "visibility", SQLType: "VARCHAR(16)", DefaultSQL: "'private'", Comment: "主题可见性，仅允许 private 或 public；public 主题可被全部登录用户读取与克隆。"},
			{Name: "type", SQLType: "VARCHAR(16)", DefaultSQL: "'custom'", Comment: "主题类型，仅允许 built-in 或 custom；built-in 由服务端 seed 维护且只读。"},
			{Name: "tags", SQLType: "JSON", Comment: "主题标签 JSON 数组；用于目录筛选，元素为短字符串。"},
			{Name: "tokens", SQLType: "JSON", Comment: "完整 theme/v2 token 文档 JSON；写入前必须通过服务端 theme/v2 校验（含 WCAG 对比度门槛）。"},
			{Name: "component_libraries", SQLType: "JSON", Comment: "主题声明适配的组件库稳定 ID JSON 数组，例如 naive-ui、element-plus。"},
			{Name: "seed_color", SQLType: "VARCHAR(16)", DefaultSQL: "''", Comment: "生成主题时使用的种子色 hex；内置主题记录 accent 锚点，允许为空串。"},
			{Name: "version", SQLType: "INT", DefaultSQL: "1", Comment: "主题乐观锁版本号，必须大于 0；每次成功更新递增 1 并写入 theme_versions。"},
			{Name: "parent_id", SQLType: "VARCHAR(64)", DefaultSQL: "''", Comment: "克隆来源主题 ID；全新主题为''，不建立自外键以便来源删除后保留审计线索。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "主题创建 UTC 时间，精确到微秒；创建后不得改写。"},
			{Name: "updated_at", SQLType: "DATETIME(6)", Comment: "主题最近更新 UTC 时间，精确到微秒；随每次成功更新推进。"},
		},
		Indexes: []SchemaIndex{
			{Name: "ix_themes_owner", Columns: []string{"owner_id"}},
			{Name: "ix_themes_visibility", Columns: []string{"visibility"}},
		},
		Checks: []SchemaCheck{
			{Name: "chk_themes_mode", Expression: "mode IN ('light', 'dark', 'dual')"},
			{Name: "chk_themes_visibility", Expression: "visibility IN ('private', 'public')"},
			{Name: "chk_themes_type", Expression: "type IN ('built-in', 'custom')"},
			{Name: "chk_themes_version", Expression: "version > 0"},
		},
	}
}

func themeVersionsTable() SchemaTable {
	return SchemaTable{
		Name: "theme_versions", Purpose: "保存主题每次成功更新的不可变 theme/v2 快照。",
		TableComment: "主题版本表；同一主题内 version 唯一，快照创建后不可改写，供历史查看与后续回滚能力使用。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "主题版本主键；应用生成的不可预测字符串 ID，供排障与审计关联。"},
			{Name: "theme_id", SQLType: "VARCHAR(64)", Comment: "所属主题 ID，引用 themes.id；不建立外键，由存储层在删除主题时同事务清理。"},
			{Name: "version", SQLType: "INT", Comment: "主题内单调递增版本号，必须大于 0；与 themes.version 的成功写入一一对应。"},
			{Name: "tokens", SQLType: "JSON", Comment: "该版本完整 theme/v2 token 文档 JSON 快照；创建后不可变。"},
			{Name: "created_by", SQLType: "VARCHAR(64)", Comment: "写入该版本的平台用户 ID；不保存会话或令牌信息。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "版本创建 UTC 时间，精确到微秒；创建后不得改写。"},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_theme_version", Columns: []string{"theme_id", "version"}, Unique: true},
		},
		Checks: []SchemaCheck{
			{Name: "chk_theme_versions_version", Expression: "version > 0"},
		},
	}
}
