package generator

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
)

const (
	builderMigrationVersion  = "002"
	builderMigrationName     = "builder_persistence"
	builderMigrationUpPath   = "deployments/mysql/002_builder_persistence.up.sql"
	builderMigrationDownPath = "deployments/mysql/002_builder_persistence.down.sql"
)

// MigrationDefinition 是迁移执行器可以安全消费的不可变版本元数据。
//
// Version 和 Name 提供稳定身份；UpPath、DownPath 指向版本控制中的审计副本；UpSQL、
// DownSQL 是由静态 schema 元数据生成的规范字节；两个 Checksum 是对应 SQL 完整字节的
// SHA-256 小写十六进制摘要。Task 3 的 runner 应在执行前比对磁盘内容和摘要，禁止把请求
// 参数或运行时拼接内容注入这些字段。
type MigrationDefinition struct {
	Version      string
	Name         string
	UpPath       string
	DownPath     string
	UpSQL        string
	DownSQL      string
	UpChecksum   string
	DownChecksum string
	// Tables 是生成 UpSQL 的完整、受版本控制 schema contract；每次返回均为深拷贝，
	// 供迁移执行器在 DDL 后从 information_schema 验收真实结构。
	Tables []SchemaTable
}

// BuilderPersistenceMigration 返回 Builder 持久化域的 002 迁移。
//
// 每次调用都从同一组有序静态定义渲染 SQL，并在返回前完成单表与集合级校验。静态定义
// 无效代表发布产物本身有缺陷，因此这里主动 panic，避免 runner 执行部分 DDL 后才发现问题。
func BuilderPersistenceMigration() MigrationDefinition {
	tables := builderPersistenceTables()
	if err := validateSchemaCollection(tables); err != nil {
		panic(fmt.Sprintf("validate builder persistence migration %s: %v", builderMigrationVersion, err))
	}

	upSQL := renderSchemaCollection(tables)
	downSQL := builderPersistenceDownSQL()
	return MigrationDefinition{
		Version:      builderMigrationVersion,
		Name:         builderMigrationName,
		UpPath:       builderMigrationUpPath,
		DownPath:     builderMigrationDownPath,
		UpSQL:        upSQL,
		DownSQL:      downSQL,
		UpChecksum:   migrationChecksum(upSQL),
		DownChecksum: migrationChecksum(downSQL),
		Tables:       cloneSchemaTables(tables),
	}
}

func cloneSchemaTables(tables []SchemaTable) []SchemaTable {
	payload := make([]SchemaTable, len(tables))
	for i, table := range tables {
		payload[i] = table
		payload[i].Columns = append([]SchemaColumn(nil), table.Columns...)
		payload[i].Indexes = append([]SchemaIndex(nil), table.Indexes...)
		for j := range payload[i].Indexes {
			payload[i].Indexes[j].Columns = append([]string(nil), table.Indexes[j].Columns...)
		}
		payload[i].ForeignKeys = append([]SchemaForeignKey(nil), table.ForeignKeys...)
		for j := range payload[i].ForeignKeys {
			payload[i].ForeignKeys[j].Columns = append([]string(nil), table.ForeignKeys[j].Columns...)
			payload[i].ForeignKeys[j].ReferenceColumns = append([]string(nil), table.ForeignKeys[j].ReferenceColumns...)
		}
		payload[i].Checks = append([]SchemaCheck(nil), table.Checks...)
	}
	return payload
}

// MigrationInfrastructureSQL 只定义跨版本共用的迁移台账。
//
// runner 必须先执行本 SQL，再执行 002。该表不属于任何业务版本，因此 002 的 up/down
// 都不得创建或删除它；回滚 002 只删除对应 version 行，保留其他版本的审计记录。
func MigrationInfrastructureSQL() string {
	return "CREATE TABLE IF NOT EXISTS yk_schema_migrations (\n" +
		"  version VARCHAR(32) NOT NULL COMMENT '迁移版本主键，例如 002；由 runner 按字符串精确匹配，禁止复用或改写已发布版本。',\n" +
		"  name VARCHAR(190) NOT NULL COMMENT '迁移稳定名称，用于运维审计和故障定位；同一 version 只能对应一个名称。',\n" +
		"  checksum CHAR(64) NOT NULL COMMENT '已执行迁移 UpSQL 完整字节的 SHA-256 小写十六进制摘要；runner 用它检测发布后脚本漂移。',\n" +
		"  down_checksum CHAR(64) NOT NULL COMMENT '配套 down SQL 完整字节的 SHA-256 小写十六进制摘要，用于回滚前完整性核验。',\n" +
		"  applied_at DATETIME(6) NOT NULL COMMENT '迁移成功提交的 UTC 时间，精确到微秒；由 runner 在成功后写入。',\n" +
		"  execution_ms BIGINT UNSIGNED NOT NULL COMMENT '迁移 UpSQL 从开始执行到成功提交的耗时毫秒数；无符号类型保证记录值非负，用于运维观测。',\n" +
		"  PRIMARY KEY (version)\n" +
		") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='数据库迁移台账，记录已成功应用的版本及规范 SQL 摘要；由迁移基础设施管理，不属于 002 业务表。';\n"
}

// builderPersistenceTables 按满足外键依赖的创建顺序定义 002 的八张业务表。
func builderPersistenceTables() []SchemaTable {
	tables := []SchemaTable{
		builderDocumentsTable(),
		builderPagesTable(),
		builderCommandReceiptsTable(),
		builderVersionsTable(),
		builderTemplatesTable(),
		builderTemplateVersionsTable(),
		mediaAssetsTable(),
		builderAssetReferencesTable(),
	}
	for index := range tables {
		tables[index].CharacterSet = DefaultSchemaCharacterSet
		tables[index].Collation = DefaultSchemaCollation
	}
	return tables
}

func builderDocumentsTable() SchemaTable {
	return SchemaTable{
		Name:         "yk_builder_documents",
		Purpose:      "保存每个项目唯一的 Builder 当前文档、并发修订号和全局配置。",
		TableComment: "Builder 当前文档表；每个 yk_projects 项目最多一条记录，作为页面、版本、命令回执和资产引用的聚合根。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "Builder 文档主键；使用应用生成的稳定字符串 ID，被页面、版本、命令回执和资产引用表关联。"},
			{Name: "project_id", SQLType: "VARCHAR(64)", Comment: "所属项目 ID，必须引用 001 的 yk_projects.id；唯一约束保证一个项目只有一个当前 Builder 文档，删除项目时级联清理。"},
			{Name: "template_package_id", SQLType: "VARCHAR(190)", Comment: "创建文档时采用的模板包稳定标识；保存逻辑来源，不建立强外键，以允许模板包升级、下线或跨环境迁移。"},
			{Name: "source_template_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "可选的来源 Builder 模板 ID；仅记录溯源快照，不建立强外键，NULL 表示文档并非由已登记模板创建。"},
			{Name: "source_template_version_number", SQLType: "BIGINT UNSIGNED", Nullable: true, Comment: "可选的来源模板版本号；与 source_template_id 共同描述创建快照，NULL 表示无可追溯版本且不随模板后续发布变化。"},
			{Name: "schema_version", SQLType: "INT UNSIGNED", Comment: "文档 JSON 结构版本，必须大于 0；用于后端选择兼容解析器和后续结构升级策略。"},
			{Name: "revision", SQLType: "BIGINT UNSIGNED", Comment: "文档聚合根的单调递增修订号；命令以它进行乐观并发校验，初始值和增长规则由仓储层管理。"},
			{Name: "status", SQLType: "VARCHAR(32)", Comment: "文档生命周期状态，仅允许 draft 或 archived；draft 可编辑，archived 只用于保留和审计。"},
			{Name: "default_theme_id", SQLType: "VARCHAR(190)", Nullable: true, Comment: "文档默认主题稳定标识；NULL 表示使用模板包或运行时默认主题，不建立强外键以支持外部主题提供方。"},
			{Name: "global_settings_json", SQLType: "JSON", Comment: "文档级全局设置 JSON 对象，例如品牌、SEO 和布局默认值；必须是有效 JSON，具体结构由 schema_version 约束。"},
			{Name: "data_sources_json", SQLType: "JSON", Comment: "文档可用数据源声明 JSON；保存配置和绑定元数据，不保存运行时密钥明文，结构由 schema_version 解释。"},
			{Name: "asset_ids_json", SQLType: "JSON", Comment: "文档引用资产 ID 的冗余 JSON 快照，用于快速加载与兼容旧客户端；权威关联由 yk_builder_asset_references 维护。"},
			{Name: "created_by", SQLType: "VARCHAR(64)", Nullable: true, Comment: "创建文档的用户或服务主体 ID；NULL 表示系统初始化，当前阶段不建立账号强外键以兼容私有化身份来源。"},
			{Name: "updated_by", SQLType: "VARCHAR(64)", Nullable: true, Comment: "最近修改文档的用户或服务主体 ID；NULL 表示系统任务，随成功写入同步更新用于审计。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "文档创建 UTC 时间，精确到微秒；由应用统一写入，不依赖数据库会话时区。"},
			{Name: "updated_at", SQLType: "DATETIME(6)", Comment: "文档最近成功修改的 UTC 时间，精确到微秒；与 revision 同步推进以支持缓存失效和审计。"},
		},
		Indexes: []SchemaIndex{
			// project_id 的唯一索引同时落实“项目即聚合根”的一对一关系，并为外键提供索引。
			{Name: "uq_builder_documents_project", Columns: []string{"project_id"}, Unique: true},
		},
		ForeignKeys: []SchemaForeignKey{
			// 项目删除后文档及其后续级联数据不再有业务意义，因此明确采用 CASCADE。
			{Name: "fk_builder_documents_project", Columns: []string{"project_id"}, ReferenceTable: "yk_projects", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"},
		},
		Checks: []SchemaCheck{
			// schema_version 拒绝无法路由解析器的 0 值，status 则把文档状态机限制在 Phase 2 已定义集合。
			{Name: "chk_builder_documents_schema_version", Expression: "schema_version > 0"},
			{Name: "chk_builder_documents_status", Expression: "status IN ('draft', 'archived')"},
		},
	}
}

func builderPagesTable() SchemaTable {
	return SchemaTable{
		Name:         "yk_builder_pages",
		Purpose:      "把 Builder 文档拆分为可独立并发编辑、排序和路由的页面记录。",
		TableComment: "Builder 页面表；页面键、路由和排序位置在文档内唯一，并提供 (document_id,id) 候选键供跨表聚合归属校验。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "页面主键；使用稳定字符串 ID，并与 document_id 组成候选键供资产引用强制校验聚合归属。"},
			{Name: "document_id", SQLType: "VARCHAR(64)", Comment: "所属 Builder 文档 ID，引用 yk_builder_documents.id；文档删除时页面级联删除。"},
			{Name: "page_key", SQLType: "VARCHAR(190)", Comment: "页面在文档内的稳定业务键；同一文档内唯一，重命名标题或路由时应保持不变。"},
			{Name: "route_path", SQLType: "VARCHAR(512)", Comment: "页面真实应用路由，例如 /about；同一文档内唯一，必须由业务层规范为可发布的绝对路径。"},
			{Name: "title", SQLType: "VARCHAR(190)", Comment: "页面显示标题，用于编辑器导航和默认页面元数据；允许业务层按语言或模板策略更新。"},
			{Name: "sort_order", SQLType: "INT", Comment: "页面在文档导航中的有序位置；同一文档内唯一，业务层负责重排并避免整数溢出。"},
			{Name: "page_revision", SQLType: "BIGINT UNSIGNED", Comment: "页面级单调递增修订号；用于页面命令的细粒度乐观锁，避免无关页面互相阻塞。"},
			{Name: "page_json", SQLType: "JSON", Comment: "完整页面节点树和页面级设置 JSON；必须符合所属文档 schema_version 对应的结构约束。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "页面创建 UTC 时间，精确到微秒，由应用统一写入。"},
			{Name: "updated_at", SQLType: "DATETIME(6)", Comment: "页面最近成功修改的 UTC 时间，精确到微秒，并与 page_revision 同步推进。"},
		},
		Indexes: []SchemaIndex{
			// 前三个复合唯一索引稳定页面身份、发布路由和导航顺序；document_id+id
			// 则为资产引用复合外键提供候选键，确保被引用页面属于同一文档聚合。
			{Name: "uq_builder_pages_document_key", Columns: []string{"document_id", "page_key"}, Unique: true},
			{Name: "uq_builder_pages_document_route", Columns: []string{"document_id", "route_path"}, Unique: true},
			{Name: "uq_builder_pages_document_sort", Columns: []string{"document_id", "sort_order"}, Unique: true},
			{Name: "uq_builder_pages_document_id", Columns: []string{"document_id", "id"}, Unique: true},
		},
		ForeignKeys: []SchemaForeignKey{
			// 页面是文档聚合内部实体，文档删除后没有独立保留价值，因此采用 CASCADE。
			{Name: "fk_builder_pages_document", Columns: []string{"document_id"}, ReferenceTable: "yk_builder_documents", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"},
		},
	}
}

func builderCommandReceiptsTable() SchemaTable {
	return SchemaTable{
		Name:         "yk_builder_command_receipts",
		Purpose:      "持久化 Builder 写命令的幂等状态、租约和响应，支持安全重试。",
		TableComment: "Builder 命令回执表；以文档和幂等键去重请求，page_id 仅作诊断定位且不因页面删除丢失审计记录。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "命令回执主键；使用稳定字符串 ID 便于日志、追踪链路和人工排障关联。"},
			{Name: "document_id", SQLType: "VARCHAR(64)", Comment: "命令作用的 Builder 文档 ID，引用 yk_builder_documents.id；文档删除时回执级联清理。"},
			{Name: "idempotency_key", SQLType: "VARCHAR(190)", Comment: "客户端提供的幂等键；仅在同一 document_id 内唯一，相同键必须代表同一请求指纹。"},
			{Name: "request_fingerprint", SQLType: "CHAR(64)", Comment: "规范化请求字节的 SHA-256 小写十六进制摘要；用于拒绝同一幂等键承载不同命令。"},
			{Name: "status", SQLType: "VARCHAR(32)", Comment: "命令状态，仅允许 processing、completed 或 failed；状态转换由仓储事务原子维护。"},
			{Name: "base_revision", SQLType: "BIGINT UNSIGNED", Comment: "执行命令前客户端声明的文档修订号；用于聚合根级乐观并发校验。"},
			{Name: "result_revision", SQLType: "BIGINT UNSIGNED", Nullable: true, Comment: "命令完成后生成的文档修订号；processing 时为 NULL，失败且未修改文档时也可为 NULL。"},
			{Name: "page_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "可选目标页面 ID，仅作为命令诊断定位元数据且不建立外键；仓储写入时若非空必须验证页面属于同一 document，页面删除后回执继续按保留策略存在。"},
			{Name: "base_page_revision", SQLType: "BIGINT UNSIGNED", Nullable: true, Comment: "页面命令执行前的页面修订号；文档级命令或无需页面乐观锁时为 NULL。"},
			{Name: "result_page_revision", SQLType: "BIGINT UNSIGNED", Nullable: true, Comment: "页面命令完成后的页面修订号；processing、失败或文档级命令时可为 NULL。"},
			{Name: "client_session_id", SQLType: "VARCHAR(190)", Nullable: true, Comment: "可选客户端编辑会话标识，用于协同排障和行为追踪；不作为鉴权凭证或强关联。"},
			{Name: "processing_token", SQLType: "CHAR(64)", Nullable: true, Comment: "处理租约的随机 64 字符令牌；processing 时由执行者持有，完成或失败后可清空，防止过期执行者提交结果。"},
			{Name: "processing_expires_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "处理租约过期 UTC 时间，精确到微秒；仅 processing 状态需要，过期后允许安全接管。"},
			{Name: "request_json", SQLType: "JSON", Comment: "规范化后的原始命令请求 JSON；用于幂等重放校验、审计和故障复现，不保存密钥明文。"},
			{Name: "response_json", SQLType: "JSON", Nullable: true, Comment: "命令最终响应或结构化失败详情 JSON；processing 时为 NULL，completed 或 failed 后由事务写入。"},
			{Name: "expires_at", SQLType: "DATETIME(6)", Comment: "回执可被清理的 UTC 时间，精确到微秒；清理任务只删除超过保留期且非活跃处理中的记录。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "首次接收该幂等命令的 UTC 时间，精确到微秒且后续重试不得改写。"},
			{Name: "completed_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "命令进入 completed 或 failed 终态的 UTC 时间；processing 时必须为 NULL。"},
		},
		Indexes: []SchemaIndex{
			// 文档与幂等键构成业务唯一键，是原子抢占和重试读取的核心索引。
			{Name: "uq_builder_receipts_document_key", Columns: []string{"document_id", "idempotency_key"}, Unique: true},
			{Name: "idx_builder_receipts_expiry", Columns: []string{"expires_at"}},
			{Name: "idx_builder_receipts_processing_expiry", Columns: []string{"status", "processing_expires_at"}},
			{Name: "idx_builder_receipts_page", Columns: []string{"page_id"}},
		},
		ForeignKeys: []SchemaForeignKey{
			// 文档删除时清理整个聚合的回执；page_id 刻意不建外键，使页面删除后仍能按保留期
			// 保存幂等结果和诊断证据，仓储写入负责校验非空 page_id 的文档归属。
			{Name: "fk_builder_receipts_document", Columns: []string{"document_id"}, ReferenceTable: "yk_builder_documents", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"},
		},
		Checks: []SchemaCheck{
			// 数据库层只接受幂等协议的三个状态，具体租约与终态字段组合由事务仓储校验。
			{Name: "chk_builder_receipts_status", Expression: "status IN ('processing', 'completed', 'failed')"},
		},
	}
}

func builderVersionsTable() SchemaTable {
	return SchemaTable{
		Name:         "yk_builder_versions",
		Purpose:      "保存 Builder 文档的不可变发布或人工快照，用于历史查看与回滚。",
		TableComment: "Builder 文档版本表；同一文档的版本号和内容摘要分别唯一，快照创建后不得原地修改。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "文档版本主键；使用稳定字符串 ID，供发布记录、回滚操作和审计链路引用。"},
			{Name: "document_id", SQLType: "VARCHAR(64)", Comment: "版本所属 Builder 文档 ID，引用 yk_builder_documents.id；删除文档时历史版本级联清理。"},
			{Name: "version_number", SQLType: "BIGINT UNSIGNED", Comment: "文档内单调递增的版本号；与 document_id 组成唯一键，业务层负责原子分配。"},
			{Name: "source_revision", SQLType: "BIGINT UNSIGNED", Comment: "生成该不可变版本时的文档 revision，用于说明快照来源和判断回滚目标。"},
			{Name: "schema_version", SQLType: "INT UNSIGNED", Comment: "document_json 使用的结构版本，必须大于 0；读取历史快照时据此选择兼容解析器。"},
			{Name: "label", SQLType: "VARCHAR(190)", Nullable: true, Comment: "可选版本显示名称，例如 首次发布；NULL 表示仅使用 version_number 展示。"},
			{Name: "description", SQLType: "TEXT", Nullable: true, Comment: "可选版本说明，记录发布目的或关键变化；不承载机器可解析的结构数据。"},
			{Name: "document_json", SQLType: "JSON", Comment: "包含全局设置和全部页面的规范化不可变文档快照；结构由 schema_version 解释。"},
			{Name: "content_sha256", SQLType: "CHAR(64)", Comment: "规范化 document_json 字节的 SHA-256 小写十六进制摘要；用于去重、完整性校验和审计。"},
			{Name: "created_by", SQLType: "VARCHAR(64)", Nullable: true, Comment: "创建版本的用户或服务主体 ID；NULL 表示系统自动快照，不建立身份强外键。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "不可变版本创建 UTC 时间，精确到微秒；后续不得更新。"},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_builder_versions_document_number", Columns: []string{"document_id", "version_number"}, Unique: true},
			{Name: "uq_builder_versions_document_hash", Columns: []string{"document_id", "content_sha256"}, Unique: true},
		},
		ForeignKeys: []SchemaForeignKey{
			// 版本是文档聚合内不可变快照，聚合根删除时随之清理。
			{Name: "fk_builder_versions_document", Columns: []string{"document_id"}, ReferenceTable: "yk_builder_documents", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"},
		},
		Checks: []SchemaCheck{
			// 历史快照必须携带可识别的正数 schema 版本，避免生成无法解析的永久记录。
			{Name: "chk_builder_versions_schema_version", Expression: "schema_version > 0"},
		},
	}
}

func builderTemplatesTable() SchemaTable {
	return SchemaTable{
		Name:         "yk_builder_templates",
		Purpose:      "管理官方与个人 Builder 模板身份、所有权和当前发布版本。",
		TableComment: "Builder 模板主表；owner_scope 把 NULL 官方所有者规范化为 official，确保官方与个人模板 slug 都有可靠唯一作用域。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "Builder 模板主键；使用稳定字符串 ID，被模板版本和文档来源元数据引用。"},
			{Name: "template_package_id", SQLType: "VARCHAR(190)", Comment: "模板所属代码或资源包稳定标识；用于解析运行时资产，不建立强外键以支持跨环境安装。"},
			{Name: "owner_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "个人模板所有者 ID；kind=personal 时由业务保证有值，官方模板为 NULL，暂不绑定具体身份表。"},
			{Name: "owner_scope", SQLType: "VARCHAR(64)", GeneratedSQL: "COALESCE(owner_id, 'official')", GeneratedStorage: "STORED", Comment: "由 owner_id 持久生成的唯一作用域；NULL 规范为 official，避免 MySQL 唯一索引允许多个 NULL 导致官方 slug 重复。"},
			{Name: "kind", SQLType: "VARCHAR(32)", Comment: "模板所有权类型，仅允许 official 或 personal；与 owner_id 的可空语义通过检查约束保持一致。"},
			{Name: "name", SQLType: "VARCHAR(190)", Comment: "模板显示名称，用于选择器和管理界面；不承担 URL 或稳定身份语义。"},
			{Name: "slug", SQLType: "VARCHAR(190)", Comment: "模板在 owner_scope 内的稳定短标识；用于路由、导入导出和 API 定位。"},
			{Name: "description", SQLType: "TEXT", Nullable: true, Comment: "可选模板说明，描述适用场景和内容特点；NULL 表示尚未补充说明。"},
			{Name: "status", SQLType: "VARCHAR(32)", Comment: "模板生命周期状态，仅允许 draft、published 或 archived；发布状态变化由服务层校验当前版本。"},
			{Name: "current_version_number", SQLType: "BIGINT UNSIGNED", Nullable: true, Comment: "当前对外版本号；新建 draft 可为 NULL，发布模板时必须指向同模板已存在版本，由事务层保证。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "模板创建 UTC 时间，精确到微秒，由应用统一写入。"},
			{Name: "updated_at", SQLType: "DATETIME(6)", Comment: "模板元数据或当前版本最近变更的 UTC 时间，精确到微秒。"},
		},
		Indexes: []SchemaIndex{
			// owner_scope 是非空生成列，复合唯一索引不会受到 MySQL NULL 唯一语义影响。
			{Name: "uq_builder_templates_owner_slug", Columns: []string{"owner_scope", "slug"}, Unique: true},
			{Name: "idx_builder_templates_package", Columns: []string{"template_package_id"}},
			{Name: "idx_builder_templates_status", Columns: []string{"status"}},
		},
		Checks: []SchemaCheck{
			// kind、owner_id 和 status 共同落实官方/个人所有权模型，避免仅依赖应用层写入约定。
			{Name: "chk_builder_templates_kind", Expression: "kind IN ('official', 'personal')"},
			{Name: "chk_builder_templates_owner", Expression: "(kind = 'official' AND owner_id IS NULL) OR (kind = 'personal' AND owner_id IS NOT NULL)"},
			{Name: "chk_builder_templates_status", Expression: "status IN ('draft', 'published', 'archived')"},
		},
	}
}

func builderTemplateVersionsTable() SchemaTable {
	return SchemaTable{
		Name:         "yk_builder_template_versions",
		Purpose:      "保存每个 Builder 模板不可变、可发布和可复用的文档快照。",
		TableComment: "Builder 模板版本表；版本号和内容摘要在模板内唯一，个人模板与文档来源仅通过业务元数据关联而不建立反向强外键。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "模板版本主键；使用稳定字符串 ID，供发布、复制和审计流程引用。"},
			{Name: "template_id", SQLType: "VARCHAR(64)", Comment: "所属 Builder 模板 ID，引用 yk_builder_templates.id；删除模板时版本级联清理。"},
			{Name: "version_number", SQLType: "BIGINT UNSIGNED", Comment: "模板内单调递增版本号；与 template_id 组成唯一键，由发布事务原子分配。"},
			{Name: "schema_version", SQLType: "INT UNSIGNED", Comment: "document_json 的 Builder 结构版本，必须大于 0；实例化时据此执行兼容检查。"},
			{Name: "document_json", SQLType: "JSON", Comment: "规范化的不可变模板文档 JSON；包含可复制页面和全局设置，不保存用户运行时密钥。"},
			{Name: "content_sha256", SQLType: "CHAR(64)", Comment: "规范化 document_json 字节的 SHA-256 小写十六进制摘要；用于内容去重和完整性验证。"},
			{Name: "release_notes", SQLType: "TEXT", Nullable: true, Comment: "可选发布说明，记录模板版本变化和兼容提示；NULL 表示无额外说明。"},
			{Name: "created_by", SQLType: "VARCHAR(64)", Nullable: true, Comment: "创建模板版本的用户或服务主体 ID；NULL 表示系统导入，不建立身份强外键。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "模板版本创建 UTC 时间，精确到微秒；版本内容创建后不得原地更新。"},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_builder_template_versions_number", Columns: []string{"template_id", "version_number"}, Unique: true},
			{Name: "uq_builder_template_versions_hash", Columns: []string{"template_id", "content_sha256"}, Unique: true},
		},
		ForeignKeys: []SchemaForeignKey{
			// 模板版本不能脱离模板主记录存在，删除模板时按聚合边界级联清理。
			{Name: "fk_builder_template_versions_template", Columns: []string{"template_id"}, ReferenceTable: "yk_builder_templates", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"},
		},
		Checks: []SchemaCheck{
			// 正数 schema_version 确保实例化模板时总能选择明确的兼容解析路径。
			{Name: "chk_builder_template_versions_schema", Expression: "schema_version > 0"},
		},
	}
}

func mediaAssetsTable() SchemaTable {
	return SchemaTable{
		Name:         "yk_media_assets",
		Purpose:      "登记 Builder 可引用的媒体对象、内容摘要和存储位置。",
		TableComment: "媒体资产表；对象位置全局唯一，同一所有者下相同内容摘要唯一，实际二进制存放在受管对象存储。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "媒体资产主键；使用稳定字符串 ID，被 Builder 资产引用表关联。"},
			{Name: "owner_id", SQLType: "VARCHAR(64)", Comment: "资产所有者 ID，用于租户隔离、配额和去重作用域；当前不绑定具体身份表以兼容多种私有化主体。"},
			{Name: "kind", SQLType: "VARCHAR(32)", Comment: "媒体业务类型，例如 image、video、audio 或 document；具体允许值由服务层能力注册表校验。"},
			{Name: "mime_type", SQLType: "VARCHAR(190)", Comment: "经过服务端检测的标准 MIME 类型；不能仅信任上传文件名或客户端声明。"},
			{Name: "byte_size", SQLType: "BIGINT", Comment: "对象内容字节数，必须大于等于 0；用于配额、传输校验和存储统计。"},
			{Name: "storage_provider", SQLType: "VARCHAR(64)", Comment: "受管存储提供方稳定编码，例如 minio 或 cos；与 object_key 共同唯一定位物理对象。"},
			{Name: "object_key", SQLType: "VARCHAR(512)", Comment: "对象在 storage_provider 内的不可歧义键；不得保存临时签名 URL，删除物理对象前需检查引用。"},
			{Name: "sha256", SQLType: "CHAR(64)", Comment: "媒体原始内容的 SHA-256 小写十六进制摘要；同一 owner_id 内唯一，用于幂等上传和完整性校验。"},
			{Name: "width", SQLType: "INT UNSIGNED", Nullable: true, Comment: "可选像素宽度；仅适用于可探测尺寸的图像或视频，未知或不适用时为 NULL。"},
			{Name: "height", SQLType: "INT UNSIGNED", Nullable: true, Comment: "可选像素高度；仅适用于可探测尺寸的图像或视频，未知或不适用时为 NULL。"},
			{Name: "metadata_json", SQLType: "JSON", Nullable: true, Comment: "可选扩展元数据 JSON，例如时长、色彩空间或原始文件名；不得存放访问密钥或临时签名。"},
			{Name: "status", SQLType: "VARCHAR(32)", Comment: "资产处理状态，例如 pending、ready、failed 或 archived；允许值和转换由媒体服务层统一治理。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "资产登记 UTC 时间，精确到微秒；物理上传和记录提交需由服务层协调一致性。"},
			{Name: "updated_at", SQLType: "DATETIME(6)", Comment: "资产状态或元数据最近变更的 UTC 时间，精确到微秒；内容本身变化应创建新资产。"},
		},
		Indexes: []SchemaIndex{
			// 物理位置唯一避免两个逻辑记录争用同一对象；所有者内容唯一支持租户内幂等上传。
			{Name: "uq_media_assets_storage_object", Columns: []string{"storage_provider", "object_key"}, Unique: true},
			{Name: "uq_media_assets_owner_hash", Columns: []string{"owner_id", "sha256"}, Unique: true},
			{Name: "idx_media_assets_status", Columns: []string{"status"}},
		},
		Checks: []SchemaCheck{
			// byte_size 使用有符号 BIGINT 兼容任务约定，并以检查约束拒绝无业务意义的负数。
			{Name: "chk_media_assets_byte_size", Expression: "byte_size >= 0"},
		},
	}
}

func builderAssetReferencesTable() SchemaTable {
	return SchemaTable{
		Name:         "yk_builder_asset_references",
		Purpose:      "建立 Builder 文档、页面或节点属性到媒体资产的权威引用关系。",
		TableComment: "Builder 资产引用表；复合页面外键保证文档归属，page_scope 使用 VIRTUAL 兼容级联删除，节点与属性 scope 使用 STORED。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "资产引用主键；使用稳定字符串 ID，便于差量同步、审计和引用删除。"},
			{Name: "document_id", SQLType: "VARCHAR(64)", Comment: "引用所属 Builder 文档 ID，引用 yk_builder_documents.id；删除文档时所有引用级联删除。"},
			{Name: "asset_id", SQLType: "VARCHAR(64)", Comment: "被引用媒体资产 ID，引用 yk_media_assets.id；存在引用时限制删除资产，避免页面产生悬空资源。"},
			{Name: "page_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "可选页面 ID；与 document_id 组成复合外键引用 yk_builder_pages(document_id,id)，NULL 表示文档级引用，页面删除时页面范围引用级联删除。"},
			{Name: "node_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "可选页面节点稳定 ID；Phase 2 文档级引用为 NULL，后续节点级写入时与 page_id 一起定位节点。"},
			{Name: "property_path", SQLType: "VARCHAR(512)", Nullable: true, Comment: "可选节点属性路径，例如 props.cover.assetId；Phase 2 为 NULL，未来用于区分同一节点上的不同资产槽位。"},
			{Name: "page_scope", SQLType: "VARCHAR(64)", GeneratedSQL: "COALESCE(page_id, '')", GeneratedStorage: "VIRTUAL", Comment: "由 page_id 虚拟生成的非空去重作用域；因 page_id 复合外键使用 CASCADE，采用 VIRTUAL 兼容 MySQL 8.4，同时消除唯一索引的 NULL 漏洞。"},
			{Name: "node_scope", SQLType: "VARCHAR(64)", GeneratedSQL: "COALESCE(node_id, '')", GeneratedStorage: "STORED", Comment: "由 node_id 持久生成的非空去重作用域；未定位节点时规范为空字符串，为未来节点级引用保留结构。"},
			{Name: "property_scope", SQLType: "VARCHAR(512)", GeneratedSQL: "COALESCE(property_path, '')", GeneratedStorage: "STORED", Comment: "由 property_path 持久生成的非空去重作用域；未定位属性时规范为空字符串，确保相同范围引用可可靠去重。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "引用创建 UTC 时间，精确到微秒；用于资产使用审计和垃圾回收安全窗口判断。"},
		},
		Indexes: []SchemaIndex{
			// 唯一键使用生成列而非可空原列，保证文档级引用也遵守真正的唯一性。
			{Name: "uq_builder_asset_refs_scope", Columns: []string{"document_id", "page_scope", "node_scope", "property_scope", "asset_id"}, Unique: true},
			{Name: "idx_builder_asset_refs_asset", Columns: []string{"asset_id"}},
			{Name: "idx_builder_asset_refs_page", Columns: []string{"page_id"}},
		},
		ForeignKeys: []SchemaForeignKey{
			// 文档和页面删除可级联清理引用；复合页面外键同时保证 page_id 属于同一 document。
			// 资产删除必须 RESTRICT，防止仍被页面使用的对象失效。
			{Name: "fk_builder_asset_refs_document", Columns: []string{"document_id"}, ReferenceTable: "yk_builder_documents", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"},
			{Name: "fk_builder_asset_refs_asset", Columns: []string{"asset_id"}, ReferenceTable: "yk_media_assets", ReferenceColumns: []string{"id"}, OnDelete: "RESTRICT"},
			{Name: "fk_builder_asset_refs_page_document", Columns: []string{"document_id", "page_id"}, ReferenceTable: "yk_builder_pages", ReferenceColumns: []string{"document_id", "id"}, OnDelete: "CASCADE"},
		},
	}
}

// validateSchemaCollection 验证单次迁移中跨表才可判定的不变量。
//
// yk_projects(id) 是 001 已存在的唯一外部依赖，其类型也作为白名单契约显式保存。其余
// 外键必须指向本集合中更早声明的表；所有本地/父列类型必须一致。MySQL 禁止 STORED
// 生成列的基列使用 CASCADE/SET NULL，因此集合校验还会在渲染前拒绝该组合。
func validateSchemaCollection(tables []SchemaTable) error {
	externalTables := map[string]map[string]string{
		"yk_projects": {"id": "VARCHAR(64)"},
	}
	allTables := make(map[string]SchemaTable, len(tables))
	for index, table := range tables {
		if err := validateSchemaTable(table); err != nil {
			return fmt.Errorf("schema collection table %d %q is invalid: %w", index, table.Name, err)
		}
		if _, exists := allTables[table.Name]; exists {
			return fmt.Errorf("schema collection defines duplicate table %q at position %d", table.Name, index)
		}
		allTables[table.Name] = table
	}

	createdTables := make(map[string]SchemaTable, len(tables))
	constraintOwners := make(map[string]string)
	for index, table := range tables {
		localColumns := schemaColumnsByName(table)
		for _, foreignKey := range table.ForeignKeys {
			if owner, exists := constraintOwners[foreignKey.Name]; exists {
				return fmt.Errorf("table %q foreign key constraint %q is already defined by %s", table.Name, foreignKey.Name, owner)
			}
			constraintOwners[foreignKey.Name] = fmt.Sprintf("table %q foreign key", table.Name)
			if err := validateStoredGeneratedForeignKeyActions(table, foreignKey); err != nil {
				return err
			}

			referencedColumns, external := externalTables[foreignKey.ReferenceTable]
			if external {
				for position, column := range foreignKey.ReferenceColumns {
					referencedType, exists := referencedColumns[column]
					if !exists {
						return fmt.Errorf("table %q foreign key %q references unknown external column %q on table %q", table.Name, foreignKey.Name, column, foreignKey.ReferenceTable)
					}
					localColumn := localColumns[foreignKey.Columns[position]]
					if normalizeSQLType(localColumn.SQLType) != normalizeSQLType(referencedType) {
						return fmt.Errorf("table %q foreign key %q local column %q type %q does not match external table %q column %q type %q", table.Name, foreignKey.Name, localColumn.Name, localColumn.SQLType, foreignKey.ReferenceTable, column, referencedType)
					}
				}
				continue
			}

			referencedTable, exists := allTables[foreignKey.ReferenceTable]
			if !exists {
				return fmt.Errorf("table %q foreign key %q references unknown table %q", table.Name, foreignKey.Name, foreignKey.ReferenceTable)
			}
			if _, exists := createdTables[foreignKey.ReferenceTable]; !exists {
				return fmt.Errorf("table %q at position %d foreign key %q requires referenced table %q to be created before it", table.Name, index, foreignKey.Name, foreignKey.ReferenceTable)
			}
			internalReferencedColumns := schemaColumnsByName(referencedTable)
			for position, column := range foreignKey.ReferenceColumns {
				referencedColumn, exists := internalReferencedColumns[column]
				if !exists {
					return fmt.Errorf("table %q foreign key %q references unknown column %q on table %q", table.Name, foreignKey.Name, column, foreignKey.ReferenceTable)
				}
				localColumn := localColumns[foreignKey.Columns[position]]
				if normalizeSQLType(localColumn.SQLType) != normalizeSQLType(referencedColumn.SQLType) {
					return fmt.Errorf("table %q foreign key %q local column %q type %q does not match referenced table %q column %q type %q", table.Name, foreignKey.Name, localColumn.Name, localColumn.SQLType, foreignKey.ReferenceTable, referencedColumn.Name, referencedColumn.SQLType)
				}
			}
		}
		for _, check := range table.Checks {
			if owner, exists := constraintOwners[check.Name]; exists {
				return fmt.Errorf("table %q check constraint %q is already defined by %s", table.Name, check.Name, owner)
			}
			constraintOwners[check.Name] = fmt.Sprintf("table %q check", table.Name)
		}
		createdTables[table.Name] = table
	}
	return nil
}

func schemaColumnsByName(table SchemaTable) map[string]SchemaColumn {
	columns := make(map[string]SchemaColumn, len(table.Columns))
	for _, column := range table.Columns {
		columns[column.Name] = column
	}
	return columns
}

func normalizeSQLType(sqlType string) string {
	return strings.ToUpper(strings.Join(strings.Fields(sqlType), " "))
}

func validateStoredGeneratedForeignKeyActions(table SchemaTable, foreignKey SchemaForeignKey) error {
	dangerousAction := func(action string) bool {
		switch strings.ToUpper(action) {
		case "CASCADE", "SET NULL":
			return true
		default:
			return false
		}
	}
	for _, generatedColumn := range table.Columns {
		if generatedColumn.GeneratedStorage != "STORED" || generatedColumn.GeneratedSQL == "" {
			continue
		}
		dependencies := generatedExpressionIdentifiers(generatedColumn.GeneratedSQL)
		for _, localColumn := range foreignKey.Columns {
			if _, depends := dependencies[localColumn]; !depends {
				continue
			}
			for _, action := range []struct {
				clause string
				value  string
			}{
				{clause: "ON DELETE", value: foreignKey.OnDelete},
				{clause: "ON UPDATE", value: foreignKey.OnUpdate},
			} {
				if dangerousAction(action.value) {
					return fmt.Errorf("table %q foreign key %q local column %q is a base column of stored generated column %q and cannot use %s %s in MySQL", table.Name, foreignKey.Name, localColumn, generatedColumn.Name, action.clause, strings.ToUpper(action.value))
				}
			}
		}
	}
	return nil
}

// generatedExpressionIdentifiers 对版本控制内的受信任静态表达式做保守标识符提取，
// 仅服务于生成列/FK 兼容校验，并不是通用 SQL parser。扫描器跳过使用 SQL 双单引号
// 转义的字符串字面量，避免把 COALESCE(other_id, 'page_id') 中的 page_id 误判为依赖。
func generatedExpressionIdentifiers(expression string) map[string]struct{} {
	identifiers := make(map[string]struct{})
	for index := 0; index < len(expression); {
		if expression[index] == '\'' {
			index++
			for index < len(expression) {
				if expression[index] != '\'' {
					index++
					continue
				}
				if index+1 < len(expression) && expression[index+1] == '\'' {
					index += 2
					continue
				}
				index++
				break
			}
			continue
		}
		if !isSchemaIdentifierStart(expression[index]) {
			index++
			continue
		}
		start := index
		index++
		for index < len(expression) && isSchemaIdentifierPart(expression[index]) {
			index++
		}
		identifiers[strings.ToLower(expression[start:index])] = struct{}{}
	}
	return identifiers
}

func isSchemaIdentifierStart(character byte) bool {
	return character == '_' || character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z'
}

func isSchemaIdentifierPart(character byte) bool {
	return isSchemaIdentifierStart(character) || character >= '0' && character <= '9'
}

func renderSchemaCollection(tables []SchemaTable) string {
	statements := make([]string, 0, len(tables))
	for _, table := range tables {
		sql, err := RenderCreateTable(table)
		if err != nil {
			panic(fmt.Sprintf("render static builder table %q: %v", table.Name, err))
		}
		statements = append(statements, sql)
	}
	return strings.Join(statements, "\n\n") + "\n"
}

func builderPersistenceDownSQL() string {
	return "DROP TABLE IF EXISTS yk_builder_asset_references;\n" +
		"DROP TABLE IF EXISTS yk_media_assets;\n" +
		"DROP TABLE IF EXISTS yk_builder_template_versions;\n" +
		"DROP TABLE IF EXISTS yk_builder_templates;\n" +
		"DROP TABLE IF EXISTS yk_builder_versions;\n" +
		"DROP TABLE IF EXISTS yk_builder_command_receipts;\n" +
		"DROP TABLE IF EXISTS yk_builder_pages;\n" +
		"DROP TABLE IF EXISTS yk_builder_documents;\n\n" +
		"DELETE FROM yk_schema_migrations WHERE version = '002';\n"
}

func migrationChecksum(sql string) string {
	sum := sha256.Sum256([]byte(sql))
	return hex.EncodeToString(sum[:])
}
