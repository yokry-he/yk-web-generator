# 个人站点 Builder Phase 2：持久化与 HTTP API 设计

## 1. 文档状态

- 状态：已确认，待实施计划拆解。
- 上游规格：`2026-07-13-personal-site-builder-design.md`。
- 上游实现：Phase 1 的 TypeScript/Go Builder v1 契约、校验、命令、历史与 schema migration。
- 本阶段目标：让 BuilderDocument 从内存领域模型演进为可创建、读取、自动保存、创建版本、恢复版本和克隆模板的持久化资源。

本阶段只交付持久化与 HTTP API，不交付可视化编辑器、拖拽、个人主页组件包、资产上传或生成器消费 BuilderDocument 的转换流程。

## 2. 当前实现的根本问题

当前项目已有 `yk_projects`、`yk_templates`、`yk_template_versions` 等生成器资产表，但它们保存的是生成意图、目录资产和通用版本元数据，无法表达 Builder 的以下不变量：

1. 文档全局 revision 与页面独立 revision。
2. 页面级乐观锁和不同页面的安全并发合并。
3. 命令批次幂等键、请求指纹和可重放结果。
4. 不可变 BuilderDocument 版本快照。
5. 官方模板与个人模板的独立版本链。
6. 节点属性到媒体资产之间可查询、可约束的引用关系。

现有 schema 生成器还通过字段命名推导 SQL 类型，只能表达普通单列索引，不能可靠描述复合唯一索引、外键、检查约束、删除策略、默认值和迁移顺序。直接在现有表上塞入一个大 JSON 字段会让并发控制、模板治理和资产引用退化为应用层约定，因此不采用临时单表方案。

## 3. 方案选择

采用“关系型草稿元数据 + 页面 JSON + 不可变完整快照”的混合模型。

- 文档、页面、命令回执、版本、模板、模板版本、媒体资产和资产引用使用关系表。
- 当前草稿按页面保存 `page_json`，文档表保存全局设置、数据源和资产 ID 集合。
- 手动版本与模板版本保存完整 BuilderDocument JSON，创建后不可更新。
- UI 与 HTTP handler 不直接拼接 JSON 或 SQL；Go Builder Core 负责解码、迁移、校验和命令执行。
- 所有写操作通过应用服务和 `sql.Tx`，仓储只负责持久化语义。

不采用纯 JSON 单表，因为它无法高质量满足不同页面并发编辑和引用查询；不采用完整事件溯源，因为 Phase 2 不需要长期保留每条命令作为事实日志，幂等命令回执与不可变版本已经覆盖恢复、审计和重试需求。

## 4. 分层与模块边界

```text
HTTP
└── backend/internal/builderapi
    ├── 严格请求解码与响应映射
    ├── Idempotency-Key / If-Match 解析
    └── 路由注册

Application
└── backend/internal/builderapp
    ├── 文档创建与读取
    ├── 命令批次与并发策略
    ├── 版本创建与恢复
    ├── 模板保存与克隆
    └── Repository / Transaction 接口

Domain
└── backend/internal/builder
    ├── BuilderDocument v1
    ├── 命令、逆命令与校验
    └── schema migration

Infrastructure
└── backend/internal/storage
    ├── MySQL Builder repository
    ├── transaction runner
    └── migration catalog / runner
```

约束：

- `builder` 不依赖 HTTP、MySQL 或模板业务。
- `builderapp` 不依赖 `net/http`，只依赖领域和端口接口。
- `builderapi` 不执行 SQL，不直接修改 BuilderDocument。
- `storage` 不决定冲突策略，只实现事务、锁和持久化。
- `backend/cmd/server` 只负责依赖装配和路由注册，避免继续堆积 Builder 业务逻辑。

### 4.1 所有权与只读能力边界

- `backend/internal/builder` 是 Builder 模型 clone 的唯一事实源。`CloneDocument`、`CloneCommands` 被领域 command、migration 和 builderapp record 共同使用，应用层不得再手写一份 Builder 字段复制逻辑。
- 一次 clone operation 在整份文档或整批命令内共享 identity state；共享 Node、共享 map、重叠 slice backing range 与引用环均失败。节点使用显式栈，动态 reflect 递归受 256 层上限保护。
- 在任何输出容器分配前完成 10,000 node、100,000 dynamic value 与 256 dynamic depth 预算检查。该 node 上限明确容纳 6,000 层合法兼容 fixture；超限统一 fail closed。
- 动态值域与 JSON 持久化一致：string/bool/integer/unsigned/finite float/有效 `json.Number`/map string keys/slice/array/null；保留命名类型与 nil/empty 语义，拒绝 NaN、Inf、无效 `json.Number`、pointer、func、channel 与其他类型。
- 非事务读取依赖使用不带 `LockMode` 的 `ReadStore`，只含项目、文档、版本与模板纯读方法。事务回调使用 `Store`，后者才持有 `LockUpdate` 与写入/租约能力。MySQL adapter 因而分别提供只读 wrapper 与 tx store。
- builderapp 稳定错误码只识别包内私有 `*codedError` sentinel 及其 `%w` 包装；外部依赖即使实现同名 `Code()` 也统一映射为 `internal_error`。

## 5. Schema 元数据治理

### 5.1 兼容性要求

扩展 `generator.AssetTable` 时保留现有 JSON 字段：

- `name`
- `purpose`
- `tableComment`
- `columns`
- `columnComments`
- `indexes`

新增结构化字段：

- `columnDefinitions[]`
- `indexDefinitions[]`
- `foreignKeys[]`
- `checks[]`

旧前端仍可读取字符串列名和索引名；迁移生成器使用结构化定义，不再通过字段名称猜测 Builder 新表的 SQL 类型和约束。

### 5.2 迁移目录

新增：

- `deployments/mysql/002_builder_persistence.up.sql`
- `deployments/mysql/002_builder_persistence.down.sql`

增加 `yk_schema_migrations` 迁移账本，至少保存：

- `version`
- `name`
- `checksum`
- `applied_at`
- `execution_ms`

迁移 runner 按版本顺序执行，校验文件 checksum。已执行版本的 checksum 不一致时停止，不自动覆盖。

### 5.3 001 兼容与升级

- 全新数据库：初始化账本，依次执行 001、002，再执行内置目录种子。
- 已有 001 数据库：通过已知基础表存在性和字段检查确认 001 状态，写入 001 基线账本，再执行 002。
- 状态不完整或表结构与 001 不符：停止并报告，不猜测修复。
- 现有 `/api/private-deployment/schema` 字段继续存在，新增 `migrations[]` 暴露版本、名称、路径和 checksum。

## 6. 数据库模型

所有新表使用 InnoDB、`utf8mb4_0900_ai_ci`、`DATETIME(6)` UTC 时间，并为表、列、索引、外键和检查约束提供中文业务注释。

### 6.1 `yk_builder_documents`

职责：保存 Builder 草稿的全局状态和并发 revision。

主要字段：

- `id VARCHAR(64)`：Builder 文档稳定 ID。
- `project_id VARCHAR(64)`：关联 `yk_projects.id`，一个项目最多一个当前 Builder 文档。
- `template_package_id VARCHAR(190)`：创建文档时使用的模板包稳定 ID。
- `source_template_id VARCHAR(64) NULL`、`source_template_version_number BIGINT UNSIGNED NULL`：记录克隆来源；个人模板不写入旧 `yk_templates` 外键，避免混用两套模板版本模型。
- `schema_version INT UNSIGNED`：BuilderDocument schema 版本，不等于 revision。
- `revision BIGINT UNSIGNED`：任意成功写入后递增的全局乐观锁版本。
- `status VARCHAR(32)`：`draft`、`archived`。
- `default_theme_id VARCHAR(190)`。
- `global_settings_json JSON`。
- `data_sources_json JSON`。
- `asset_ids_json JSON`：兼容 BuilderDocument v1 的资产 ID 集合；可查询引用以引用表为准。
- `created_by VARCHAR(64)`、`updated_by VARCHAR(64)`。
- `created_at`、`updated_at`。

约束：

- `UNIQUE(project_id)`。
- `CHECK(schema_version > 0)`。
- `CHECK(status IN ('draft','archived'))`。
- `FOREIGN KEY(project_id) REFERENCES yk_projects(id) ON DELETE CASCADE`。

### 6.2 `yk_builder_pages`

职责：保存可独立并发修改的页面草稿。

主要字段：

- `id VARCHAR(64)`：与 BuilderPage.id 相同。
- `document_id VARCHAR(64)`。
- `page_key VARCHAR(190)`。
- `route_path VARCHAR(512)`。
- `title VARCHAR(190)`。
- `sort_order INT`。
- `page_revision BIGINT UNSIGNED`。
- `page_json JSON`：完整 BuilderPage，不保存整个文档。
- `created_at`、`updated_at`。

约束：

- `UNIQUE(document_id, page_key)`。
- `UNIQUE(document_id, route_path)`。
- `UNIQUE(document_id, sort_order)`。
- `UNIQUE(document_id, id)`：作为资产引用复合外键的候选键，强制页面与文档聚合归属一致。
- `FOREIGN KEY(document_id) ... ON DELETE CASCADE`。

### 6.3 `yk_builder_command_receipts`

职责：保证非幂等 HTTP 写请求可安全重试，并保存已完成响应。

主要字段：

- `id`、`document_id`。
- `idempotency_key VARCHAR(190)`：应用层只接受小写 ASCII 语法 `[a-z0-9][a-z0-9._:-]{0,189}`，避免大小写不敏感数据库排序规则把不同客户端 key 合并。
- `request_fingerprint CHAR(64)`：规范请求体 SHA-256。
- `status VARCHAR(32)`：`processing`、`completed`、`failed`。
- `base_revision`、`result_revision`。
- `page_id`、`base_page_revision`、`result_page_revision`。其中 `page_id` 是诊断定位元数据，不建立页面外键；写入时若非空，仓储必须验证页面属于同一 `document_id`，页面删除后回执继续按 24 小时保留策略存在。
- `client_session_id VARCHAR(190)`。
- `processing_token CHAR(64)`、`processing_expires_at DATETIME(6)`：处理中请求的短租约所有权和过期时间，防止进程崩溃后 key 永久卡死。
- `request_json JSON`、`response_json JSON`。
- `expires_at`、`created_at`、`completed_at`。

约束：

- `UNIQUE(document_id, idempotency_key)`。
- `CHECK(status IN ('processing','completed','failed'))`。
- 文档删除时级联删除回执。

同一个 key 搭配不同指纹返回 `422 idempotency_key_reused`；已完成的相同请求返回原响应；仍在有效处理租约内返回 `409 request_in_progress`。租约过期后，相同指纹请求可通过条件更新取得新的 processing token 并继续；旧 worker 在最终事务中 token 不匹配时不得写文档或完成回执。默认处理租约为 2 分钟，完成回执保留 24 小时。

### 6.4 `yk_builder_versions`

职责：保存用户手动创建或恢复前自动创建的不可变完整快照。

主要字段：

- `id`、`document_id`。
- `version_number BIGINT UNSIGNED`。
- `source_revision BIGINT UNSIGNED`。
- `schema_version INT UNSIGNED`。
- `label VARCHAR(190)`、`description TEXT`。
- `document_json JSON`。
- `content_sha256 CHAR(64)`。
- `created_by`、`created_at`。

约束：

- `UNIQUE(document_id, version_number)`。
- `UNIQUE(document_id, content_sha256)` 防止同一文档重复创建相同快照。
- 无 UPDATE API；恢复版本只更新草稿并创建新的 revision，不修改历史版本。

### 6.5 `yk_builder_templates`

职责：描述官方模板和用户保存的个人模板。

主要字段：

- `id`、`template_package_id`。
- `owner_id NULL`：官方模板为空，个人模板为用户 ID。
- `kind VARCHAR(32)`：`official`、`personal`。
- `name`、`slug`、`description`。
- `status VARCHAR(32)`：`draft`、`published`、`archived`。
- `current_version_number BIGINT UNSIGNED`。
- `created_at`、`updated_at`。

约束：

- `UNIQUE(owner_id, slug)`；MySQL 对 NULL 的唯一语义不足以约束官方 slug，因此另加生成列 `owner_scope`，使用 `COALESCE(owner_id,'official')`，并建立 `UNIQUE(owner_scope, slug)`。
- `CHECK(kind IN ('official','personal'))`。
- `CHECK(status IN ('draft','published','archived'))`。

### 6.6 `yk_builder_template_versions`

职责：保存模板不可变版本。

字段包含 `template_id`、`version_number`、`schema_version`、`document_json`、`content_sha256`、`release_notes`、`created_by`、`created_at`。

约束：

- `UNIQUE(template_id, version_number)`。
- `UNIQUE(template_id, content_sha256)`。
- 模板删除时级联删除版本；已被 Builder 文档引用的模板版本只保存来源元数据，不建立会阻止历史读取的强外键。

### 6.7 `yk_media_assets`

Phase 2 只建立资产元数据，不实现上传。

主要字段：

- `id`、`owner_id`。
- `kind`、`mime_type`、`byte_size`。
- `storage_provider`、`object_key`。
- `sha256`、`width`、`height`、`metadata_json`。
- `status`、`created_at`、`updated_at`。

约束：

- `UNIQUE(storage_provider, object_key)`。
- `UNIQUE(owner_id, sha256)` 用于同一所有者去重。
- `CHECK(byte_size >= 0)`。

### 6.8 `yk_builder_asset_references`

职责：把动态节点属性中的资产 ID 转换为可查询引用。

主要字段：

- `id`、`document_id`、`asset_id`。
- `page_id NULL`、`node_id VARCHAR(64) NULL`。
- `property_path VARCHAR(512) NULL`：注册表声明的属性路径，不接受任意 SQL/JSONPath。
- `created_at`。

约束：

- 使用不可空生成列把 NULL 规范化为空字符串，再建立 `UNIQUE(document_id, page_scope, node_scope, property_scope, asset_id)`，避免 MySQL 复合唯一索引对 NULL 的重复放行。
- `page_scope` 必须是 `VIRTUAL GENERATED ALWAYS AS (COALESCE(page_id,''))`；`node_scope`、`property_scope` 保持 `STORED`。MySQL 8.4 禁止 STORED 生成列的基列使用 `CASCADE` 或 `SET NULL` 外键动作，而 `page_id` 需要随页面级联清理，因此 VIRTUAL 是数据库可执行且仍由数据库维护/可索引的长期方案。
- 页面引用使用 `(document_id,page_id) REFERENCES yk_builder_pages(document_id,id) ON DELETE CASCADE`，从数据库层阻止跨文档页面引用；`page_id` 为 NULL 时按 MySQL MATCH SIMPLE 语义表示文档级引用。文档外键继续级联，资产外键使用 `RESTRICT`。

Phase 2 尚未交付个人主页组件包及其资产属性 Schema，因此只为 `BuilderDocument.assetIds` 写入文档级引用，`page_id/node_id/property_path` 为空。Phase 4 注册真实组件后，由模板包提供 AssetReferenceResolver，把粗粒度引用替换为节点属性级引用；Phase 2 不扫描任意字符串猜测资产 ID。

## 7. 文档装配与持久化不变量

仓储读取草稿时：

1. 读取文档全局行。
2. 按 `sort_order, id` 读取页面。
3. 组装 BuilderDocument。
4. 运行 schema migration 到当前版本。
5. 使用对应模板包注册表重新校验。

写入前再次校验。任何 JSON 解码、schema migration、组件注册或语义校验失败都不写数据库。

文档表的 `revision` 与返回 BuilderDocument.revision 完全一致。页面 revision 是存储并发元数据，不写入 BuilderDocument v1 JSON，API 在 `pageRevisions` 中返回。

## 8. 命令批次、事务与并发

### 8.1 请求模型

```json
{
  "baseRevision": 12,
  "pageId": "page-home",
  "basePageRevision": 5,
  "clientSessionId": "session-...",
  "commands": []
}
```

`Idempotency-Key` 使用请求头传递，必须匹配 `[a-z0-9][a-z0-9._:-]{0,189}`；大写、Unicode、空白和控制字符均在预留回执前拒绝。服务端对规范化后的请求体计算指纹。

### 8.2 事务顺序

1. `BeginTx`。
2. 创建或读取幂等回执；复用 key 时比较指纹。
3. 通过主键执行 `SELECT ... FOR UPDATE` 锁定文档行。
4. 读取页面及 page revision。
5. 分类命令作用域并执行乐观锁判断。
6. 使用 Go Builder Core 顺序执行命令，每条命令都生成逆命令但 API 不持久化本地 undo 栈。
7. 重新校验完整文档。
8. 更新受影响页面、全局字段和资产引用。
9. 全局 revision 增加 1；受影响页面 revision 增加 1。
10. 写入 completed 回执和规范响应。
11. Commit。

幂等回执预留与文档写入使用两个短事务：第一个事务创建或取得 processing 租约并立即提交；第二个事务锁定回执与文档、验证 processing token，再把文档变更和 completed/failed 规范响应一起提交。这样并发请求能观察 processing 状态，同时文档结果和最终回执保持原子一致。预留事务失败不会修改文档；第二个事务回滚会保留可超时接管的 processing 回执。

事务内只使用 `sql.Tx`，不调用事务外 `sql.DB`。锁定条件必须命中主键或唯一索引，避免无界范围锁。

### 8.3 作用域与冲突

- 页面作用域：所有命令只读写请求 `pageId` 下的节点，且不修改主题、全局设置、数据源或其他页面。
- 全局作用域：`ApplyTheme`、`RestoreSnapshot`、跨页移动、数据源或全局设置变更。
- Phase 2 API 不接受跨页 `MoveNode`；未来若支持，必须按稳定 document/page ID 顺序锁定。
- Phase 2 不新增页面生命周期命令；文档创建或模板克隆会持久化已有页面。页面新增、删除、复制和排序命令在 Phase 3 编辑器计划中与 UI 一起扩展，避免在没有交互与撤销设计时先暴露不完整 API。

判断规则：

- `currentRevision == baseRevision`：按正常流程执行。
- 全局 revision 已变化，但页面命令且 `currentPageRevision == basePageRevision`：把命令应用到最新文档，允许不同页面安全合并。
- 同页面 revision 不一致：`409 page_revision_conflict`。
- 全局命令且 revision 不一致：`409 document_revision_conflict`。
- 请求声明 pageId 与实际命令作用域不一致：`422 command_scope_invalid`。

响应返回 `revision`、`pageRevisions`、规范化文档和 `ETag: "builder-{id}-r{revision}"`。写请求同时接受 `If-Match`；如果同时提供 body baseRevision，两者必须一致。

## 9. HTTP API

所有请求只接受单一 JSON 值、拒绝未知结构字段、限制 body 大小，并返回统一错误体：

```json
{
  "error": {
    "code": "page_revision_conflict",
    "message": "...",
    "details": {},
    "requestId": "..."
  }
}
```

路由：

- `POST /api/builder/documents`：为已有项目创建文档，可从模板版本克隆。
- `GET /api/builder/documents/{id}`：返回文档、revision、pageRevisions、ETag。
- `POST /api/builder/documents/{id}/commands`：幂等提交命令批次。
- `POST /api/builder/documents/{id}/versions`：创建不可变版本。
- `GET /api/builder/documents/{id}/versions`：分页列出版本，不默认返回大型 document_json。
- `GET /api/builder/documents/{id}/versions/{versionId}`：读取具体快照。
- `POST /api/builder/documents/{id}/versions/{versionId}/restore`：按 baseRevision 恢复为新草稿 revision；恢复前自动创建保护快照。
- `POST /api/builder/documents/{id}/templates`：把当前草稿保存为个人模板新版本。
- `GET /api/builder/templates`：按 official/personal、状态和模板包筛选。
- `POST /api/builder/templates/{templateId}/clone`：从指定模板版本创建新项目与独立文档副本。

状态码：

- `200`：读取、幂等重放、命令更新、恢复。
- `201`：创建文档、版本、模板或克隆项目。
- `400`：非法 JSON、未知字段、缺少幂等键。
- `404`：文档、页面、版本或模板不存在。
- `409`：revision 冲突、请求仍在处理、唯一资源冲突。
- `412`：`If-Match` 不满足。
- `422`：命令、Schema、放置规则、幂等 key 复用或作用域无效。
- `503`：Builder 数据库不可用。

## 10. 模板语义

- 官方模板只能由系统迁移/种子创建，普通 API 不允许覆盖。
- 个人模板保存的是完整不可变 BuilderDocument 快照，不引用仍可变化的草稿页。
- 从模板克隆时生成新的 project/document/page/node ID 映射，避免不同项目共享可变 ID。
- 克隆后文档 revision 为 0，所有页面 revision 为 0。
- 模板版本使用其保存时的 schemaVersion；读取/克隆时通过连续 migration 升级，原始快照不改写。

## 11. 安全、限制与可观测性

- Phase 2 沿用当前平台身份；所有 owner/created_by/updated_by 来自服务端会话，不信任请求体。
- 文档和模板读取必须执行所有者或管理员权限检查。
- 命令批次最多 100 条；HTTP JSON body 最大 2 MiB；单页面持久化 JSON 最大 2 MiB；完整版本或模板版本 JSON 最大 10 MiB；单文档最多 32 个页面。
- 版本列表默认每页 20 条、最大 100 条；幂等回执默认保留 24 小时。这些默认值通过环境变量配置，但服务端始终设置不可绕过的上限。
- 不记录完整文档到普通日志；日志只记录文档 ID、revision、命令类型、耗时、结果和错误码。
- 幂等回执有过期时间；清理由后续维护任务执行，本阶段提供 repository 删除接口和索引。
- API 记录创建版本、恢复、保存模板和冲突事件到审计接口。

## 12. 错误处理

应用层定义可判别错误：

- `ErrNotFound`
- `ErrDocumentConflict`
- `ErrPageConflict`
- `ErrCommandScope`
- `ErrValidation`
- `ErrIdempotencyReuse`
- `ErrRequestInProgress`
- `ErrTemplateImmutable`
- `ErrPersistenceUnavailable`

HTTP 层只负责映射状态码。MySQL duplicate key、deadlock、lock wait timeout 和连接错误由 storage 转换为稳定错误；deadlock/lock timeout 不在 handler 内无限重试。幂等请求可由客户端使用同一个 key安全重试。

## 13. 迁移、兼容与回滚

### 13.1 影响范围

- 修改 generator schema 元数据和迁移响应。
- 新增 8 张 Builder 业务表和 1 张迁移账本表。
- 新增 Builder API 路由和 MySQL repository。
- 不修改 Phase 1 JSON schemaVersion。
- 不修改现有非 Builder 生成接口、模板输出或个人主页模板源码。

### 13.2 当前 Docker MySQL 验证

用户已授权在当前本地 Docker MySQL 执行真实迁移与回滚。执行前必须：

1. 确认数据库和容器身份。
2. 检查所有 002 表是否已存在及行数。
3. 如果发现非空 Builder 表，停止并要求用户确认备份，不能执行 down migration。
4. 记录 001 表数量和关键表行数，确保 002 不影响既有数据。

验证流程：

```text
preflight
→ apply 002
→ inspect columns/indexes/FKs/checks/comments
→ run repository/API integration tests
→ insert only synthetic Phase 2 data
→ run down 002
→ confirm only 002 objects removed and 001 data unchanged
→ re-apply 002
→ final smoke test
```

down migration按外键依赖逆序删除 002 表与 002 账本记录，不删除 001 表。若迁移过程中失败，runner 记录失败步骤并停止；DDL 行为以 MySQL 实际事务能力为准，不能声称整个 DDL 文件天然原子。

`page_scope` 从 STORED 调整为 VIRTUAL、页面候选键和复合外键均在 002 首次上线前完成，因此没有生产数据迁移或双写兼容负担。若验证失败，使用 002 Down 删除本版本业务表，再用修正后的 Up 重建；回滚不会触碰 001。该选择避免通过额外 scope 列或应用层清理制造长期一致性债务，并由 Task 14 在真实 MySQL 8.4 上执行 up→down→up、`SHOW CREATE TABLE` 和跨文档非法引用测试。

### 13.3 小范围备选方案

如果迁移元数据治理影响现有 schema API，最小备选是保留原 AssetSchema 实现，仅为 002 增加独立迁移 catalog。妥协是 001 和 002 使用两套表描述方式，长期维护成本更高，因此只在兼容测试证明结构化扩展无法保持现有响应时采用。

## 14. 测试与验收

### 14.1 单元测试

- migration catalog 排序、checksum、重复版本和已执行版本漂移。
- DDL 包含全部注释、复合唯一索引、外键、检查约束和 down 逆序。
- repository JSON round-trip、排序、分页和错误转换。
- application 创建、读取、页面合并、全局冲突、同页冲突。
- 幂等首次请求、完成重放、并发重复、指纹复用。
- 版本去重、不可变、恢复保护快照。
- 官方模板不可修改、个人模板版本化、克隆 ID 完全独立。
- HTTP 严格 JSON、body 限制、ETag/If-Match 和错误映射。

### 14.2 MySQL 集成测试

- 空库 001→002。
- 已有 001→002。
- 002 up→down→up。
- 外键、复合唯一索引、JSON 和检查约束实际生效。
- `SHOW CREATE TABLE` 确认 `page_scope` 为 VIRTUAL、`node_scope/property_scope` 为 STORED，复合页面外键可创建且页面级联删除生效。
- 跨文档 `(document_id,page_id)` 资产引用写入失败；文档级 `page_id=NULL` 引用成功。
- 两连接并发提交同页、不同页和同一幂等 key。
- 事务中途失败不产生半保存页面或 completed 回执。

### 14.3 全仓验证

```bash
go test ./...
go test -race ./backend/internal/builder ./backend/internal/builderapp
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix templates/personal-homepage-vue/source run build
git diff --check
```

### 14.4 Phase 2 完成标准

- migration clean install、upgrade、rollback、re-upgrade 全部通过。
- 当前 Docker MySQL 完成真实验证，001 数据未变化。
- autosave 命令批次幂等，超时后可安全重试。
- 同页面冲突稳定返回 409，不同页面安全合并。
- 版本不可变且恢复不覆盖历史。
- 官方/个人模板版本与克隆语义通过测试。
- 所有 API、数据库结构、注释、README、迁移 runbook 同步。
- Phase 1 核心、现有生成接口和个人主页模板构建无回归。
