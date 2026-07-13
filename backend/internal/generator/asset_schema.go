package generator

import (
	"fmt"
	"strings"
)

// AssetSchemaResponse 是私有化部署 schema 接口的响应结构。
//
// SQL 字段会被迁移接口直接执行，因此它不仅是展示文档，也是实际建表来源。
type AssetSchemaResponse struct {
	Engine        string       `json:"engine"`
	Version       string       `json:"version"`
	MigrationPath string       `json:"migrationPath"`
	Tables        []AssetTable `json:"tables"`
	SQL           string       `json:"sql"`
}

// AssetTable 描述一张私有化部署表。
//
// Columns、ColumnComments、Indexes 继续保留原有形状和 JSON 字段名，兼容现有前端、
// API 调用方与 001 迁移等值测试。新增的 Definitions、ForeignKeys、Checks 提供后续
// 迁移所需的完整结构化语义，避免通过旧字符串列表反向猜测数据库约束。
type AssetTable struct {
	Name              string             `json:"name"`
	Purpose           string             `json:"purpose"`
	TableComment      string             `json:"tableComment"`
	CharacterSet      string             `json:"characterSet"`
	Collation         string             `json:"collation"`
	Columns           []string           `json:"columns"`
	ColumnComments    map[string]string  `json:"columnComments"`
	Indexes           []string           `json:"indexes"`
	ColumnDefinitions []SchemaColumn     `json:"columnDefinitions"`
	IndexDefinitions  []SchemaIndex      `json:"indexDefinitions"`
	ForeignKeys       []SchemaForeignKey `json:"foreignKeys"`
	Checks            []SchemaCheck      `json:"checks"`
}

// AssetSchema 返回当前版本的私有化部署数据库模型。
//
// 这个函数是 /api/private-deployment/schema 和迁移计划的共同入口，维护表结构时
// 应同步检查 deployments/mysql/001_private_asset_model.sql 是否与生成结果一致。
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

// assetTables 定义平台私有化部署的全部基础表。
//
// 表按业务域排列：账号权限、模板资产、项目生成、预览部署、审计。这样生成的 SQL
// 也更方便人工阅读和数据库初始化排查。
func assetTables() []AssetTable {
	return []AssetTable{
		assetTable("yk_users", "Platform accounts for private deployments.", "平台用户账号表，保存私有化部署控制台的登录身份、角色归属和账号状态。", []string{"id", "email", "display_name", "role_id", "password_hash", "status", "last_login_at", "created_at", "updated_at"}, []string{"email", "role_id"}),
		assetTable("yk_roles", "Platform roles used by administrators, template editors, and deployment operators.", "平台角色表，定义管理员、模板维护者、部署操作员等角色及其权限集合。", []string{"id", "name", "label", "description", "permission_codes_json", "created_at", "updated_at"}, []string{"name"}),
		assetTable("yk_permissions", "Named platform permissions for generation, asset governance, deployment, and settings.", "平台权限点表，记录可被角色引用的稳定权限编码，用于后端接口授权。", []string{"id", "code", "label", "scope", "description", "created_at"}, []string{"code", "scope"}),
		assetTable("yk_sessions", "Platform login sessions and expiration state for private console access.", "平台登录会话表，保存服务端会话状态、过期时间和最近访问时间。", []string{"id", "user_id", "token_hash", "status", "expires_at", "last_seen_at", "created_at"}, []string{"user_id", "token_hash", "expires_at"}),
		assetTable("yk_template_families", "Governed template families such as marketing, portals, ecommerce, and dashboards.", "模板家族表，按官网、门户、电商、看板等产品类型组织模板资产。", []string{"id", "label", "category", "description", "examples_json", "use_cases_json", "tags_json", "created_at", "updated_at"}, []string{"category"}),
		assetTable("yk_templates", "Template records with family, prototype, compatibility, and governance metadata.", "模板资产主表，保存模板原型、版本、负责人、风险等级和完整资产元数据。", []string{"id", "family_id", "prototype", "label", "description", "category", "status", "version", "owner", "risk_level", "asset_json", "created_at", "updated_at"}, []string{"family_id", "status"}),
		assetTable("yk_template_versions", "Versioned template payloads for rollback, review, and commercial governance.", "模板版本表，记录每次发布或评审的模板快照，支持回滚和治理审计。", []string{"id", "template_id", "version", "status", "asset_json", "created_by", "created_at"}, []string{"template_id", "version"}),
		assetTable("yk_industry_packs", "Industry defaults that adapt template prototypes without duplicating full source trees.", "行业包表，为教育、制造、餐饮等行业保存默认变量、推荐模板和预设组合。", []string{"id", "label", "description", "sectors_json", "recommended_families_json", "default_variables_json", "sections_json", "presets_json", "created_at", "updated_at"}, []string{"label"}),
		assetTable("yk_presets", "Composable feature presets such as auth, i18n, data table, booking, and analytics.", "功能预设表，保存登录外壳、国际化、数据表格、分析卡片等可组合功能能力。", []string{"id", "label", "description", "status", "tags_json", "asset_json", "created_at", "updated_at"}, []string{"status"}),
		assetTable("yk_themes", "Built-in and custom design token themes for generated projects.", "主题资产表，保存内置和自定义设计 Token 主题，用于生成项目的视觉风格。", []string{"id", "label", "mode", "type", "tokens_json", "tags_json", "created_at", "updated_at"}, []string{"mode", "type"}),
		assetTable("yk_projects", "Saved generated project intents, selected assets, and current blueprint summary.", "项目记录表，保存每次生成的项目意图、选中的模板/行业包/技术栈和变量。", []string{"id", "name", "description", "template_id", "industry_pack_id", "stack_json", "features_json", "variables_json", "status", "created_by", "created_at", "updated_at"}, []string{"template_id", "industry_pack_id", "status"}),
		assetTable("yk_generation_runs", "Every generate, package, or local write run with quality results and artifacts.", "生成运行记录表，记录生成、打包、本地写入等动作的质量检查结果和产物路径。", []string{"id", "project_id", "mode", "status", "quality_json", "artifact_path", "file_count", "created_by", "created_at"}, []string{"project_id", "status"}),
		assetTable("yk_preview_sessions", "Local preview worker sessions, ports, process metadata, logs, and cleanup state.", "预览会话表，记录本地预览进程、端口、工作目录、日志和过期清理状态。", []string{"id", "project_id", "status", "url", "runtime", "pid", "port", "command_json", "workspace_dir", "log_path", "file_count", "expires_at", "created_by", "created_at", "updated_at"}, []string{"project_id", "status", "expires_at"}),
		assetTable("yk_deploy_targets", "Local static, local Docker, and SSH deployment targets for private customer environments.", "部署目标表，保存本地静态、Docker、SSH 等私有化部署目标及连接配置引用。", []string{"id", "name", "type", "status", "description", "host", "port", "url", "username", "credential_ref", "settings_json", "created_by", "created_at", "updated_at"}, []string{"type", "host", "status"}),
		assetTable("yk_deployment_runs", "Deployment attempts with target, process metadata, logs, artifacts, and resulting endpoint.", "部署运行记录表，记录每次部署尝试的目标、进程、日志、产物路径和访问地址。", []string{"id", "project_id", "deploy_target_id", "target_name", "target_type", "status", "runtime", "url", "pid", "port", "command_json", "workspace_dir", "artifact_path", "log_path", "file_count", "created_by", "created_at", "updated_at"}, []string{"project_id", "deploy_target_id", "status"}),
		assetTable("yk_audit_events", "Security and governance audit trail for assets, users, generation, and deployments.", "审计事件表，记录用户、权限、模板、生成、预览、部署等关键动作的安全审计轨迹。", []string{"id", "actor_id", "action", "resource_type", "resource_id", "detail_json", "created_at"}, []string{"actor_id", "action", "resource_type"}),
	}
}

// assetTable 是表定义的轻量构造器，集中补齐字段注释。
func assetTable(name string, purpose string, tableComment string, columns []string, indexes []string) AssetTable {
	comments := columnComments(columns)
	columnDefinitions := make([]SchemaColumn, 0, len(columns))
	for _, column := range columns {
		sqlType, nullable := explicitColumnType(columnType(column))
		columnDefinitions = append(columnDefinitions, SchemaColumn{
			Name:     column,
			SQLType:  sqlType,
			Nullable: nullable,
			Comment:  comments[column],
		})
	}

	indexDefinitions := make([]SchemaIndex, 0, len(indexes))
	for _, column := range indexes {
		indexDefinitions = append(indexDefinitions, SchemaIndex{
			Name:    "idx_" + name + "_" + column,
			Columns: []string{column},
		})
	}

	return AssetTable{
		Name:              name,
		Purpose:           purpose,
		TableComment:      tableComment,
		CharacterSet:      DefaultSchemaCharacterSet,
		Collation:         DefaultSchemaCollation,
		Columns:           columns,
		ColumnComments:    comments,
		Indexes:           indexes,
		ColumnDefinitions: columnDefinitions,
		IndexDefinitions:  indexDefinitions,
		ForeignKeys:       []SchemaForeignKey{},
		Checks:            []SchemaCheck{},
	}
}

// explicitColumnType 把 001 基线沿用的“类型 + 可空性”字符串拆成结构化列属性。
// 该转换只服务于兼容层：旧 Columns、Indexes 与生成 SQL 保持不变，后续迁移则可以直接
// 声明 SchemaColumn，避免继续依赖字段名推断数据库行为。
func explicitColumnType(legacyType string) (sqlType string, nullable bool) {
	switch {
	case strings.HasSuffix(legacyType, " NOT NULL"):
		return strings.TrimSuffix(legacyType, " NOT NULL"), false
	case strings.HasSuffix(legacyType, " NULL"):
		return strings.TrimSuffix(legacyType, " NULL"), true
	default:
		return legacyType, false
	}
}

// assetSchemaSQL 把表元数据渲染成可执行的 MySQL DDL。
func assetSchemaSQL(tables []AssetTable) string {
	var statements []string
	for _, table := range tables {
		statements = append(statements, createTableSQL(table))
	}
	return strings.Join(statements, "\n\n") + "\n"
}

// createTableSQL 生成单张表的 CREATE TABLE 语句。
//
// 字段注释和表注释都在这里落到 MySQL COMMENT 语法，确保接口返回的 SQL 与磁盘迁移脚本一致。
func createTableSQL(table AssetTable) string {
	sql, err := RenderCreateTable(SchemaTable{
		Name:         table.Name,
		Purpose:      table.Purpose,
		TableComment: table.TableComment,
		CharacterSet: table.CharacterSet,
		Collation:    table.Collation,
		Columns:      table.ColumnDefinitions,
		Indexes:      table.IndexDefinitions,
		ForeignKeys:  table.ForeignKeys,
		Checks:       table.Checks,
	})
	if err != nil {
		// AssetSchema 是编译进服务的静态元数据。这里选择立即失败，避免配置错误被包装成
		// 看似可执行的 001 SQL 并延迟到客户数据库迁移阶段才暴露。
		panic(fmt.Sprintf("render static asset schema table %q: %v", table.Name, err))
	}
	return sql
}

// columnType 根据统一字段命名约定推导 MySQL 类型。
//
// 生成器里大量表共享 id、status、*_json、*_at 等字段名；集中推导能减少重复 DDL，
// 也能让新增表默认遵循同一套私有化部署数据规范。
func columnType(column string) string {
	switch {
	case column == "id":
		return "VARCHAR(64) NOT NULL"
	case column == "resource_id":
		return "VARCHAR(190) NOT NULL"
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

// columnComments 为每个字段生成中文业务注释。
//
// 大部分字段在不同表中语义一致，例如 status、created_at、asset_json；
// 少数需要更细粒度语义的字段通过 defaultColumnComment 单独说明。
func columnComments(columns []string) map[string]string {
	comments := map[string]string{}
	for _, column := range columns {
		comments[column] = defaultColumnComment(column)
	}
	return comments
}

// defaultColumnComment 返回字段级中文注释。
func defaultColumnComment(column string) string {
	switch column {
	case "id":
		return "主键 ID，使用业务可读的稳定字符串标识。"
	case "email":
		return "平台用户登录邮箱，私有化部署内应保持唯一。"
	case "display_name":
		return "平台用户显示名称，用于界面展示和审计识别。"
	case "role_id":
		return "用户关联的平台角色 ID，对应 yk_roles.id。"
	case "password_hash":
		return "用户密码哈希值，只保存不可逆哈希，不保存明文密码。"
	case "status":
		return "记录状态，如 active、draft、published、running、failed、stopped 等。"
	case "last_login_at":
		return "用户最近一次成功登录时间。"
	case "created_at":
		return "记录创建时间。"
	case "updated_at":
		return "记录最后更新时间。"
	case "name":
		return "内部名称或业务名称，用于后台识别。"
	case "label":
		return "面向用户展示的名称。"
	case "description":
		return "业务描述，说明该记录的用途和适用范围。"
	case "permission_codes_json":
		return "角色包含的权限编码 JSON 数组，对应 yk_permissions.code。"
	case "code":
		return "稳定权限编码，后端接口授权时使用。"
	case "scope":
		return "权限所属业务域，如 templates、projects、deployments、settings。"
	case "user_id":
		return "会话所属用户 ID，对应 yk_users.id。"
	case "token_hash":
		return "会话令牌哈希值，只保存哈希，不保存浏览器持有的原始令牌。"
	case "expires_at":
		return "会话或预览任务过期时间，用于自动失效和清理。"
	case "last_seen_at":
		return "会话最近一次被验证或访问的时间。"
	case "category":
		return "资产分类，用于目录筛选和治理分组。"
	case "examples_json":
		return "模板家族示例 JSON 数组，描述典型页面或项目类型。"
	case "use_cases_json":
		return "适用场景 JSON 数组，用于推荐和筛选。"
	case "tags_json":
		return "标签 JSON 数组，用于搜索、筛选和治理标记。"
	case "family_id":
		return "模板所属家族 ID，对应 yk_template_families.id。"
	case "prototype":
		return "模板原型类型，如 official-site、admin-system、tool-site。"
	case "version":
		return "模板或资产版本号，用于发布、回滚和兼容性判断。"
	case "owner":
		return "资产负责人或维护团队。"
	case "risk_level":
		return "模板风险等级，用于私有化交付前的治理检查。"
	case "asset_json":
		return "完整资产快照 JSON，保存模板、预设或主题的结构化元数据。"
	case "template_id":
		return "关联模板 ID，对应 yk_templates.id。"
	case "created_by":
		return "创建该记录的平台用户 ID，用于权限过滤和审计追踪。"
	case "sectors_json":
		return "行业细分 JSON 数组，如教育、制造、餐饮等。"
	case "recommended_families_json":
		return "推荐模板家族 JSON 数组，用于行业包默认推荐。"
	case "default_variables_json":
		return "行业包默认变量 JSON，用于填充品牌、文案和业务字段。"
	case "sections_json":
		return "行业推荐页面区块 JSON，用于生成内容结构。"
	case "presets_json":
		return "行业默认功能预设 JSON 数组。"
	case "mode":
		return "运行或主题模式，如 light、dark、download、local。"
	case "type":
		return "资产或部署目标类型，用于区分不同实现方式。"
	case "tokens_json":
		return "设计 Token JSON，包含颜色、字体、间距等主题变量。"
	case "industry_pack_id":
		return "项目使用的行业包 ID，对应 yk_industry_packs.id。"
	case "stack_json":
		return "项目技术栈 JSON，记录前端、后端和兼容性选择。"
	case "features_json":
		return "项目功能选择 JSON，记录登录、看板、数据表等功能项。"
	case "variables_json":
		return "项目变量 JSON，保存模板宏替换所需的品牌、文案和配置。"
	case "project_id":
		return "关联项目 ID，对应 yk_projects.id。"
	case "quality_json":
		return "生成质量检查 JSON，记录宏覆盖、文件数量、主题选择等结果。"
	case "artifact_path":
		return "生成或部署产物路径，用于下载、部署和排查。"
	case "file_count":
		return "本次生成、预览或部署涉及的文件数量。"
	case "url":
		return "预览或部署后的访问地址。"
	case "runtime":
		return "执行运行时类型，如 static-preview、local-static。"
	case "pid":
		return "本地运行进程 ID，用于停止和排查。"
	case "port":
		return "本地预览或部署进程监听端口。"
	case "command_json":
		return "启动命令 JSON 数组，用于审计、排查和复现。"
	case "workspace_dir":
		return "运行工作目录，保存临时预览或部署文件。"
	case "log_path":
		return "任务日志文件路径。"
	case "target_name":
		return "部署目标显示名称，作为运行快照保存。"
	case "target_type":
		return "部署目标类型快照，如 local-static、local-docker、ssh。"
	case "host":
		return "部署目标主机地址。"
	case "username":
		return "连接部署目标时使用的用户名。"
	case "credential_ref":
		return "部署凭据引用，不直接保存密钥明文。"
	case "settings_json":
		return "部署目标配置 JSON，用于保存路径、环境变量等扩展设置。"
	case "deploy_target_id":
		return "关联部署目标 ID，对应 yk_deploy_targets.id。"
	case "actor_id":
		return "执行动作的平台用户 ID。"
	case "action":
		return "审计动作编码，如 auth.login、projects.generate、deployments.run。"
	case "resource_type":
		return "被操作资源类型，如 user、template、project、deployment。"
	case "resource_id":
		return "被操作资源 ID 或业务标识。"
	case "detail_json":
		return "审计详情 JSON，保存错误原因、目标地址、模板 ID 等上下文。"
	default:
		return "业务字段，保存该记录的扩展信息。"
	}
}

// escapeSQLComment 转义 MySQL COMMENT 字符串中的反斜杠和单引号。
// 先处理反斜杠可避免其改变后续引号的解析方式，再使用 SQL 标准的双单引号表示字面量引号。
func escapeSQLComment(comment string) string {
	comment = strings.ReplaceAll(comment, `\`, `\\`)
	return strings.ReplaceAll(comment, "'", "''")
}
