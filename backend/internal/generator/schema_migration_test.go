package generator

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
)

func TestBuilderMigrationDefinesEveryGovernedTable(t *testing.T) {
	migration := BuilderPersistenceMigration()
	if len(migration.Tables) != 8 {
		t.Fatalf("expected migration metadata for 8 tables, got %d", len(migration.Tables))
	}
	for _, table := range migration.Tables {
		if table.CharacterSet != DefaultSchemaCharacterSet || table.Collation != DefaultSchemaCollation {
			t.Fatalf("table %s lacks explicit text defaults: charset=%q collation=%q", table.Name, table.CharacterSet, table.Collation)
		}
	}
	wantTables := []string{
		"yk_builder_documents",
		"yk_builder_pages",
		"yk_builder_command_receipts",
		"yk_builder_versions",
		"yk_builder_templates",
		"yk_builder_template_versions",
		"yk_media_assets",
		"yk_builder_asset_references",
	}
	gotTables := createTableNames(migration.UpSQL)
	if strings.Join(gotTables, ",") != strings.Join(wantTables, ",") {
		t.Fatalf("unexpected CREATE TABLE sequence: got %v, want %v", gotTables, wantTables)
	}
}

func TestBuilderCreationReceiptMigrationContract(t *testing.T) {
	migration := BuilderCreationReceiptMigration()
	assertMigrationFileMatches(t, migration.UpPath, migration.UpSQL)
	assertMigrationFileMatches(t, migration.DownPath, migration.DownSQL)
	if migration.Version != "003" || migration.Name != "builder_creation_receipts" {
		t.Fatalf("unexpected creation receipt migration identity: %#v", migration)
	}
	if got := createTableNames(migration.UpSQL); !reflect.DeepEqual(got, []string{"yk_builder_creation_receipts"}) {
		t.Fatalf("unexpected creation receipt tables: %v", got)
	}
	for _, required := range []string{
		"actor_id", "operation_scope", "idempotency_key", "request_fingerprint",
		"response_json", "project_id", "document_id", "processing_token",
		"processing_expires_at", "expires_at", "created_at", "completed_at",
		"UNIQUE KEY uq_builder_creation_receipts_actor_scope_key (actor_id, operation_scope, idempotency_key)",
		"COMMENT '",
	} {
		if !strings.Contains(migration.UpSQL, required) {
			t.Errorf("003 up SQL is missing %q", required)
		}
	}
	if strings.Contains(migration.UpSQL, "ALTER TABLE") || strings.TrimSpace(migration.DownSQL) != "DROP TABLE IF EXISTS yk_builder_creation_receipts;\n\nDELETE FROM yk_schema_migrations WHERE version = '003';" {
		t.Fatalf("003 must be additive and down in reverse order:\n%s\n---down---\n%s", migration.UpSQL, migration.DownSQL)
	}
}

func TestBuilderPackageVersionMigrationContract(t *testing.T) {
	migration := BuilderPackageVersionMigration()
	assertMigrationFileMatches(t, migration.UpPath, migration.UpSQL)
	assertMigrationFileMatches(t, migration.DownPath, migration.DownSQL)
	if migration.Version != "004" || migration.Name != "builder_package_versions" {
		t.Fatalf("unexpected package version migration identity: %#v", migration)
	}
	if len(migration.Tables) != 3 {
		t.Fatalf("expected three altered table contracts, got %d", len(migration.Tables))
	}
	for _, required := range []string{
		"ALTER TABLE yk_builder_documents ADD COLUMN template_package_version",
		"ALTER TABLE yk_builder_templates ADD COLUMN template_package_version",
		"ALTER TABLE yk_builder_template_versions ADD COLUMN template_package_version",
		"UPDATE yk_builder_documents SET template_package_version = '1.0.0' WHERE template_package_id = 'personal-site'",
		"UPDATE yk_builder_templates SET template_package_version = '1.0.0' WHERE template_package_id = 'personal-site'",
		"UPDATE yk_builder_template_versions v JOIN yk_builder_templates t ON t.id = v.template_id",
	} {
		if !strings.Contains(migration.UpSQL, required) {
			t.Errorf("004 up SQL is missing %q", required)
		}
	}
	if strings.Contains(migration.UpSQL, "template_package_version VARCHAR(64) NOT NULL") {
		t.Fatal("004 must leave unknown legacy packages NULL so the application can fail closed")
	}
	for _, required := range []string{
		"ALTER TABLE yk_builder_template_versions DROP COLUMN template_package_version",
		"ALTER TABLE yk_builder_templates DROP COLUMN template_package_version",
		"ALTER TABLE yk_builder_documents DROP COLUMN template_package_version",
		"DELETE FROM yk_schema_migrations WHERE version = '004'",
	} {
		if !strings.Contains(migration.DownSQL, required) {
			t.Errorf("004 down SQL is missing %q", required)
		}
	}
}

func TestBuilderMigrationReturnsIndependentSchemaMetadata(t *testing.T) {
	first := BuilderPersistenceMigration()
	first.Tables[0].Columns[0].Name = "mutated"
	first.Tables[0].Indexes[0].Columns[0] = "mutated"
	first.Tables[0].CharacterSet = "latin1"
	second := BuilderPersistenceMigration()
	if second.Tables[0].Columns[0].Name == "mutated" || second.Tables[0].Indexes[0].Columns[0] == "mutated" || second.Tables[0].CharacterSet != DefaultSchemaCharacterSet {
		t.Fatal("migration schema metadata aliases a previous caller")
	}
}

func TestBuilderMigrationLocksEveryTableContract(t *testing.T) {
	migration := BuilderPersistenceMigration()
	if len(expectedBuilderTableDefinitions) != 8 {
		t.Fatalf("expected exactly eight static table contracts, got %d", len(expectedBuilderTableDefinitions))
	}
	if len(expectedBuilderTableSuffixes) != 8 {
		t.Fatalf("expected exactly eight static table suffix contracts, got %d", len(expectedBuilderTableSuffixes))
	}
	for table, contract := range expectedBuilderTableDefinitions {
		got, err := parseCreateTableDefinitions(migration.UpSQL, table)
		if err != nil {
			t.Errorf("parse generated table %s: %v", table, err)
			continue
		}
		want := strings.Split(contract, "\n")
		if err := compareDDLDefinitions(table, want, got); err != nil {
			t.Error(err)
		}

		wantSuffix, exists := expectedBuilderTableSuffixes[table]
		if !exists {
			t.Errorf("table %s is missing its static suffix contract", table)
			continue
		}
		gotSuffix, err := parseCreateTableSuffix(migration.UpSQL, table)
		if err != nil {
			t.Errorf("parse generated table %s suffix: %v", table, err)
			continue
		}
		if err := compareTableSuffix(table, wantSuffix, gotSuffix); err != nil {
			t.Error(err)
		}
	}
}

var expectedBuilderTableDefinitions = map[string]string{
	"yk_builder_documents": `id VARCHAR(64) NOT NULL COMMENT 'Builder 文档主键；使用应用生成的稳定字符串 ID，被页面、版本、命令回执和资产引用表关联。'
project_id VARCHAR(64) NOT NULL COMMENT '所属项目 ID，必须引用 001 的 yk_projects.id；唯一约束保证一个项目只有一个当前 Builder 文档，删除项目时级联清理。'
template_package_id VARCHAR(190) NOT NULL COMMENT '创建文档时采用的模板包稳定标识；保存逻辑来源，不建立强外键，以允许模板包升级、下线或跨环境迁移。'
source_template_id VARCHAR(64) NULL COMMENT '可选的来源 Builder 模板 ID；仅记录溯源快照，不建立强外键，NULL 表示文档并非由已登记模板创建。'
source_template_version_number BIGINT UNSIGNED NULL COMMENT '可选的来源模板版本号；与 source_template_id 共同描述创建快照，NULL 表示无可追溯版本且不随模板后续发布变化。'
schema_version INT UNSIGNED NOT NULL COMMENT '文档 JSON 结构版本，必须大于 0；用于后端选择兼容解析器和后续结构升级策略。'
revision BIGINT UNSIGNED NOT NULL COMMENT '文档聚合根的单调递增修订号；命令以它进行乐观并发校验，初始值和增长规则由仓储层管理。'
status VARCHAR(32) NOT NULL COMMENT '文档生命周期状态，仅允许 draft 或 archived；draft 可编辑，archived 只用于保留和审计。'
default_theme_id VARCHAR(190) NULL COMMENT '文档默认主题稳定标识；NULL 表示使用模板包或运行时默认主题，不建立强外键以支持外部主题提供方。'
global_settings_json JSON NOT NULL COMMENT '文档级全局设置 JSON 对象，例如品牌、SEO 和布局默认值；必须是有效 JSON，具体结构由 schema_version 约束。'
data_sources_json JSON NOT NULL COMMENT '文档可用数据源声明 JSON；保存配置和绑定元数据，不保存运行时密钥明文，结构由 schema_version 解释。'
asset_ids_json JSON NOT NULL COMMENT '文档引用资产 ID 的冗余 JSON 快照，用于快速加载与兼容旧客户端；权威关联由 yk_builder_asset_references 维护。'
created_by VARCHAR(64) NULL COMMENT '创建文档的用户或服务主体 ID；NULL 表示系统初始化，当前阶段不建立账号强外键以兼容私有化身份来源。'
updated_by VARCHAR(64) NULL COMMENT '最近修改文档的用户或服务主体 ID；NULL 表示系统任务，随成功写入同步更新用于审计。'
created_at DATETIME(6) NOT NULL COMMENT '文档创建 UTC 时间，精确到微秒；由应用统一写入，不依赖数据库会话时区。'
updated_at DATETIME(6) NOT NULL COMMENT '文档最近成功修改的 UTC 时间，精确到微秒；与 revision 同步推进以支持缓存失效和审计。'
PRIMARY KEY (id)
UNIQUE KEY uq_builder_documents_project (project_id)
CONSTRAINT fk_builder_documents_project FOREIGN KEY (project_id) REFERENCES yk_projects (id) ON DELETE CASCADE
CONSTRAINT chk_builder_documents_schema_version CHECK (schema_version > 0)
CONSTRAINT chk_builder_documents_status CHECK (status IN ('draft', 'archived'))`,
	"yk_builder_pages": `id VARCHAR(64) NOT NULL COMMENT '页面主键；使用稳定字符串 ID，并与 document_id 组成候选键供资产引用强制校验聚合归属。'
document_id VARCHAR(64) NOT NULL COMMENT '所属 Builder 文档 ID，引用 yk_builder_documents.id；文档删除时页面级联删除。'
page_key VARCHAR(190) NOT NULL COMMENT '页面在文档内的稳定业务键；同一文档内唯一，重命名标题或路由时应保持不变。'
route_path VARCHAR(512) NOT NULL COMMENT '页面真实应用路由，例如 /about；同一文档内唯一，必须由业务层规范为可发布的绝对路径。'
title VARCHAR(190) NOT NULL COMMENT '页面显示标题，用于编辑器导航和默认页面元数据；允许业务层按语言或模板策略更新。'
sort_order INT NOT NULL COMMENT '页面在文档导航中的有序位置；同一文档内唯一，业务层负责重排并避免整数溢出。'
page_revision BIGINT UNSIGNED NOT NULL COMMENT '页面级单调递增修订号；用于页面命令的细粒度乐观锁，避免无关页面互相阻塞。'
page_json JSON NOT NULL COMMENT '完整页面节点树和页面级设置 JSON；必须符合所属文档 schema_version 对应的结构约束。'
created_at DATETIME(6) NOT NULL COMMENT '页面创建 UTC 时间，精确到微秒，由应用统一写入。'
updated_at DATETIME(6) NOT NULL COMMENT '页面最近成功修改的 UTC 时间，精确到微秒，并与 page_revision 同步推进。'
PRIMARY KEY (id)
UNIQUE KEY uq_builder_pages_document_key (document_id, page_key)
UNIQUE KEY uq_builder_pages_document_route (document_id, route_path)
UNIQUE KEY uq_builder_pages_document_sort (document_id, sort_order)
UNIQUE KEY uq_builder_pages_document_id (document_id, id)
CONSTRAINT fk_builder_pages_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE`,
	"yk_builder_command_receipts": `id VARCHAR(64) NOT NULL COMMENT '命令回执主键；使用稳定字符串 ID 便于日志、追踪链路和人工排障关联。'
document_id VARCHAR(64) NOT NULL COMMENT '命令作用的 Builder 文档 ID，引用 yk_builder_documents.id；文档删除时回执级联清理。'
idempotency_key VARCHAR(190) NOT NULL COMMENT '客户端提供的幂等键；仅在同一 document_id 内唯一，相同键必须代表同一请求指纹。'
request_fingerprint CHAR(64) NOT NULL COMMENT '规范化请求字节的 SHA-256 小写十六进制摘要；用于拒绝同一幂等键承载不同命令。'
status VARCHAR(32) NOT NULL COMMENT '命令状态，仅允许 processing、completed 或 failed；状态转换由仓储事务原子维护。'
base_revision BIGINT UNSIGNED NOT NULL COMMENT '执行命令前客户端声明的文档修订号；用于聚合根级乐观并发校验。'
result_revision BIGINT UNSIGNED NULL COMMENT '命令完成后生成的文档修订号；processing 时为 NULL，失败且未修改文档时也可为 NULL。'
page_id VARCHAR(64) NULL COMMENT '可选目标页面 ID，仅作为命令诊断定位元数据且不建立外键；仓储写入时若非空必须验证页面属于同一 document，页面删除后回执继续按保留策略存在。'
base_page_revision BIGINT UNSIGNED NULL COMMENT '页面命令执行前的页面修订号；文档级命令或无需页面乐观锁时为 NULL。'
result_page_revision BIGINT UNSIGNED NULL COMMENT '页面命令完成后的页面修订号；processing、失败或文档级命令时可为 NULL。'
client_session_id VARCHAR(190) NULL COMMENT '可选客户端编辑会话标识，用于协同排障和行为追踪；不作为鉴权凭证或强关联。'
processing_token CHAR(64) NULL COMMENT '处理租约的随机 64 字符令牌；processing 时由执行者持有，完成或失败后可清空，防止过期执行者提交结果。'
processing_expires_at DATETIME(6) NULL COMMENT '处理租约过期 UTC 时间，精确到微秒；仅 processing 状态需要，过期后允许安全接管。'
request_json JSON NOT NULL COMMENT '规范化后的原始命令请求 JSON；用于幂等重放校验、审计和故障复现，不保存密钥明文。'
response_json JSON NULL COMMENT '命令最终响应或结构化失败详情 JSON；processing 时为 NULL，completed 或 failed 后由事务写入。'
expires_at DATETIME(6) NOT NULL COMMENT '回执可被清理的 UTC 时间，精确到微秒；清理任务只删除超过保留期且非活跃处理中的记录。'
created_at DATETIME(6) NOT NULL COMMENT '首次接收该幂等命令的 UTC 时间，精确到微秒且后续重试不得改写。'
completed_at DATETIME(6) NULL COMMENT '命令进入 completed 或 failed 终态的 UTC 时间；processing 时必须为 NULL。'
PRIMARY KEY (id)
UNIQUE KEY uq_builder_receipts_document_key (document_id, idempotency_key)
KEY idx_builder_receipts_expiry (expires_at)
KEY idx_builder_receipts_processing_expiry (status, processing_expires_at)
KEY idx_builder_receipts_page (page_id)
CONSTRAINT fk_builder_receipts_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE
CONSTRAINT chk_builder_receipts_status CHECK (status IN ('processing', 'completed', 'failed'))`,
	"yk_builder_versions": `id VARCHAR(64) NOT NULL COMMENT '文档版本主键；使用稳定字符串 ID，供发布记录、回滚操作和审计链路引用。'
document_id VARCHAR(64) NOT NULL COMMENT '版本所属 Builder 文档 ID，引用 yk_builder_documents.id；删除文档时历史版本级联清理。'
version_number BIGINT UNSIGNED NOT NULL COMMENT '文档内单调递增的版本号；与 document_id 组成唯一键，业务层负责原子分配。'
source_revision BIGINT UNSIGNED NOT NULL COMMENT '生成该不可变版本时的文档 revision，用于说明快照来源和判断回滚目标。'
schema_version INT UNSIGNED NOT NULL COMMENT 'document_json 使用的结构版本，必须大于 0；读取历史快照时据此选择兼容解析器。'
label VARCHAR(190) NULL COMMENT '可选版本显示名称，例如 首次发布；NULL 表示仅使用 version_number 展示。'
description TEXT NULL COMMENT '可选版本说明，记录发布目的或关键变化；不承载机器可解析的结构数据。'
document_json JSON NOT NULL COMMENT '包含全局设置和全部页面的规范化不可变文档快照；结构由 schema_version 解释。'
content_sha256 CHAR(64) NOT NULL COMMENT '规范化 document_json 字节的 SHA-256 小写十六进制摘要；用于去重、完整性校验和审计。'
created_by VARCHAR(64) NULL COMMENT '创建版本的用户或服务主体 ID；NULL 表示系统自动快照，不建立身份强外键。'
created_at DATETIME(6) NOT NULL COMMENT '不可变版本创建 UTC 时间，精确到微秒；后续不得更新。'
PRIMARY KEY (id)
UNIQUE KEY uq_builder_versions_document_number (document_id, version_number)
UNIQUE KEY uq_builder_versions_document_hash (document_id, content_sha256)
CONSTRAINT fk_builder_versions_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE
CONSTRAINT chk_builder_versions_schema_version CHECK (schema_version > 0)`,
	"yk_builder_templates": `id VARCHAR(64) NOT NULL COMMENT 'Builder 模板主键；使用稳定字符串 ID，被模板版本和文档来源元数据引用。'
template_package_id VARCHAR(190) NOT NULL COMMENT '模板所属代码或资源包稳定标识；用于解析运行时资产，不建立强外键以支持跨环境安装。'
owner_id VARCHAR(64) NULL COMMENT '个人模板所有者 ID；kind=personal 时由业务保证有值，官方模板为 NULL，暂不绑定具体身份表。'
owner_scope VARCHAR(64) GENERATED ALWAYS AS (COALESCE(owner_id, 'official')) STORED NOT NULL COMMENT '由 owner_id 持久生成的唯一作用域；NULL 规范为 official，避免 MySQL 唯一索引允许多个 NULL 导致官方 slug 重复。'
kind VARCHAR(32) NOT NULL COMMENT '模板所有权类型，仅允许 official 或 personal；与 owner_id 的可空语义通过检查约束保持一致。'
name VARCHAR(190) NOT NULL COMMENT '模板显示名称，用于选择器和管理界面；不承担 URL 或稳定身份语义。'
slug VARCHAR(190) NOT NULL COMMENT '模板在 owner_scope 内的稳定短标识；用于路由、导入导出和 API 定位。'
description TEXT NULL COMMENT '可选模板说明，描述适用场景和内容特点；NULL 表示尚未补充说明。'
status VARCHAR(32) NOT NULL COMMENT '模板生命周期状态，仅允许 draft、published 或 archived；发布状态变化由服务层校验当前版本。'
current_version_number BIGINT UNSIGNED NULL COMMENT '当前对外版本号；新建 draft 可为 NULL，发布模板时必须指向同模板已存在版本，由事务层保证。'
created_at DATETIME(6) NOT NULL COMMENT '模板创建 UTC 时间，精确到微秒，由应用统一写入。'
updated_at DATETIME(6) NOT NULL COMMENT '模板元数据或当前版本最近变更的 UTC 时间，精确到微秒。'
PRIMARY KEY (id)
UNIQUE KEY uq_builder_templates_owner_slug (owner_scope, slug)
KEY idx_builder_templates_package (template_package_id)
KEY idx_builder_templates_status (status)
CONSTRAINT chk_builder_templates_kind CHECK (kind IN ('official', 'personal'))
CONSTRAINT chk_builder_templates_owner CHECK ((kind = 'official' AND owner_id IS NULL) OR (kind = 'personal' AND owner_id IS NOT NULL))
CONSTRAINT chk_builder_templates_status CHECK (status IN ('draft', 'published', 'archived'))`,
	"yk_builder_template_versions": `id VARCHAR(64) NOT NULL COMMENT '模板版本主键；使用稳定字符串 ID，供发布、复制和审计流程引用。'
template_id VARCHAR(64) NOT NULL COMMENT '所属 Builder 模板 ID，引用 yk_builder_templates.id；删除模板时版本级联清理。'
version_number BIGINT UNSIGNED NOT NULL COMMENT '模板内单调递增版本号；与 template_id 组成唯一键，由发布事务原子分配。'
schema_version INT UNSIGNED NOT NULL COMMENT 'document_json 的 Builder 结构版本，必须大于 0；实例化时据此执行兼容检查。'
document_json JSON NOT NULL COMMENT '规范化的不可变模板文档 JSON；包含可复制页面和全局设置，不保存用户运行时密钥。'
content_sha256 CHAR(64) NOT NULL COMMENT '规范化 document_json 字节的 SHA-256 小写十六进制摘要；用于内容去重和完整性验证。'
release_notes TEXT NULL COMMENT '可选发布说明，记录模板版本变化和兼容提示；NULL 表示无额外说明。'
created_by VARCHAR(64) NULL COMMENT '创建模板版本的用户或服务主体 ID；NULL 表示系统导入，不建立身份强外键。'
created_at DATETIME(6) NOT NULL COMMENT '模板版本创建 UTC 时间，精确到微秒；版本内容创建后不得原地更新。'
PRIMARY KEY (id)
UNIQUE KEY uq_builder_template_versions_number (template_id, version_number)
UNIQUE KEY uq_builder_template_versions_hash (template_id, content_sha256)
CONSTRAINT fk_builder_template_versions_template FOREIGN KEY (template_id) REFERENCES yk_builder_templates (id) ON DELETE CASCADE
CONSTRAINT chk_builder_template_versions_schema CHECK (schema_version > 0)`,
	"yk_media_assets": `id VARCHAR(64) NOT NULL COMMENT '媒体资产主键；使用稳定字符串 ID，被 Builder 资产引用表关联。'
owner_id VARCHAR(64) NOT NULL COMMENT '资产所有者 ID，用于租户隔离、配额和去重作用域；当前不绑定具体身份表以兼容多种私有化主体。'
kind VARCHAR(32) NOT NULL COMMENT '媒体业务类型，例如 image、video、audio 或 document；具体允许值由服务层能力注册表校验。'
mime_type VARCHAR(190) NOT NULL COMMENT '经过服务端检测的标准 MIME 类型；不能仅信任上传文件名或客户端声明。'
byte_size BIGINT NOT NULL COMMENT '对象内容字节数，必须大于等于 0；用于配额、传输校验和存储统计。'
storage_provider VARCHAR(64) NOT NULL COMMENT '受管存储提供方稳定编码，例如 minio 或 cos；与 object_key 共同唯一定位物理对象。'
object_key VARCHAR(512) NOT NULL COMMENT '对象在 storage_provider 内的不可歧义键；不得保存临时签名 URL，删除物理对象前需检查引用。'
sha256 CHAR(64) NOT NULL COMMENT '媒体原始内容的 SHA-256 小写十六进制摘要；同一 owner_id 内唯一，用于幂等上传和完整性校验。'
width INT UNSIGNED NULL COMMENT '可选像素宽度；仅适用于可探测尺寸的图像或视频，未知或不适用时为 NULL。'
height INT UNSIGNED NULL COMMENT '可选像素高度；仅适用于可探测尺寸的图像或视频，未知或不适用时为 NULL。'
metadata_json JSON NULL COMMENT '可选扩展元数据 JSON，例如时长、色彩空间或原始文件名；不得存放访问密钥或临时签名。'
status VARCHAR(32) NOT NULL COMMENT '资产处理状态，例如 pending、ready、failed 或 archived；允许值和转换由媒体服务层统一治理。'
created_at DATETIME(6) NOT NULL COMMENT '资产登记 UTC 时间，精确到微秒；物理上传和记录提交需由服务层协调一致性。'
updated_at DATETIME(6) NOT NULL COMMENT '资产状态或元数据最近变更的 UTC 时间，精确到微秒；内容本身变化应创建新资产。'
PRIMARY KEY (id)
UNIQUE KEY uq_media_assets_storage_object (storage_provider, object_key)
UNIQUE KEY uq_media_assets_owner_hash (owner_id, sha256)
KEY idx_media_assets_status (status)
CONSTRAINT chk_media_assets_byte_size CHECK (byte_size >= 0)`,
	"yk_builder_asset_references": `id VARCHAR(64) NOT NULL COMMENT '资产引用主键；使用稳定字符串 ID，便于差量同步、审计和引用删除。'
document_id VARCHAR(64) NOT NULL COMMENT '引用所属 Builder 文档 ID，引用 yk_builder_documents.id；删除文档时所有引用级联删除。'
asset_id VARCHAR(64) NOT NULL COMMENT '被引用媒体资产 ID，引用 yk_media_assets.id；存在引用时限制删除资产，避免页面产生悬空资源。'
page_id VARCHAR(64) NULL COMMENT '可选页面 ID；与 document_id 组成复合外键引用 yk_builder_pages(document_id,id)，NULL 表示文档级引用，页面删除时页面范围引用级联删除。'
node_id VARCHAR(64) NULL COMMENT '可选页面节点稳定 ID；Phase 2 文档级引用为 NULL，后续节点级写入时与 page_id 一起定位节点。'
property_path VARCHAR(512) NULL COMMENT '可选节点属性路径，例如 props.cover.assetId；Phase 2 为 NULL，未来用于区分同一节点上的不同资产槽位。'
page_scope VARCHAR(64) GENERATED ALWAYS AS (COALESCE(page_id, '')) VIRTUAL NOT NULL COMMENT '由 page_id 虚拟生成的非空去重作用域；因 page_id 复合外键使用 CASCADE，采用 VIRTUAL 兼容 MySQL 8.4，同时消除唯一索引的 NULL 漏洞。'
node_scope VARCHAR(64) GENERATED ALWAYS AS (COALESCE(node_id, '')) STORED NOT NULL COMMENT '由 node_id 持久生成的非空去重作用域；未定位节点时规范为空字符串，为未来节点级引用保留结构。'
property_scope VARCHAR(512) GENERATED ALWAYS AS (COALESCE(property_path, '')) STORED NOT NULL COMMENT '由 property_path 持久生成的非空去重作用域；未定位属性时规范为空字符串，确保相同范围引用可可靠去重。'
created_at DATETIME(6) NOT NULL COMMENT '引用创建 UTC 时间，精确到微秒；用于资产使用审计和垃圾回收安全窗口判断。'
PRIMARY KEY (id)
UNIQUE KEY uq_builder_asset_refs_scope (document_id, page_scope, node_scope, property_scope, asset_id)
KEY idx_builder_asset_refs_asset (asset_id)
KEY idx_builder_asset_refs_page (page_id)
CONSTRAINT fk_builder_asset_refs_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE
CONSTRAINT fk_builder_asset_refs_asset FOREIGN KEY (asset_id) REFERENCES yk_media_assets (id) ON DELETE RESTRICT
CONSTRAINT fk_builder_asset_refs_page_document FOREIGN KEY (document_id, page_id) REFERENCES yk_builder_pages (document_id, id) ON DELETE CASCADE`,
}

var expectedBuilderTableSuffixes = map[string]string{
	"yk_builder_documents":         "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Builder 当前文档表；每个 yk_projects 项目最多一条记录，作为页面、版本、命令回执和资产引用的聚合根。';",
	"yk_builder_pages":             "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Builder 页面表；页面键、路由和排序位置在文档内唯一，并提供 (document_id,id) 候选键供跨表聚合归属校验。';",
	"yk_builder_command_receipts":  "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Builder 命令回执表；以文档和幂等键去重请求，page_id 仅作诊断定位且不因页面删除丢失审计记录。';",
	"yk_builder_versions":          "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Builder 文档版本表；同一文档的版本号和内容摘要分别唯一，快照创建后不得原地修改。';",
	"yk_builder_templates":         "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Builder 模板主表；owner_scope 把 NULL 官方所有者规范化为 official，确保官方与个人模板 slug 都有可靠唯一作用域。';",
	"yk_builder_template_versions": "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Builder 模板版本表；版本号和内容摘要在模板内唯一，个人模板与文档来源仅通过业务元数据关联而不建立反向强外键。';",
	"yk_media_assets":              "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='媒体资产表；对象位置全局唯一，同一所有者下相同内容摘要唯一，实际二进制存放在受管对象存储。';",
	"yk_builder_asset_references":  "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Builder 资产引用表；复合页面外键保证文档归属，page_scope 使用 VIRTUAL 兼容级联删除，节点与属性 scope 使用 STORED。';",
}

func TestBuilderMigrationDownSQLIsExactReverseDependencyOrder(t *testing.T) {
	migration := BuilderPersistenceMigration()
	wantStatements := []string{
		"DROP TABLE IF EXISTS yk_builder_asset_references;",
		"DROP TABLE IF EXISTS yk_media_assets;",
		"DROP TABLE IF EXISTS yk_builder_template_versions;",
		"DROP TABLE IF EXISTS yk_builder_templates;",
		"DROP TABLE IF EXISTS yk_builder_versions;",
		"DROP TABLE IF EXISTS yk_builder_command_receipts;",
		"DROP TABLE IF EXISTS yk_builder_pages;",
		"DROP TABLE IF EXISTS yk_builder_documents;",
		"DELETE FROM yk_schema_migrations WHERE version = '002';",
	}
	gotStatements := nonEmptyLines(migration.DownSQL)
	if strings.Join(gotStatements, "\n") != strings.Join(wantStatements, "\n") {
		t.Fatalf("unexpected down migration statements:\ngot:\n%s\nwant:\n%s", strings.Join(gotStatements, "\n"), strings.Join(wantStatements, "\n"))
	}
	if strings.Contains(migration.DownSQL, "DROP TABLE IF EXISTS yk_schema_migrations") || strings.Contains(migration.DownSQL, "yk_projects") {
		t.Fatalf("down migration must not drop infrastructure or 001 tables:\n%s", migration.DownSQL)
	}
}

func TestMigrationInfrastructureSQLLocksLedgerContract(t *testing.T) {
	sql := MigrationInfrastructureSQL()
	wantFragments := []string{
		"version VARCHAR(32) NOT NULL",
		"name VARCHAR(190) NOT NULL",
		"checksum CHAR(64) NOT NULL",
		"down_checksum CHAR(64) NOT NULL",
		"applied_at DATETIME(6) NOT NULL",
		"execution_ms BIGINT UNSIGNED NOT NULL",
		"PRIMARY KEY (version)",
	}
	for _, fragment := range wantFragments {
		if !hasDefinitionPrefix(sql, fragment) {
			t.Errorf("expected migration infrastructure SQL to contain %q", fragment)
		}
	}
	if strings.Contains(sql, "up_checksum") {
		t.Fatalf("migration infrastructure must use canonical checksum column, got:\n%s", sql)
	}
}

func TestBuilderMigrationMetadataChecksumsAndDiskFilesAreDeterministic(t *testing.T) {
	first := BuilderPersistenceMigration()
	second := BuilderPersistenceMigration()
	if !reflect.DeepEqual(first, second) {
		t.Fatalf("expected deterministic migration metadata, first=%+v second=%+v", first, second)
	}
	if first.Version != "002" || first.Name != "builder_persistence" {
		t.Fatalf("unexpected migration identity: %+v", first)
	}
	if first.UpChecksum == "" || first.DownChecksum == "" {
		t.Fatal("expected both migration checksums to be non-empty")
	}
	assertSHA256Matches(t, first.UpChecksum, first.UpSQL)
	assertSHA256Matches(t, first.DownChecksum, first.DownSQL)

	assertMigrationFileMatches(t, first.UpPath, first.UpSQL)
	assertMigrationFileMatches(t, first.DownPath, first.DownSQL)
}

func TestBuilderMigrationDiskSyncIsIndependentOfWorkingDirectory(t *testing.T) {
	t.Chdir(t.TempDir())
	migration := BuilderPersistenceMigration()
	assertMigrationFileMatches(t, migration.UpPath, migration.UpSQL)
	assertMigrationFileMatches(t, migration.DownPath, migration.DownSQL)
}

func TestBuilderMigrationKeepsInfrastructureOutsideVersionedBusinessSQL(t *testing.T) {
	migration := BuilderPersistenceMigration()
	for label, sql := range map[string]string{"up": migration.UpSQL, "down": migration.DownSQL} {
		if strings.Contains(sql, "CREATE TABLE IF NOT EXISTS yk_schema_migrations") {
			t.Fatalf("expected %s SQL not to create migration infrastructure", label)
		}
		if strings.Contains(sql, "DROP TABLE IF EXISTS yk_schema_migrations") {
			t.Fatalf("expected %s SQL not to drop migration infrastructure", label)
		}
	}
	if !strings.Contains(MigrationInfrastructureSQL(), "CREATE TABLE IF NOT EXISTS yk_schema_migrations") {
		t.Fatalf("expected infrastructure SQL to define yk_schema_migrations, got:\n%s", MigrationInfrastructureSQL())
	}
	if strings.Count(MigrationInfrastructureSQL(), "CREATE TABLE") != 1 {
		t.Fatalf("expected infrastructure SQL to create exactly one table, got:\n%s", MigrationInfrastructureSQL())
	}
	if !strings.HasSuffix(migration.DownSQL, "DELETE FROM yk_schema_migrations WHERE version = '002';\n") {
		t.Fatalf("expected down SQL to remove only the 002 ledger row last, got:\n%s", migration.DownSQL)
	}
}

func TestValidateSchemaCollectionRejectsInvalidCrossTableDefinitions(t *testing.T) {
	parent := validCollectionTable("parents")
	child := validCollectionChild()

	tests := []struct {
		name       string
		tables     []SchemaTable
		wantErrors []string
	}{
		{name: "duplicate table", tables: []SchemaTable{parent, parent}, wantErrors: []string{`duplicate table "parents"`}},
		{name: "missing referenced table", tables: []SchemaTable{child}, wantErrors: []string{`table "children"`, `foreign key "fk_children_parent"`, `unknown table "parents"`}},
		{name: "referenced table declared later", tables: []SchemaTable{child, parent}, wantErrors: []string{`table "children"`, `to be created before`}},
		{name: "missing referenced column", tables: []SchemaTable{parent, func() SchemaTable {
			invalid := validCollectionChild()
			invalid.ForeignKeys[0].ReferenceColumns = []string{"missing"}
			return invalid
		}()}, wantErrors: []string{`foreign key "fk_children_parent"`, `unknown column "missing"`}},
		{name: "duplicate constraint name", tables: []SchemaTable{parent, func() SchemaTable {
			invalid := validCollectionChild()
			invalid.Checks = []SchemaCheck{{Name: "fk_children_parent", Expression: "parent_id <> ''"}}
			return invalid
		}()}, wantErrors: []string{"check constraint", `"fk_children_parent"`, "already defined"}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := validateSchemaCollection(test.tables)
			if err == nil {
				t.Fatal("expected invalid collection to be rejected")
			}
			for _, fragment := range test.wantErrors {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected error %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func TestValidateSchemaCollectionAllowsOnlyProjectsIDAsExternalReference(t *testing.T) {
	valid := validCollectionTable("documents")
	valid.Columns = append(valid.Columns, SchemaColumn{Name: "project_id", SQLType: "VARCHAR(64)", Comment: "所属项目 ID。"})
	valid.ForeignKeys = []SchemaForeignKey{{Name: "fk_documents_project", Columns: []string{"project_id"}, ReferenceTable: "yk_projects", ReferenceColumns: []string{"id"}}}
	if err := validateSchemaCollection([]SchemaTable{valid}); err != nil {
		t.Fatalf("expected yk_projects(id) external reference to be accepted: %v", err)
	}

	tests := []struct {
		name           string
		referenceTable string
		referenceCol   string
		wantErrors     []string
	}{
		{
			name:           "unknown external table",
			referenceTable: "yk_external_projects",
			referenceCol:   "id",
			wantErrors:     []string{`table "documents"`, `foreign key "fk_documents_project"`, `unknown table "yk_external_projects"`},
		},
		{
			name:           "non-whitelisted projects column",
			referenceTable: "yk_projects",
			referenceCol:   "tenant_id",
			wantErrors:     []string{`table "documents"`, `foreign key "fk_documents_project"`, `unknown external column "tenant_id"`, `table "yk_projects"`},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			invalid := valid
			invalid.ForeignKeys = []SchemaForeignKey{{
				Name:             "fk_documents_project",
				Columns:          []string{"project_id"},
				ReferenceTable:   test.referenceTable,
				ReferenceColumns: []string{test.referenceCol},
			}}
			err := validateSchemaCollection([]SchemaTable{invalid})
			if err == nil {
				t.Fatal("expected non-whitelisted external reference to be rejected")
			}
			for _, fragment := range test.wantErrors {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected error %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func TestBuilderMigrationEnforcesPageDocumentAggregation(t *testing.T) {
	migration := BuilderPersistenceMigration()
	pages, err := parseCreateTableDefinitions(migration.UpSQL, "yk_builder_pages")
	if err != nil {
		t.Fatal(err)
	}
	references, err := parseCreateTableDefinitions(migration.UpSQL, "yk_builder_asset_references")
	if err != nil {
		t.Fatal(err)
	}
	receipts, err := parseCreateTableDefinitions(migration.UpSQL, "yk_builder_command_receipts")
	if err != nil {
		t.Fatal(err)
	}

	assertDefinitionPresent(t, pages, "UNIQUE KEY uq_builder_pages_document_id (document_id, id)")
	assertDefinitionPresent(t, references, "page_scope VARCHAR(64) GENERATED ALWAYS AS (COALESCE(page_id, '')) VIRTUAL NOT NULL COMMENT '由 page_id 虚拟生成的非空去重作用域；因 page_id 复合外键使用 CASCADE，采用 VIRTUAL 兼容 MySQL 8.4，同时消除唯一索引的 NULL 漏洞。'")
	assertDefinitionPresent(t, references, "CONSTRAINT fk_builder_asset_refs_page_document FOREIGN KEY (document_id, page_id) REFERENCES yk_builder_pages (document_id, id) ON DELETE CASCADE")
	assertDefinitionAbsent(t, references, "CONSTRAINT fk_builder_asset_refs_page FOREIGN KEY (page_id) REFERENCES yk_builder_pages (id) ON DELETE CASCADE")
	assertDefinitionAbsent(t, receipts, "CONSTRAINT fk_builder_receipts_page FOREIGN KEY (page_id) REFERENCES yk_builder_pages (id) ON DELETE SET NULL")
}

func TestValidateSchemaCollectionRejectsForeignKeyTypeMismatch(t *testing.T) {
	parent := validCollectionTable("parents")
	parent.Columns[0].SQLType = "BIGINT UNSIGNED"
	child := validCollectionChild()
	err := validateSchemaCollection([]SchemaTable{parent, child})
	if err == nil {
		t.Fatal("expected internal foreign key type mismatch to be rejected")
	}
	for _, fragment := range []string{`table "children"`, `foreign key "fk_children_parent"`, `column "parent_id"`, "VARCHAR(64)", `table "parents"`, `column "id"`, "BIGINT UNSIGNED"} {
		if !strings.Contains(err.Error(), fragment) {
			t.Fatalf("expected error %q to contain %q", err, fragment)
		}
	}
}

func TestValidateSchemaCollectionRejectsExternalForeignKeyTypeMismatch(t *testing.T) {
	document := validCollectionTable("documents")
	document.Columns = append(document.Columns, SchemaColumn{Name: "project_id", SQLType: "BIGINT UNSIGNED", Comment: "错误类型的项目 ID。"})
	document.ForeignKeys = []SchemaForeignKey{{Name: "fk_documents_project", Columns: []string{"project_id"}, ReferenceTable: "yk_projects", ReferenceColumns: []string{"id"}}}
	err := validateSchemaCollection([]SchemaTable{document})
	if err == nil {
		t.Fatal("expected external foreign key type mismatch to be rejected")
	}
	for _, fragment := range []string{`table "documents"`, `foreign key "fk_documents_project"`, `column "project_id"`, "BIGINT UNSIGNED", `external table "yk_projects"`, `column "id"`, "VARCHAR(64)"} {
		if !strings.Contains(err.Error(), fragment) {
			t.Fatalf("expected error %q to contain %q", err, fragment)
		}
	}
}

func TestValidateSchemaCollectionRejectsStoredGeneratedForeignKeyActionDependency(t *testing.T) {
	tests := []struct {
		name     string
		deletion string
		update   string
	}{
		{name: "delete cascade", deletion: "CASCADE"},
		{name: "delete set null", deletion: "SET NULL"},
		{name: "update cascade", update: "CASCADE"},
		{name: "update set null", update: "SET NULL"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			parent, child := generatedDependencyCollection("STORED", "COALESCE(parent_id, 'parent_id literal')")
			child.ForeignKeys[0].OnDelete = test.deletion
			child.ForeignKeys[0].OnUpdate = test.update
			err := validateSchemaCollection([]SchemaTable{parent, child})
			if err == nil {
				t.Fatal("expected stored generated foreign-key dependency to reject cascading action")
			}
			for _, fragment := range []string{`table "children"`, `foreign key "fk_children_parent"`, `column "parent_id"`, `stored generated column "parent_scope"`} {
				if !strings.Contains(strings.ToLower(err.Error()), strings.ToLower(fragment)) {
					t.Fatalf("expected error %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func TestValidateSchemaCollectionAllowsVirtualOrQuotedLiteralNonDependency(t *testing.T) {
	parent, virtualChild := generatedDependencyCollection("VIRTUAL", "COALESCE(parent_id, 'parent_id literal')")
	virtualChild.ForeignKeys[0].OnDelete = "CASCADE"
	if err := validateSchemaCollection([]SchemaTable{parent, virtualChild}); err != nil {
		t.Fatalf("expected virtual generated dependency to allow CASCADE: %v", err)
	}

	parent, storedChild := generatedDependencyCollection("STORED", "COALESCE(other_id, 'parent_id')")
	storedChild.ForeignKeys[0].OnDelete = "CASCADE"
	if err := validateSchemaCollection([]SchemaTable{parent, storedChild}); err != nil {
		t.Fatalf("expected quoted identifier text not to count as a dependency: %v", err)
	}
}

func generatedDependencyCollection(storage string, expression string) (SchemaTable, SchemaTable) {
	parent := validCollectionTable("parents")
	child := validCollectionChild()
	child.Columns[1].Nullable = true
	child.Columns = append(child.Columns,
		SchemaColumn{Name: "other_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "与外键无关的普通列。"},
		SchemaColumn{Name: "parent_scope", SQLType: "VARCHAR(64)", GeneratedSQL: expression, GeneratedStorage: storage, Comment: "生成作用域。"},
	)
	return parent, child
}

func assertDefinitionPresent(t *testing.T, definitions []string, want string) {
	t.Helper()
	for _, definition := range definitions {
		if definition == want {
			return
		}
	}
	t.Fatalf("expected exact definition %q in %q", want, definitions)
}

func assertDefinitionAbsent(t *testing.T, definitions []string, unwanted string) {
	t.Helper()
	for _, definition := range definitions {
		if definition == unwanted {
			t.Fatalf("unexpected obsolete definition %q in %q", unwanted, definitions)
		}
	}
}

func TestCompleteDDLComparatorRejectsContractDrift(t *testing.T) {
	const fixture = `CREATE TABLE IF NOT EXISTS fixture (
  id VARCHAR(64) NOT NULL COMMENT '稳定 ID。',
  parent_id VARCHAR(64) NULL COMMENT '父级 ID；JSON 对象（含括号）, 用户''s 值保持原样。',
  status VARCHAR(32) NOT NULL COMMENT '状态值。',
  PRIMARY KEY (id),
  KEY idx_fixture_status (status),
  CONSTRAINT fk_fixture_parent FOREIGN KEY (parent_id) REFERENCES parent (id) ON DELETE SET NULL,
  CONSTRAINT chk_fixture_status CHECK (status IN ('draft', 'archived'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='比较器测试表。';`

	want, err := parseCreateTableDefinitions(fixture, "fixture")
	if err != nil {
		t.Fatalf("parse fixture contract: %v", err)
	}
	mutations := []struct {
		name string
		sql  string
	}{
		{
			name: "column gains default",
			sql:  strings.Replace(fixture, "status VARCHAR(32) NOT NULL COMMENT", "status VARCHAR(32) NOT NULL DEFAULT 'draft' COMMENT", 1),
		},
		{
			name: "foreign key gains on update",
			sql:  strings.Replace(fixture, "ON DELETE SET NULL,", "ON DELETE SET NULL ON UPDATE CASCADE,", 1),
		},
		{
			name: "extra column",
			sql:  strings.Replace(fixture, "  PRIMARY KEY (id),", "  unexpected_json JSON NULL COMMENT '不允许的额外列。',\n  PRIMARY KEY (id),", 1),
		},
		{
			name: "extra index",
			sql:  strings.Replace(fixture, "  CONSTRAINT fk_fixture_parent", "  KEY idx_fixture_parent (parent_id),\n  CONSTRAINT fk_fixture_parent", 1),
		},
		{
			name: "extra constraint",
			sql:  strings.Replace(fixture, "  CONSTRAINT chk_fixture_status", "  CONSTRAINT chk_fixture_parent CHECK (parent_id <> ''),\n  CONSTRAINT chk_fixture_status", 1),
		},
		{
			name: "column loses comment",
			sql:  strings.Replace(fixture, "status VARCHAR(32) NOT NULL COMMENT '状态值。'", "status VARCHAR(32) NOT NULL", 1),
		},
	}

	for _, mutation := range mutations {
		t.Run(mutation.name, func(t *testing.T) {
			got, err := parseCreateTableDefinitions(mutation.sql, "fixture")
			if err != nil {
				t.Fatalf("parse mutated fixture: %v", err)
			}
			err = compareDDLDefinitions("fixture", want, got)
			if err == nil {
				t.Fatal("expected complete DDL comparator to reject contract drift")
			}
			for _, fragment := range []string{"fixture", "definition", "want", "got"} {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected useful diff %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func TestTableSuffixComparatorRejectsOptionDrift(t *testing.T) {
	const fixture = `CREATE TABLE IF NOT EXISTS fixture (
  id VARCHAR(64) NOT NULL COMMENT '稳定 ID。',
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用于 suffix（含括号）和用户''s 引号测试的中文表注释。';`
	const want = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用于 suffix（含括号）和用户''s 引号测试的中文表注释。';"
	mutations := []struct {
		name string
		sql  string
	}{
		{name: "wrong engine", sql: strings.Replace(fixture, "ENGINE=InnoDB", "ENGINE=MyISAM", 1)},
		{name: "wrong charset", sql: strings.Replace(fixture, "CHARSET=utf8mb4", "CHARSET=utf8", 1)},
		{name: "wrong collation", sql: strings.Replace(fixture, "COLLATE=utf8mb4_0900_ai_ci", "COLLATE=utf8mb4_bin", 1)},
		{name: "missing comment", sql: strings.Replace(fixture, " COMMENT='用于 suffix（含括号）和用户''s 引号测试的中文表注释。'", "", 1)},
		{name: "changed comment", sql: strings.Replace(fixture, "中文表注释", "被篡改的表注释", 1)},
		{name: "content after semicolon", sql: fixture + " ROW_FORMAT=DYNAMIC"},
	}

	for _, mutation := range mutations {
		t.Run(mutation.name, func(t *testing.T) {
			got, err := parseCreateTableSuffix(mutation.sql, "fixture")
			if err == nil {
				err = compareTableSuffix("fixture", want, got)
			} else {
				err = fmt.Errorf("table %q suffix mismatch: want %q, got parse error: %v", "fixture", want, err)
			}
			if err == nil {
				t.Fatal("expected table suffix comparator to reject option drift")
			}
			for _, fragment := range []string{"fixture", "suffix", "want", "got"} {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected useful suffix diff %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func TestCreateTableDefinitionParserRejectsNonCanonicalFormatting(t *testing.T) {
	const fixture = `CREATE TABLE IF NOT EXISTS fixture (
  id VARCHAR(64) NOT NULL COMMENT '稳定 ID。',
  status VARCHAR(32) NOT NULL COMMENT '状态值。',
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='格式测试表。';`
	mutations := []struct {
		name      string
		sql       string
		wantError string
	}{
		{name: "one-space indentation", sql: strings.Replace(fixture, "  status VARCHAR", " status VARCHAR", 1), wantError: "two-space indentation"},
		{name: "tab indentation", sql: strings.Replace(fixture, "  status VARCHAR", "\tstatus VARCHAR", 1), wantError: "two-space indentation"},
		{name: "missing intermediate comma", sql: strings.Replace(fixture, "COMMENT '状态值。',", "COMMENT '状态值。'", 1), wantError: "must end with a comma"},
		{name: "final comma", sql: strings.Replace(fixture, "  PRIMARY KEY (id)\n", "  PRIMARY KEY (id),\n", 1), wantError: "must not end with a comma"},
	}
	for _, mutation := range mutations {
		t.Run(mutation.name, func(t *testing.T) {
			_, err := parseCreateTableDefinitions(mutation.sql, "fixture")
			if err == nil || !strings.Contains(err.Error(), mutation.wantError) {
				t.Fatalf("expected parser error containing %q, got %v", mutation.wantError, err)
			}
		})
	}
}

func createTableNames(sql string) []string {
	const prefix = "CREATE TABLE IF NOT EXISTS "
	var names []string
	for _, line := range strings.Split(sql, "\n") {
		if !strings.HasPrefix(line, prefix) {
			continue
		}
		name, _, found := strings.Cut(strings.TrimPrefix(line, prefix), " (")
		if found {
			names = append(names, name)
		}
	}
	return names
}

func parseCreateTableDefinitions(sql string, table string) ([]string, error) {
	marker := "CREATE TABLE IF NOT EXISTS " + table + " ("
	start := strings.Index(sql, marker)
	if start < 0 {
		return nil, fmt.Errorf("table %q CREATE TABLE marker was not found", table)
	}
	openingParenthesis := start + len(marker) - 1
	closingParenthesis, err := matchingCreateTableParenthesis(sql, openingParenthesis)
	if err != nil {
		return nil, fmt.Errorf("table %q: %w", table, err)
	}
	if !strings.HasPrefix(sql[closingParenthesis:], ") ENGINE=") {
		return nil, fmt.Errorf("table %q closing parenthesis must be followed by ) ENGINE=", table)
	}

	body := sql[openingParenthesis+1 : closingParenthesis]
	if !strings.HasPrefix(body, "\n") || !strings.HasSuffix(body, "\n") {
		return nil, fmt.Errorf("table %q definitions must start and end on dedicated lines", table)
	}
	lines := strings.Split(strings.TrimSuffix(strings.TrimPrefix(body, "\n"), "\n"), "\n")
	if len(lines) == 0 || len(lines) == 1 && lines[0] == "" {
		return nil, fmt.Errorf("table %q must contain at least one definition", table)
	}

	definitions := make([]string, 0, len(lines))
	for index, line := range lines {
		if !strings.HasPrefix(line, "  ") || len(line) <= 2 || line[2] == ' ' || strings.ContainsRune(line, '\t') {
			return nil, fmt.Errorf("table %q definition %d must use exactly two-space indentation, got %q", table, index, line)
		}
		last := index == len(lines)-1
		if !last && !strings.HasSuffix(line, ",") {
			return nil, fmt.Errorf("table %q definition %d must end with a comma, got %q", table, index, line)
		}
		if last && strings.HasSuffix(line, ",") {
			return nil, fmt.Errorf("table %q final definition %d must not end with a comma, got %q", table, index, line)
		}
		definition := strings.TrimPrefix(line, "  ")
		if !last {
			definition = strings.TrimSuffix(definition, ",")
		}
		definitions = append(definitions, definition)
	}
	return definitions, nil
}

func parseCreateTableSuffix(sql string, table string) (string, error) {
	marker := "CREATE TABLE IF NOT EXISTS " + table + " ("
	start := strings.Index(sql, marker)
	if start < 0 {
		return "", fmt.Errorf("table %q suffix cannot be parsed because its CREATE TABLE marker was not found", table)
	}
	openingParenthesis := start + len(marker) - 1
	closingParenthesis, err := matchingCreateTableParenthesis(sql, openingParenthesis)
	if err != nil {
		return "", fmt.Errorf("table %q suffix: %w", table, err)
	}
	if !strings.HasPrefix(sql[closingParenthesis:], ") ") {
		return "", fmt.Errorf("table %q suffix must start on the closing-parenthesis line after exactly one space", table)
	}

	suffixStart := closingParenthesis + len(") ")
	semicolon, err := unquotedSemicolon(sql, suffixStart)
	if err != nil {
		return "", fmt.Errorf("table %q suffix: %w", table, err)
	}
	suffix := sql[suffixStart : semicolon+1]
	if strings.ContainsRune(suffix, '\n') || strings.ContainsRune(suffix, '\r') {
		return "", fmt.Errorf("table %q suffix must remain on one canonical line, got %q", table, suffix)
	}

	tail := sql[semicolon+1:]
	validTail := tail == "" || tail == "\n" || strings.HasPrefix(tail, "\n\nCREATE TABLE IF NOT EXISTS ")
	if !validTail {
		return "", fmt.Errorf("table %q suffix has unexpected content after its unique semicolon: got %q", table, tail)
	}
	return suffix, nil
}

func unquotedSemicolon(sql string, start int) (int, error) {
	inQuotedString := false
	for index := start; index < len(sql); index++ {
		character := sql[index]
		if character == '\'' {
			if inQuotedString && index+1 < len(sql) && sql[index+1] == '\'' {
				index++
				continue
			}
			inQuotedString = !inQuotedString
			continue
		}
		if character == ';' && !inQuotedString {
			return index, nil
		}
	}
	if inQuotedString {
		return 0, fmt.Errorf("contains an unterminated quoted string")
	}
	return 0, fmt.Errorf("must end with exactly one semicolon")
}

func matchingCreateTableParenthesis(sql string, openingParenthesis int) (int, error) {
	depth := 0
	inQuotedString := false
	for index := openingParenthesis; index < len(sql); index++ {
		character := sql[index]
		if character == '\'' {
			if inQuotedString && index+1 < len(sql) && sql[index+1] == '\'' {
				index++
				continue
			}
			inQuotedString = !inQuotedString
			continue
		}
		if inQuotedString {
			continue
		}
		switch character {
		case '(':
			depth++
		case ')':
			depth--
			if depth == 0 {
				return index, nil
			}
			if depth < 0 {
				return 0, fmt.Errorf("CREATE TABLE parentheses close before they open")
			}
		}
	}
	if inQuotedString {
		return 0, fmt.Errorf("CREATE TABLE contains an unterminated quoted string")
	}
	return 0, fmt.Errorf("CREATE TABLE contains unbalanced parentheses")
}

func compareDDLDefinitions(table string, want []string, got []string) error {
	if len(want) != len(got) {
		return fmt.Errorf("table %q definition count mismatch: want %d definitions, got %d; want=%q got=%q", table, len(want), len(got), want, got)
	}
	for index := range want {
		if want[index] != got[index] {
			return fmt.Errorf("table %q definition %d mismatch: want %q, got %q", table, index, want[index], got[index])
		}
	}
	return nil
}

func compareTableSuffix(table string, want string, got string) error {
	if want != got {
		return fmt.Errorf("table %q suffix mismatch: want %q, got %q", table, want, got)
	}
	return nil
}

func nonEmptyLines(sql string) []string {
	var lines []string
	for _, line := range strings.Split(strings.TrimSpace(sql), "\n") {
		if strings.TrimSpace(line) != "" {
			lines = append(lines, line)
		}
	}
	return lines
}

func hasDefinitionPrefix(sql string, fragment string) bool {
	for _, line := range strings.Split(sql, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), fragment) {
			return true
		}
	}
	return false
}

func assertSHA256Matches(t *testing.T, checksum string, sql string) {
	t.Helper()
	sum := sha256.Sum256([]byte(sql))
	want := hex.EncodeToString(sum[:])
	if checksum != want {
		t.Fatalf("expected checksum %q, got %q", want, checksum)
	}
}

func assertMigrationFileMatches(t *testing.T, relativePath string, want string) {
	t.Helper()
	_, testFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("resolve schema migration test source path")
	}
	repositoryRoot := filepath.Clean(filepath.Join(filepath.Dir(testFile), "..", "..", ".."))
	path := filepath.Join(repositoryRoot, filepath.FromSlash(relativePath))
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read migration file %s: %v", path, err)
	}
	if string(content) != want {
		t.Fatalf("migration file %s differs from generated SQL", path)
	}
}

func validCollectionTable(name string) SchemaTable {
	return SchemaTable{
		Name:         name,
		Purpose:      "集合校验测试表。",
		TableComment: "集合校验测试表。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "稳定主键。"},
		},
	}
}

func validCollectionChild() SchemaTable {
	child := validCollectionTable("children")
	child.Columns = append(child.Columns, SchemaColumn{Name: "parent_id", SQLType: "VARCHAR(64)", Comment: "父记录 ID。"})
	child.ForeignKeys = []SchemaForeignKey{{Name: "fk_children_parent", Columns: []string{"parent_id"}, ReferenceTable: "parents", ReferenceColumns: []string{"id"}}}
	return child
}

func TestAssetTablePreservesLegacyFieldsAndExplicitDefinitions(t *testing.T) {
	tables := AssetSchema().Tables
	if len(tables) == 0 {
		t.Fatal("expected the asset schema to contain at least one table")
	}

	table := tables[0]
	if len(table.Columns) == 0 {
		t.Fatal("expected legacy columns to remain populated")
	}
	if len(table.Indexes) == 0 {
		t.Fatal("expected legacy indexes to remain populated")
	}
	if len(table.ColumnDefinitions) == 0 {
		t.Fatal("expected explicit column definitions to be populated")
	}
	if table.ColumnDefinitions[0].Name != "id" {
		t.Fatalf("expected the first explicit column to be id, got %q", table.ColumnDefinitions[0].Name)
	}
	if table.CharacterSet != DefaultSchemaCharacterSet || table.Collation != DefaultSchemaCollation {
		t.Fatalf("asset table lacks explicit text defaults: charset=%q collation=%q", table.CharacterSet, table.Collation)
	}
}

func TestExplicitTableRendersCompositeUniqueAndForeignKey(t *testing.T) {
	table := SchemaTable{
		Name:         "child",
		Purpose:      "Store children belonging to a parent.",
		TableComment: "Child records.",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", DefaultSQL: "'child-1'", Comment: "Stable child identifier."},
			{Name: "parent_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "Owning parent identifier."},
			{Name: "slug", SQLType: "VARCHAR(190)", DefaultSQL: "'draft'", Comment: "Slug unique within the parent."},
			{Name: "normalized_slug", SQLType: "VARCHAR(190)", GeneratedSQL: "LOWER(slug)", GeneratedStorage: "STORED", Comment: "Normalized slug."},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_child_parent_slug", Columns: []string{"parent_id", "slug"}, Unique: true},
		},
		ForeignKeys: []SchemaForeignKey{
			{
				Name:             "fk_child_parent",
				Columns:          []string{"parent_id"},
				ReferenceTable:   "parent",
				ReferenceColumns: []string{"id"},
				OnDelete:         "CASCADE",
			},
		},
		Checks: []SchemaCheck{
			{Name: "chk_child_slug", Expression: "slug <> ''"},
		},
	}

	sql, err := RenderCreateTable(table)
	if err != nil {
		t.Fatalf("render explicit table: %v", err)
	}
	wantFragments := []string{
		"id VARCHAR(64) NOT NULL DEFAULT 'child-1' COMMENT 'Stable child identifier.'",
		"parent_id VARCHAR(64) NULL COMMENT 'Owning parent identifier.'",
		"slug VARCHAR(190) NOT NULL DEFAULT 'draft' COMMENT 'Slug unique within the parent.'",
		"normalized_slug VARCHAR(190) GENERATED ALWAYS AS (LOWER(slug)) STORED NOT NULL COMMENT 'Normalized slug.'",
		"PRIMARY KEY (id)",
		"UNIQUE KEY uq_child_parent_slug (parent_id, slug)",
		"CONSTRAINT fk_child_parent FOREIGN KEY (parent_id) REFERENCES parent (id) ON DELETE CASCADE",
		"CONSTRAINT chk_child_slug CHECK (slug <> '')",
	}
	lastPosition := -1
	for _, fragment := range wantFragments {
		position := strings.Index(sql, fragment)
		if position < 0 {
			t.Fatalf("expected %q in SQL, got:\n%s", fragment, sql)
		}
		if position <= lastPosition {
			t.Fatalf("expected %q after the preceding definition, got:\n%s", fragment, sql)
		}
		lastPosition = position
	}
}

func TestRenderCreateTableRejectsInvalidDefinitions(t *testing.T) {
	tests := []struct {
		name       string
		mutate     func(*SchemaTable)
		wantErrors []string
	}{
		{
			name: "invalid identifier",
			mutate: func(table *SchemaTable) {
				table.Name = "Invalid-Table"
			},
			wantErrors: []string{"table identifier", "Invalid-Table"},
		},
		{
			name: "identifier longer than mysql limit",
			mutate: func(table *SchemaTable) {
				table.Name = strings.Repeat("a", 65)
			},
			wantErrors: []string{"table identifier", "64 bytes"},
		},
		{
			name: "empty columns",
			mutate: func(table *SchemaTable) {
				table.Columns = nil
			},
			wantErrors: []string{`schema table "child"`, "at least one column"},
		},
		{
			name: "missing id",
			mutate: func(table *SchemaTable) {
				table.Columns = table.Columns[1:]
			},
			wantErrors: []string{`schema table "child"`, "id primary key"},
		},
		{
			name: "duplicate column",
			mutate: func(table *SchemaTable) {
				table.Columns = append(table.Columns, table.Columns[0])
			},
			wantErrors: []string{`table "child"`, `duplicate column "id"`},
		},
		{
			name: "empty sql type",
			mutate: func(table *SchemaTable) {
				table.Columns[1].SQLType = "  "
			},
			wantErrors: []string{`table "child" column "parent_id"`, "sqlType"},
		},
		{
			name: "default and generated conflict",
			mutate: func(table *SchemaTable) {
				table.Columns[2].DefaultSQL = "'draft'"
				table.Columns[2].GeneratedSQL = "LOWER(slug)"
			},
			wantErrors: []string{`table "child" column "slug"`, "defaultSql", "generatedSql"},
		},
		{
			name: "invalid generated storage",
			mutate: func(table *SchemaTable) {
				table.Columns[2].GeneratedSQL = "LOWER(slug)"
				table.Columns[2].GeneratedStorage = "PERSISTED"
			},
			wantErrors: []string{`table "child" column "slug"`, "generatedStorage", "PERSISTED"},
		},
		{
			name: "storage without generated expression",
			mutate: func(table *SchemaTable) {
				table.Columns[2].GeneratedStorage = "STORED"
			},
			wantErrors: []string{`table "child" column "slug"`, "generatedStorage", "generatedSql"},
		},
		{
			name: "empty index",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{{Name: "idx_child_slug"}}
			},
			wantErrors: []string{`table "child" index "idx_child_slug"`, "at least one column"},
		},
		{
			name: "unknown index column",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{{Name: "idx_child_missing", Columns: []string{"missing"}}}
			},
			wantErrors: []string{`table "child" index idx_child_missing`, `unknown column "missing"`},
		},
		{
			name: "duplicate index name",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{
					{Name: "idx_child_slug", Columns: []string{"slug"}},
					{Name: "idx_child_slug", Columns: []string{"parent_id"}},
				}
			},
			wantErrors: []string{`table "child"`, `duplicate index "idx_child_slug"`},
		},
		{
			name: "foreign key column count mismatch",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id", "tenant_id"}}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "equal non-zero"},
		},
		{
			name: "unknown foreign key column",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"missing"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}}}
			},
			wantErrors: []string{`table "child" foreign key fk_child_parent`, `unknown column "missing"`},
		},
		{
			name: "invalid foreign key action",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}, OnDelete: "ERASE"}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "ON DELETE", "ERASE"},
		},
		{
			name: "set null requires nullable local columns",
			mutate: func(table *SchemaTable) {
				table.Columns[1].Nullable = false
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}, OnUpdate: "SET NULL"}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "SET NULL", `column "parent_id"`, "nullable"},
		},
		{
			name: "duplicate foreign key name",
			mutate: func(table *SchemaTable) {
				foreignKey := SchemaForeignKey{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}}
				table.ForeignKeys = []SchemaForeignKey{foreignKey, foreignKey}
			},
			wantErrors: []string{`table "child"`, `duplicate foreign key "fk_child_parent"`},
		},
		{
			name: "empty check expression",
			mutate: func(table *SchemaTable) {
				table.Checks = []SchemaCheck{{Name: "chk_child_slug", Expression: "  "}}
			},
			wantErrors: []string{`table "child" check "chk_child_slug"`, "expression"},
		},
		{
			name: "duplicate check name",
			mutate: func(table *SchemaTable) {
				check := SchemaCheck{Name: "chk_child_slug", Expression: "slug <> ''"}
				table.Checks = []SchemaCheck{check, check}
			},
			wantErrors: []string{`table "child"`, `duplicate check "chk_child_slug"`},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			table := validExplicitSchemaTable()
			test.mutate(&table)

			_, err := RenderCreateTable(table)
			if err == nil {
				t.Fatalf("expected invalid schema to be rejected: %+v", table)
			}
			for _, fragment := range test.wantErrors {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected error %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func TestSchemaTablePrimaryIndexMatchesRenderedAndValidatedConvention(t *testing.T) {
	table := validExplicitSchemaTable()
	primary := SchemaTablePrimaryIndex()
	if primary.Name != "PRIMARY" || !primary.Unique || !reflect.DeepEqual(primary.Columns, []string{"id"}) {
		t.Fatalf("primary index contract=%#v", primary)
	}

	sql, err := RenderCreateTable(table)
	if err != nil {
		t.Fatalf("render table: %v", err)
	}
	if !strings.Contains(sql, "PRIMARY KEY ("+strings.Join(primary.Columns, ", ")+")") {
		t.Fatalf("rendered SQL does not use primary index contract %#v:\n%s", primary, sql)
	}

	table.Columns = table.Columns[1:]
	if _, err := RenderCreateTable(table); err == nil || !strings.Contains(err.Error(), primary.Columns[0]+" primary key") {
		t.Fatalf("missing conventional primary column error=%v", err)
	}
}

func validExplicitSchemaTable() SchemaTable {
	return SchemaTable{
		Name:         "child",
		Purpose:      "Store children belonging to a parent.",
		TableComment: "Child records.",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "Stable child identifier."},
			{Name: "parent_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "Owning parent identifier."},
			{Name: "slug", SQLType: "VARCHAR(190)", Comment: "Child slug."},
		},
	}
}
