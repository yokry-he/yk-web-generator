# Builder persistence 运维手册

本文面向 YK Web Generator 私有化部署的开发、发布和数据库运维人员，说明 Builder 与认证 MySQL 架构、迁移 002/003/004/005 的上线与回滚验证、数据约束和故障处理。所有命令默认从仓库根目录执行。

> `down --to 001` 会按 005→004→003→002 删除认证对象、package-version 列及全部 9 张 Builder/媒体表以及其中的数据。生产库、共享库或包含任何业务记录的库不得执行回滚验证脚本。目标必须是隔离且无其他 writer 的验证库，并停止 API writer；先备份，再核对目标，最后才允许显式确认。应用版本回滚应保留 002/003/004/005 schema 与数据，只回滚应用二进制。

## 1. 交付边界与数据流

Builder persistence 默认关闭。服务端鉴权默认关闭所有业务入口：未携带 Cookie 的 `/api/builder/*` 和其他业务 API 返回 401；持久化关闭但请求携带 Cookie 时返回 503 `authentication_unavailable`。健康检查和显式认证 bootstrap 路由保持可用，不再回退到旧 Bearer 会话。设为 `true` 后，API 启动顺序为：

```text
读取 MySQL 配置
  -> 连接 MySQL
  -> 只读 Verify(005)：ledger + checksum + live schema
  -> 组装 MySQL repository / builderapp / builderapi
  -> 开始监听 HTTP
```

API 启动不会创建 migration ledger、执行 DDL 或自动升级数据库。迁移必须由运维命令先完成；验证失败时服务在监听端口前退出，错误不会包含 DSN 或密码。

Phase 2 当前包含持久化 repository、应用服务、HTTP API、乐观并发、幂等回执、不可变版本/模板快照和进程内平台审计桥接。它不包含可视化编辑器 UI、实时多人协同、发布流水线、对象存储上传 API、持久化平台会话或事务型审计 outbox。审计投递是可观测的 best-effort：投递失败会写脱敏日志，但不会把已经提交的业务写反转为 `503`。

## 2. 迁移与表职责

- `001_private_asset_model`：平台账号、模板目录、项目、生成/预览/部署和审计基线，共 16 张 `yk_` 表。
- `002_builder_persistence`：Builder 持久化与媒体资产元数据，共 8 张表。
- `003_builder_creation_receipts`：创建型操作的跨项目幂等租约与终态响应，共 1 张表；不修改 001/002 对象。
- `004_builder_package_versions`：为文档、模板目录和不可变模板版本增加精确 package version；仅对可证明的 personal-site 历史行回填 `1.0.0`，未知包保持 NULL 并由应用失败关闭。
- `005_authentication_and_login_branding`（`deployments/mysql/005_authentication_and_login_branding.up.sql`、`deployments/mysql/005_authentication_and_login_branding.down.sql`）：新增 `yk_auth_identities`、`yk_auth_challenges`、`yk_auth_brand_configs`、`yk_auth_brand_asset_references` 四张认证表，并在账号、会话与媒体表增加 23 个认证列及配套索引/CHECK。
- `yk_schema_migrations`：迁移 ledger，保存版本、名称、up/down checksum、耗时和应用时间。

| 表 | 职责 | 关键约束 |
| --- | --- | --- |
| `yk_builder_documents` | 每个项目的当前 Builder 聚合根 | `project_id` 唯一；引用 `yk_projects`；`schema_version > 0`；状态仅 `draft/archived` |
| `yk_builder_pages` | 页面树、路由、排序和页面修订号 | 文档内 `page_key`、`route_path`、`sort_order` 唯一；删除文档级联 |
| `yk_builder_command_receipts` | 幂等请求、处理租约和终态重放 | `(document_id,idempotency_key)` 唯一；状态仅 `processing/completed/failed` |
| `yk_builder_versions` | 不可变文档版本快照 | 文档内版本号和内容 SHA-256 分别唯一 |
| `yk_builder_templates` | 官方/个人 Builder 模板元数据 | `owner_scope + slug` 唯一；kind、owner 和 status 检查约束 |
| `yk_builder_template_versions` | 不可变模板版本快照 | 模板内版本号和内容 SHA-256 分别唯一 |
| `yk_media_assets` | 媒体对象位置、摘要和状态元数据 | provider/object key 全局唯一；owner/SHA-256 唯一；不保存签名 URL |
| `yk_builder_asset_references` | 文档/页面到媒体资产的强引用 | 文档和资产外键；复合页面外键保证页面属于同一文档 |
| `yk_builder_creation_receipts` | 模板克隆的创建租约与精确重放 | `(actor_id,operation_scope,idempotency_key)` 唯一；成功终态保存 project/document ID 与规范响应 JSON |

### 2.1 业务不变量

- 一个 `yk_projects` 项目最多拥有一个当前 Builder 文档。
- 文档 `revision` 与页面 `page_revision` 是独立的单调乐观锁；冲突必须重新读取，不得在数据库中手工改小修订号。
- 页面按 `sort_order,id` 稳定装配；页面键、路由和排序位置在同一文档内不可重复。
- 版本和模板版本创建后不可原地改写。恢复历史版本会写入当前文档的新 revision，不修改历史快照。
- personal 模板必须有 owner，official 模板不得有 owner；模板 package、owner、kind、slug 和 `created_at` 创建后保持不可变。
- 媒体二进制不在 MySQL 中；`yk_media_assets` 只保存受管对象存储位置与元数据。有引用时资产删除受限制。
- 所有应用时间以 UTC 写入 `DATETIME(6)`；不要依赖 MySQL session timezone 生成业务时间。

## 3. 环境变量

| 变量 | 默认/要求 | 用途 |
| --- | --- | --- |
| `MYSQL_HOST` | `127.0.0.1`（Go 默认）；Compose 通常为 `mysql` | MySQL 主机 |
| `MYSQL_PORT` | `3306` | MySQL 端口 |
| `MYSQL_DATABASE` | `yk_web_generator` | 目标数据库 |
| `MYSQL_USER` | `yk_admin` | 应用/迁移账号 |
| `MYSQL_PASSWORD` | 必须由部署安全配置 | MySQL 密码；不得写入终端、工单或日志 |
| `MYSQL_ROOT_PASSWORD` | 验证脚本必需 | 仅在容器内 root processlist gate 使用，以确保能看见所有用户连接；值不进入 argv/输出 |
| `BUILDER_PERSISTENCE_ENABLED` | `false` | 只有最新 005 已应用且 verify 成功后才设为 `true` |
| `AUTH_LEGACY_EXCHANGE_ENABLED` | `false` | 仅在旧 Bearer 一次性交换窗口临时启用；业务 API 始终拒绝 Bearer |
| `AUTH_LEGACY_EXCHANGE_DEADLINE` | unset | 交换启用时必填 RFC3339 截止时间；过期自动返回 410 |
| `CONFIRM_DESTRUCTIVE_MIGRATION` | unset | migration CLI 执行 `down --to 001` 时必须临时为最新版本 `005` |
| `CONFIRM_BUILDER_MIGRATION_ROLLBACK` | unset | 回滚验证脚本必须临时为 `1` |
| `BUILDER_MIGRATION_ENV_FILE` | `deployments/private.env` | 验证脚本的可选 env 文件覆盖；测试/隔离环境使用 |

`scripts/verify-builder-migration.sh` 逐行解析 `KEY=VALUE`，不会 `source` 或 `eval` env 文件。`deployments/private.env` 中的 `MYSQL_HOST=mysql` 是容器内服务名；脚本在宿主机运行 migration CLI 时强制使用 `127.0.0.1`，并要求 `docker compose port mysql 3306` 的实际发布端口与 `MYSQL_PORT` 一致，SQL 检查则通过同一个 Compose `mysql` service 执行。脚本不允许远程 host override，避免 CLI 修改一套库而 preflight 检查另一套库。它只打印 CLI 实际 host、port、database、Compose service/container，不打印密码或完整 DSN。密码仅作为迁移子进程环境和容器内 `MYSQL_PWD` 使用。

## 4. 日常状态、升级与启动

### 4.1 状态与只读验证

```bash
go run ./backend/cmd/migrate status
go run ./backend/cmd/migrate verify --to 005
```

`status` 显示 catalog 与 ledger 状态；如果 migration ledger 尚不存在，它会通过 `CREATE TABLE IF NOT EXISTS` 初始化 ledger，因此不能视为绝对只读。`verify` 才是 query-only 检查：目标版本必须已记账，所有已应用 checksum 必须与仓库一致，002/003/004/005 的表、列、主键/索引、外键、生成列、默认值和检查约束必须匹配。004-only 数据库必须拒绝服务启动，不能依赖响应文案冒充 005 已应用。

### 4.2 首次升级或正常发布

1. 确认 `BUILDER_PERSISTENCE_ENABLED=false`。
2. 记录 `status`，完成备份并验证备份可读取。
3. 执行并验证迁移：

   ```bash
   go run ./backend/cmd/migrate up --to 005
   go run ./backend/cmd/migrate verify --to 005
   go run ./backend/cmd/migrate status
   ```

4. 只有三个命令都成功后，设置 `BUILDER_PERSISTENCE_ENABLED=true` 并启动/重启 API。
5. 检查 `/api/health`、受认证 Builder 读请求、API 启动日志和平台审计。

开发脚本 `scripts/dev-backend-local-mysql.sh` 与 `scripts/dev-backend-docker-mysql.sh` 已按 `false -> up 005 -> verify 005 -> status -> true -> server` 顺序执行。

## 5. 备份与恢复

### 5.1 Compose MySQL 逻辑备份

下面的命令从容器已有环境读取密码，不会把密码展开到宿主机 argv。备份文件必须存入受控目录并按组织策略加密。

```bash
mkdir -p backups
docker compose \
  --env-file deployments/private.env \
  -f deployments/docker-compose.private.yml \
  exec -T mysql sh -c \
  'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump --single-transaction --routines --triggers --user="$MYSQL_USER" "$MYSQL_DATABASE"' \
  > "backups/yk_web_generator-$(date +%Y%m%d-%H%M%S).sql"
```

验证文件非空，并在隔离数据库做恢复演练；不要把首次恢复直接指向当前生产库。

```bash
test -s backups/<backup>.sql
```

恢复前停止写流量、再次备份目标库，并由数据库负责人确认目标库名称。恢复操作本身不由本手册自动执行。

## 6. 破坏性回滚验证脚本

`scripts/verify-builder-migration.sh` 用于空的、可丢弃的 Compose MySQL 验证环境。Task 13 的合同测试只使用 fake `docker`/`go`，不会执行真实脚本。

```bash
CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  ./scripts/verify-builder-migration.sh
```

脚本依次执行：

1. 打印目标 host/database/container，用容器内 `SELECT DATABASE()` 确认运行中 schema 与 env 一致，再执行 `up 005 -> verify 005 -> status`，确保检查从最新迁移链开始。
2. 要求 Compose `api` 已停止；仅此连接门使用容器 root 和 `information_schema.processlist` 检查目标库没有任何用户的其他连接，root 密码只按环境变量名转发且不进入 argv/日志。随后再检查包含 `yk_builder_creation_receipts` 的 9 张 Builder 表行数和全部 16 张 001 表基线行数。
3. 只要发现 ID 不以精确小写保留前缀 `phase2_verify_` 开始的 Builder/媒体业务行，立即中止；前缀使用 binary 比较，不受表的大小写不敏感 collation 影响。
4. 定向清理旧的 `phase2_verify_` 数据，插入覆盖 001 project、9 张 Builder 表及外键的合成记录，其中包括 `yk_builder_creation_receipts`，再验证并定向清理全部合成记录。
5. 确认 9 张 Builder 表为空后，紧邻 down 再次检查其他连接、non-synthetic 行和 23 个认证列中的非空 metadata；全部仍为零才以 CLI 执行 `down --to 001`。Migration runner 必须按逆版本顺序执行 005、004、003、002 down，随后验证认证对象与 9 张 Builder 表消失且 001 行数完全不变。
6. 执行 `up 005 -> verify 005 -> status` 恢复并校验最终 latest 状态。

脚本要求 Compose `api` service 已停止，并从不对不具备精确小写 `phase2_verify_` 前缀的 Builder/媒体 ID 执行 `DELETE`。001 project 只允许删除固定 ID `phase2_verify_project`；发现其他同前缀 project 会在任何清理前 fail closed。该前缀是运维验证保留命名空间，业务代码和导入数据不得使用。脚本不能阻止 Compose 之外的 writer，因此数据库必须隔离且整个验证窗口不得有其他连接写入；最终空表检查到 DDL down 之间仍按这一运维前提执行。

### 6.1 partial-down 恢复

005、004、003 与 002 DownSQL 按逆版本顺序执行；其中 005、004 和 002 都可能在多条 DDL 之间被中断。MySQL DDL 会隐式提交；如果任一版本的中间语句失败，可能出现部分认证对象、Builder 表或 004 新增列已删除但对应 ledger 仍为 applied 的状态。此时直接运行 `up` 会因 ledger applied 跳过缺失对象；恢复必须先按 005、004、003、002 的逆版本顺序完成 down 并确认四条 ledger 删除，再执行 `up --to 005 -> verify --to 005 -> status`，不得手工删除 ledger 或直接编辑 schema。

EXIT trap 和显式 `--recover-latest` 使用相同的 fail-closed 恢复路径：再次确认 API 已停止、目标 database/port 匹配且没有其他目标库连接；逐张检查仍存在的 Builder/认证表没有 non-synthetic 行或认证 metadata；随后运行只读 `go run ./backend/cmd/migrate recovery-plan`。该 V1 TSV 计划对 005/004 的 43 个对象做完整 MySQL 8.4 指纹验证；Phase A 必须先验证全部对象、ledger 与边界，Phase B 才允许以 `CONFIRM_DESTRUCTIVE_MIGRATION=005` 删除 owned 对象。部分完成的 005/004 会以 `owned`/`missing` 状态收敛，任一同名 foreign 对象使整个计划失败且不执行任何 DDL 或 ledger DELETE。最后才执行 `up --to 005 -> verify --to 005 -> status`。`--recover-002` 为兼容旧自动化保留，但现在是 `--recover-latest` 的完全等价别名，不会停留在 002。显式恢复必须再次提供破坏性确认：

```bash
CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  BUILDER_MIGRATION_ENV_FILE=deployments/private.env \
  ./scripts/verify-builder-migration.sh --recover-latest
```

恢复只适用于已经通过脚本空库、连接和 foreign-row gates 的可丢弃隔离数据库。任一 gate、幂等 down、ledger 确认或最终 verify 失败时保持 `BUILDER_PERSISTENCE_ENABLED=false` 并升级处理；不要把该命令用于业务库。即使 EXIT trap 自动恢复成功，原始验证仍保留原失败状态，必须调查首次失败原因。

## 7. 精确校验查询

优先使用 migration CLI，因为它同时检查 catalog checksum 和完整 schema。需要定位 verifier 指出的对象时，可在目标库的只读 MySQL session 中运行以下查询。

### 7.1 Ledger 与表集合

```sql
SELECT version, name, checksum, down_checksum, applied_at, execution_ms
FROM yk_schema_migrations
ORDER BY version;

SELECT table_name
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_name IN (
    'yk_builder_documents', 'yk_builder_pages',
    'yk_builder_command_receipts', 'yk_builder_versions',
    'yk_builder_templates', 'yk_builder_template_versions',
    'yk_media_assets', 'yk_builder_asset_references'
  )
ORDER BY table_name;
```

002 正常应用后，第二条查询必须返回 8 行。不要手工更新 ledger checksum 来“修复”漂移。

### 7.2 列、生成列与默认值

```sql
SELECT table_name, ordinal_position, column_name, column_type,
       is_nullable, column_default, extra, generation_expression
FROM information_schema.columns
WHERE table_schema = DATABASE()
  AND (table_name LIKE 'yk_builder\_%' OR table_name = 'yk_media_assets')
ORDER BY table_name, ordinal_position;
```

### 7.3 索引、外键和检查约束

```sql
SELECT table_name, index_name, non_unique,
       GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_in_order
FROM information_schema.statistics
WHERE table_schema = DATABASE()
  AND (table_name LIKE 'yk_builder\_%' OR table_name = 'yk_media_assets')
GROUP BY table_name, index_name, non_unique
ORDER BY table_name, index_name;

SELECT table_name, constraint_name, referenced_table_name,
       update_rule, delete_rule
FROM information_schema.referential_constraints
WHERE constraint_schema = DATABASE()
  AND table_name LIKE 'yk_builder\_%'
ORDER BY table_name, constraint_name;

SELECT tc.table_name, tc.constraint_name, cc.check_clause
FROM information_schema.table_constraints AS tc
JOIN information_schema.check_constraints AS cc
  ON cc.constraint_schema = tc.constraint_schema
 AND cc.constraint_name = tc.constraint_name
WHERE tc.constraint_schema = DATABASE()
  AND tc.constraint_type = 'CHECK'
  AND (tc.table_name LIKE 'yk_builder\_%' OR tc.table_name = 'yk_media_assets')
ORDER BY tc.table_name, tc.constraint_name;
```

### 7.4 业务行数与处理租约

```sql
SELECT 'documents' AS object_type, COUNT(*) AS row_count FROM yk_builder_documents
UNION ALL SELECT 'pages', COUNT(*) FROM yk_builder_pages
UNION ALL SELECT 'receipts', COUNT(*) FROM yk_builder_command_receipts
UNION ALL SELECT 'versions', COUNT(*) FROM yk_builder_versions
UNION ALL SELECT 'templates', COUNT(*) FROM yk_builder_templates
UNION ALL SELECT 'template_versions', COUNT(*) FROM yk_builder_template_versions
UNION ALL SELECT 'assets', COUNT(*) FROM yk_media_assets
UNION ALL SELECT 'asset_references', COUNT(*) FROM yk_builder_asset_references;

SELECT status, COUNT(*) AS row_count,
       MIN(processing_expires_at) AS oldest_processing_expiry,
       MAX(processing_expires_at) AS newest_processing_expiry
FROM yk_builder_command_receipts
GROUP BY status
ORDER BY status;
```

## 8. Checksum 漂移与 schema mismatch

`migration_checksum_mismatch` 表示 ledger 保存的 up/down checksum 与当前版本控制内容不同。处理方式：

1. 停止发布并保持 Builder persistence 关闭。
2. 核对部署 commit、迁移文件和 ledger；确认是否部署了错误版本或有人修改了已发布迁移。
3. 恢复与 ledger 对应的原始迁移文件，或由数据库负责人制定新的前向迁移。不要改写旧迁移，也不要直接更新 ledger checksum。
4. 重新执行 `status` 和 `verify --to 005`。

`migration_schema_mismatch` 表示 live schema 与版本契约不一致。保存完整错误中的 table/object/mismatch，再用上一节的 `information_schema` 查询定位。额外客户对象允许存在，但必需对象的类型、顺序、约束或表达式不能漂移。

## 9. 未记账的 partial-DDL 修复

MySQL DDL 会隐式提交，因此某个 002 语句成功、后续语句失败时可能留下“对象存在但版本未记账”的状态。修复必须由运维人员逐对象判断，本项目不会自动清理：对象所有权和已有客户数据都需要人工审查。

1. 运行 `go run ./backend/cmd/migrate status`，确认失败版本没有出现在 `yk_schema_migrations` 的已应用记录中。
2. 保存 verifier 的完整错误，包括 table、object 和 mismatch 详情；修改任何对象前先完成数据库备份。
3. 使用 `information_schema` 将错误命名的对象与版本控制中的 migration SQL 对比。未记账版本执行 `Down` 会被 runner 跳过，因此不要对它调用 `Down`。
4. 将对象人工修复到精确契约，或者只删除该次失败尝试创建且未记账的残留表，并按外键反向顺序删除。绝不删除 001 表或 `yk_schema_migrations`。
5. 重新运行 `up`，然后运行 `status`；要求 ledger checksum 匹配且 001、002 都为 applied。把修复命令和验证结果记录到运维日志。

禁止添加自动 partial-DDL cleanup。无法证明对象属于失败尝试时，停止操作并升级给数据库负责人。

## 10. 幂等回执与租约运维

- 同一 `(document_id,idempotency_key)` 和相同 fingerprint 会重放终态响应；同 key 不同 fingerprint 返回 `idempotency_key_reused`。
- 模板克隆使用独立的 `yk_builder_creation_receipts`，唯一边界为 `(actor_id,'template_clone',idempotency_key)`；template ID 与严格请求体进入 SHA-256 fingerprint，因此同一主体跨模板复用 key 也会被拒绝。
- 克隆 route 必须携带恰好一个符合语法的 `Idempotency-Key`。成功终态直接保存可审计的 project/document ID 与响应 JSON；`not_found`、`validation_failed`、`limit_exceeded`、`template_package_unsupported`、`revision_out_of_range` 等确定性失败保存规范错误 JSON 与原始 request ID。成功和稳定失败的重放都严格解码并重新规范编码，保持首次与重放的 HTTP status/body 一致；成功保持同一 ETag，失败始终不返回 ETag。
- project、document 与成功回执在同一个事务提交；基础设施或事务失败不得伪造终态。只有具备稳定错误码和可重放响应的业务失败才允许写入 `failed`。
- 创建响应使用独立的 12 MiB `MaxCreationResponseJSONBytes` 上限，以容纳最多 10 MiB 的规范 snapshot 以及 project、revision map 和响应 envelope 开销。应用必须在创建 project/document 前拒绝超限响应；仓储在完成和读取回放时再次防御，禁止通过调大 snapshot 上限或数据库脏数据绕过。
- `processing` receipt 持有不可预测的 `processing_token` 和 UTC `processing_expires_at`。创建型回执的 reservation、takeover、completion 和所有回执清理统一以 MySQL `UTC_TIMESTAMP(6)` 为时间权威；应用只传 lease/retention 时长，不能用应用主机时钟判断租约是否过期。租约未过期时返回 `request_in_progress`；过期后新执行者可原子接管。
- 旧执行者在 token 丢失后不得完成回执，应用返回 `processing_token_lost`。不要手工复制、清空或延长 token 来绕过该保护。
- 清理任务必须在一个事务中执行，按 `(expires_at,id)` 稳定顺序优先删除 `yk_builder_creation_receipts`，再用剩余 batch 额度删除 `yk_builder_command_receipts`。终态只在 `expires_at <= UTC_TIMESTAMP(6)` 时可删；`processing` 必须同时满足 lease 与 retention 均已过期，活跃 processing 不得删除。任一步失败都必须回滚整个批次；不要以应用时间构造 `before` 参数或拆成两个独立事务重试。
- `completed` 必须有 succeeded 响应且无错误码；`failed` 必须有 rejected/failed 响应和稳定非空错误码。发现不符合约束的历史记录应先备份并定位写入来源，不要直接伪造终态。

排查处理中请求时，只查询 ID、status、过期时间和修订号；`request_json`、`response_json`、token 和 idempotency key 可能含业务上下文，不应复制到普通日志或工单。

## 11. 冲突排查

| 错误码 | 含义 | 处理 |
| --- | --- | --- |
| `document_revision_conflict` | 文档 revision 已变化 | 重新 GET 文档，基于新 revision 重新生成命令 |
| `page_revision_conflict` | 目标页面 revision 已变化 | 重新读取文档/页面修订号，仅重放仍适用的页面修改 |
| `request_in_progress` | 相同幂等请求租约仍有效 | 等待租约/原请求完成，不要更换 payload 重用同 key |
| `idempotency_key_reused` | 同 key 的 fingerprint 不同 | 生成新幂等键；检查客户端重试逻辑 |
| `processing_token_lost` | 执行者租约已被接管 | 停止旧执行者提交，读取终态或安全重试 |
| `project_builder_exists` | 项目已有当前 Builder 文档 | 读取已有文档，不要重复创建 |
| `repository_conflict` | SQL 乐观锁或唯一约束竞争 | 重新读取权威状态并有限重试 |
| `template_immutable` | 请求试图改写不可变模板身份/版本 | 创建新模板版本，不更新历史快照 |

Builder conflict 会以 `builder.conflict`、`outcome=rejected` 写入平台审计；metadata 只含稳定错误码和非敏感 ID。

## 12. Builder HTTP API

所有路由只使用统一认证 middleware 写入 typed request context 的 Cookie session Actor，并按 `builder.read` / `builder.edit` 鉴权；`Authorization: Bearer` 在 Builder 路由会被 middleware 拒绝：

```text
POST /api/builder/documents
GET  /api/builder/documents/{id}
POST /api/builder/documents/{id}/commands
GET  /api/builder/documents/{id}/versions
POST /api/builder/documents/{id}/versions
GET  /api/builder/documents/{id}/versions/{versionId}
POST /api/builder/documents/{id}/versions/{versionId}/restore
POST /api/builder/documents/{id}/templates
GET  /api/builder/templates
POST /api/builder/templates/{id}/clone
```

`platform-admin` 与 `template-manager` 拥有 read/edit/template-manage；`generator-operator` 拥有 read/edit；`deployment-operator` 只有 read。`builder.templates.manage` 已作为稳定治理权限保留，当前 10 个 Phase 2 路由尚无官方模板发布/变更端点。

## 13. 发布与回滚检查清单

发布前：

- [ ] 确认目标 host、port、database、Compose service/container。
- [ ] `BUILDER_PERSISTENCE_ENABLED=false`。
- [ ] 备份完成且恢复演练有效。
- [ ] `status` 无未知版本或 checksum 漂移。
- [ ] `up --to 005`、`verify --to 005`、`status` 全部成功。
- [ ] 启用后健康检查、认证、权限和至少一个只读 Builder 请求成功。

需要回滚应用但保留数据时，只回滚应用版本并保持 002/003/004/005 schema，不要执行 migration down。只有可丢弃且通过零业务行与认证 metadata preflight 的验证库才允许运行破坏性脚本。

故障恢复后：

- [ ] 005 最终为 applied 且 verify 成功。
- [ ] 16 张 001 表行数与操作前一致。
- [ ] 9 张 Builder 表存在，业务行数符合预期。
- [ ] API 启动不含 DSN/密码，Builder route 不再返回 disabled 503。
- [ ] 将命令、时间、目标、备份位置和验证结果写入受控运维日志。

## 14. Phase 2 最终验收检查点（2026-07-15）

本检查点记录 `codex/personal-site-builder-phase-2` 的最终验收事实，不包含密码、token、DSN 或临时环境文件内容。开始真实数据库验证前，只读运行 `docker ps` 检查已有容器；对现有 `deployments-mysql-1` 仅查询 `information_schema`，确认 `yk_schema_migrations` 不存在后，没有运行可能创建 ledger 的 `migrate status`，也没有对已有 Docker 数据库执行 DDL 或 DML。所有真实迁移 roundtrip 和集成测试均使用唯一 Compose project、随机 loopback 端口、独立 `yk_test_builder_*` database 及 `/var/lib/mysql` tmpfs；容器有 0 个 volume mount，验收结束后执行 `down -v --remove-orphans`。

### 14.1 快速测试与构建基线

| 检查 | 结果 | 计数与基线警告 |
| --- | --- | --- |
| `cd backend && go test -count=1 ./...` | 通过 | 9 个 package |
| `cd backend && go test -race -count=1 ./internal/builder ./internal/builderapp ./internal/builderapi ./internal/storage` | 通过 | 4 个 package |
| `cd backend && go vet ./...` | 通过 | 无输出 |
| `cd frontend && npm test -- --run` | 通过 | 8 个 test file、152 个 test；npm 记录 2 条既有镜像配置 warning |
| `cd frontend && npm run build` | 通过 | 16,364 modules；2 条 npm 镜像配置 warning、2,193 条第三方依赖 `"use client"` directive 提示、1 条大于 500 kB 的 chunk warning |
| `cd templates/personal-homepage-vue/source && npm run build` | 通过 | 57 modules；最大 JS 98.45 kB（gzip 40.07 kB），无 chunk warning；2 条既有 npm 镜像配置 warning |
| `git diff --check` | 通过 | 无 whitespace error |

这些 warning 是本次验收记录的既有构建基线，不等同于错误，也没有通过关闭检查或提高日志过滤级别规避。

### 14.2 隔离 MySQL 迁移与真实仓储测试

规范证据复跑使用 MySQL 8.4、唯一 tmpfs Compose project 和独立测试库，总用时 11 秒，其中破坏性迁移脚本 roundtrip 用时 2 秒。`scripts/verify-builder-migration.sh` 完整执行 `up 002 -> verify/status -> synthetic insert/cleanup -> down 001 -> up 002 -> verify/status` 并成功结束：

- 001 的 16 张表在 down 前后逐表均为 0 行且完全一致；8 张 Builder 表在 roundtrip 前后存在，最终均为 0 行。
- ledger 最终为 2 行。001 `private_asset_model` 的 up checksum 为 `a97433fc6eff75b0761f4d5e21e0be84d22b1df1f8bd3506112970410e9fb1f6`、down checksum 为 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`；002 `builder_persistence` 的 up checksum 为 `d362174afe34bf4fae21a131180f71aa2648f86d6e0d6d5338a6f8dacdf1e8e8`、down checksum 为 `7611dcdaab9513a62b4b9ae984eb9f899f8fef693978168ded10dce8ee9f385d`。
- `page_scope` 为 VIRTUAL GENERATED，`node_scope` 与 `property_scope` 为 STORED GENERATED。资产外键为 RESTRICT，文档外键和 `(document_id,page_id)` 复合页面外键均为 CASCADE。
- 跨文档 page reference 被复合外键拒绝；`page_id IS NULL` 的文档级引用成功。
- `go test -count=1 ./internal/storage -run MySQLBuilder -v` 在真实 MySQL 上 35 个 test 通过、0 SKIP。
- `go test -race -count=1 ./internal/storage -run 'Concurrent|Idempotency' -v` 在真实 MySQL 上 6 个 test 通过、0 SKIP。

### 14.3 HTTP API、幂等重放与浏览器 smoke

API smoke 在另一套唯一 tmpfs MySQL 上先应用并只读验证 002，再以临时 bootstrap admin 登录；token 和密码只存在于权限为 `0600` 的临时环境/进程内，未写入本检查点或普通日志。脱敏摘要时间为 `2026-07-15T11:31:11Z`，覆盖全部 10 个 Builder method/path，共 11 次 Builder 请求（命令路由因精确重放调用两次），并额外确认无认证读取返回 401、admin 具备 `builder.read`、`builder.edit` 和 `builder.templates.manage`：

| 对象 | 脱敏验收 ID / 结果 |
| --- | --- |
| 初始 project | `phase2_verify_project_c` |
| document / page | `bdoc_bdd76e91bbe01b6fcc3876927109e108c100c6d20eabb504` / `home-page` |
| version | `bver_685709eba27759125f53179783370cdcaaa809a712e3013f`；list count 为 1 |
| personal template | `btpl_5654f7fe8cfecc77c0e0a746ed7d74f36247bf9f340d412a`；status 为 `draft`、version 为 1、list count 为 1 |
| clone project / document | `project_7092f3a454659a883e4ff24daae9ebdb622a8d4913220103` / `bdoc_6d51903d12ce7cd8077a752d0e2ef90d443055e9bbd91c7b` |

创建返回 revision 0 与 `builder-...-r0` ETag；页面 `UpdateProps` 使用同一 idempotency key 和完全相同 payload 调用两次，两次响应 JSON 字节完全一致，ETag 均为 `builder-...-r1`，再次读取确认 revision 只增加一次到 1。创建版本后恢复到该版本把 revision 推进到 2 并返回 `builder-...-r2`；从个人模板克隆的新文档从 revision 0 开始且返回匹配的新文档 ETag。

同一驻留环境随后通过 in-app browser 检查桌面视口和 390 px 移动视口；两种视口均完成页面加载与响应式 smoke。浏览器 console 仅记录 2 条既有 `n-config-provider` warning，没有新增 Builder API error。浏览器验收完成后停止后端与前端进程，删除隔离 Compose project、tmpfs 数据与临时环境目录。
