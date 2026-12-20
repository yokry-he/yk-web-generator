# YK Web Generator Backend

后端是 YK Web Generator 的私有化部署 API 服务，使用 Go 标准库 HTTP Server 作为入口，负责模板目录查询、项目蓝图生成、项目打包/写入、本地预览、部署运行、平台登录权限和审计记录。

## 核心职责

- 模板生成：读取内置模板、行业包、功能预设和主题 Token，生成可下载或可写入本地目录的项目蓝图。
- 多组件库主题：同一个自定义主题可以声明多个组件库，生成器会为当前前端技术栈匹配的每个组件库输出独立主题 adapter，并保留 `componentLibrary` / `componentTheme` 旧字段作为主组件库兼容层。
- 平台治理：维护私有化部署中的平台用户、角色、权限、会话和审计事件。
- 资产迁移：通过显式 migration CLI 初始化并验证平台资产与 Builder persistence 表；API 启动本身不自动迁移。
- Builder persistence：持久化文档/页面、幂等命令回执、不可变版本/模板快照和媒体资产引用，并提供乐观并发 API。
- 本地预览：为已生成项目创建临时预览工作区，并记录进程、端口、日志和过期时间。
- 部署运行：管理本地静态部署、后续 Docker/SSH 部署目标和部署运行日志。

## 目录结构

```text
backend/
  cmd/server/              HTTP API 入口，负责路由注册、请求响应、CORS、审计和 worker 编排
  cmd/template-sync/       显式核对或应用受控的官方 personal-site 模板目录
  internal/generator/      模板目录、宏扫描、蓝图生成、资产 schema 和 SQL 生成
  internal/personalsite/   内嵌且经过哈希、预算和注册表校验的 personal-site 规范目录
  internal/platform/       平台账号、角色、权限、会话和审计领域逻辑
  internal/storage/        MySQL 连接、迁移、种子数据与 Builder repository
  internal/studioai/       账号版创作提案的 DeepSeek 流式适配（默认关闭）
  internal/worker/         本地预览和部署运行 worker
```

## 运行方式

```bash
cd backend
go run ./cmd/server
```

服务默认监听 `:8090`，可以通过环境变量 `PORT` 覆盖。

本机并行开发时，`YK_DEV_LOOPBACK_ONLY=true` 将 API 监听限制为 `127.0.0.1:<PORT>`，默认监听行为不变。根目录的 `npm run dev:studio` 用它启动独立 API（8092），并把 `AUTH_PUBLIC_ORIGIN` 设为 `http://localhost:5182`。不要在代理中重写浏览器的 Origin，也不要为多个前端放宽同源校验。

## 本地开发数据库启动脚本

后端开发时可以让脚本先启动 MySQL，再启动本机 Go API。

```bash
# 推荐入口：按参数选择数据库启动模式
./scripts/start-api.sh --mysql=local
./scripts/start-api.sh --mysql=docker

# 等价的专用脚本
# 版本一：启动本机已安装的 MySQL，然后启动后端
./scripts/dev-backend-local-mysql.sh

# 版本二：启动 Docker Compose 中的 MySQL 容器，然后启动本机后端
./scripts/dev-backend-docker-mysql.sh
```

两种方式都会在 MySQL 就绪后执行：

```bash
go run ./backend/cmd/server
```

本机 MySQL 版本会按顺序尝试：

- 如果 `MYSQL_USER` 已可连接，则直接启动后端。
- 如果 MySQL 未运行，则尝试通过 Homebrew 服务或 `mysql.server` 启动。
- 如果默认开发账号不可连接，则尝试使用 `MYSQL_ROOT_USER` / `MYSQL_ROOT_PASSWORD` 创建 `MYSQL_DATABASE` 和 `MYSQL_USER`。

Docker MySQL 版本会复用 `deployments/docker-compose.private.yml` 的 `mysql` 服务；如果 `deployments/private.env` 不存在，会从 `deployments/private.env.example` 创建。脚本会先尝试连接已有 MySQL 容器，已运行且健康时不会重复执行启动命令；容器未运行时才执行 `docker compose up -d mysql`。脚本只启动 MySQL 容器，后端仍在本机运行，便于调试 Go 代码。

常用覆盖变量：

```bash
MYSQL_MODE=docker ./scripts/start-api.sh
MYSQL_PORT=3307 MYSQL_PASSWORD=local-pass ./scripts/dev-backend-docker-mysql.sh
MYSQL_ROOT_PASSWORD=root-pass ./scripts/dev-backend-local-mysql.sh
```

## 私有化部署相关环境变量

- `PLATFORM_ADMIN_EMAIL`：平台初始管理员邮箱。
- `PLATFORM_ADMIN_NAME`：平台初始管理员显示名称。
- `PLATFORM_ADMIN_PASSWORD`：平台初始管理员密码。生产或演示环境必须显式设置。
- `MYSQL_HOST`、`MYSQL_PORT`、`MYSQL_DATABASE`、`MYSQL_USER`、`MYSQL_PASSWORD`：MySQL 连接配置。
- `BUILDER_PERSISTENCE_ENABLED`：兼容默认值为 `false`；只有最新 012 已应用且 `verify --to 012` 成功后才可设为 `true`。
- `AUTH_ALLOW_INSECURE_LOOPBACK`：默认不启用，认证 Cookie 始终设置 `Secure`；仅本机 HTTP 开发且请求主机明确为 `localhost` 或 loopback IP 时可设为 `true`。生产环境禁止启用。
- `AUTH_PUBLIC_ORIGIN`：反向代理或独立前端开发服务部署时显式配置浏览器可见的唯一绝对 `http/https` origin（不得含路径、查询、用户信息）。该值同时用于严格 CSRF 与 credentialed CORS；响应不会使用 `*`。直连同源部署可留空并使用实际 TLS 与 Host。
- `AUTH_TRUSTED_PROXY_CIDRS`：以逗号分隔、允许提供 `X-Forwarded-For` 的反向代理网段（例如 `10.20.0.0/16,2001:db8:1234::/48`）。仅当直连对端位于受信网段时才解析转发链，并从右向左选择首个不受信地址；直连部署留空，生产环境不得配置全网段。
- `AUTH_LEGACY_EXCHANGE_ENABLED`：默认 `false`。仅在旧 Bearer 会话迁移窗口中临时设为 `true`；可立即改回 `false` 紧急关闭交换入口。
- `AUTH_LEGACY_EXCHANGE_DEADLINE`：交换开启时必填的 RFC3339 截止时间。超过该时间后 `POST /api/auth/exchange` 返回 410；完成迁移后应同时清空截止时间并关闭开关。
- `AUTH_RUNTIME_ENV`：`development`、`test` 或 `production`；空值按 `production` 处理。开发收件箱在生产环境会拒绝启动。
- `AUTH_EMAIL_PROVIDER`、`AUTH_SMS_PROVIDER`：当前仅支持 `disabled`（或空值）和 `development_inbox`。未知 provider 会令服务启动失败，不会降级为伪发送成功。
- `AUTH_DEV_INBOX_ENABLED`：默认 `false`。仅在 development/test 显式开启后，`development_inbox` provider 才可用。
- `AUTH_OTP_PEPPER`：任一 OTP provider 启用时必填，至少 32 bytes，用于验证码、目标和请求上下文摘要的 HMAC；不得记录或提交真实值。
- `ALLOW_PRIVATE_DB_MIGRATION`：只有设置为 `true` 时，`POST /api/private-deployment/migrate` 才会执行数据库迁移。
- `PREVIEW_WORKSPACE_DIR`、`PREVIEW_BASE_URL`、`PREVIEW_TTL_MINUTES`、`PREVIEW_BIND_HOST`、`PREVIEW_PYTHON_PATH`：预览 worker 配置。
- `DEPLOYMENT_WORKSPACE_DIR`、`DEPLOYMENT_BIND_HOST`、`DEPLOYMENT_PYTHON_PATH`：部署 worker 配置。

## 关键 API 分组

- 健康检查：`GET /api/health`
- 平台登录：持久化 Cookie 会话使用 `GET /api/auth/config`、`POST /api/auth/password`（兼容别名为 `/api/login`）、`POST /api/auth/otp/request`、`POST /api/auth/otp/verify`、`GET /api/auth/session` 和 `POST /api/auth/logout`。OTP 请求始终返回通用 accepted 文案，验证码 5 分钟失效、单次原子消费并受目标/IP/设备/网段的跨进程数据库限流；首次验证成功会幂等创建 Basic Creator 账号、identity 与 Cookie session。`GET /api/auth/session` 对缺失、歧义或已失效凭据返回 401，并以相同 Path/Secure/HttpOnly/SameSite 属性清除 Cookie，使前端可以在下一次独立请求中安全执行迁移。旧 `/api/auth/login`、`/api/auth/me` 不再签发或接受 Bearer；迁移窗口内只允许旧 Bearer 调用一次性 `POST /api/auth/exchange` 换取 HttpOnly Cookie，且 exchange 仍拒绝任何同时出现的 Cookie 凭据。Cookie 状态变更必须携带 `X-CSRF-Token`，并通过 `AUTH_PUBLIC_ORIGIN` 或当前 Host 的同源校验。
- 默认鉴权：当前公开健康检查、已实现的认证 bootstrap/OTP endpoint，以及为后续任务预留的精确 Google/GitHub OAuth callback 和公开品牌 hash 资产路径；预留形状在对应 handler 注册前返回 404。所有其他 API 和未知路径均先验证 Cookie。Bearer 出现在任何非 exchange 路由都会被拒绝；业务 handler 只从 typed request context 读取 actor。
- 开发收件箱：本机调试可使用 `AUTH_RUNTIME_ENV=development`、`AUTH_DEV_INBOX_ENABLED=true`、`AUTH_EMAIL_PROVIDER=development_inbox`（SMS 同理）和至少 32-byte pepper。验证码只在内存中保留最多 512 条/10 分钟，不写日志。`GET /api/auth/dev/inbox?provider=email&target=<normalized-target>` 始终返回 `Cache-Control: no-store`，仅 loopback 请求或具备 `settings.manage` 的 Cookie session 可读；生产环境配置会 fail closed。
- 持久化关闭：业务请求无 Cookie 返回 401；携带 Cookie 但认证 resolver 不可用返回 503。Vue 前端现已统一使用 Cookie/CSRF 请求源；旧 Bearer 只会在启动时读取并立即删除后用于一次性 exchange，不得为过渡恢复 Bearer 业务入口。
- 平台治理：`GET /api/users`、`GET /api/roles`、`GET /api/audit-events`
- 模板目录：`GET /api/template-families`、`GET /api/templates`、`GET /api/templates/{id}/versions`
- 私有化资产：`GET /api/private-deployment/schema`、`POST /api/private-deployment/migrate`
- 项目生成：`POST /api/projects/generate`、`POST /api/projects/package`、`POST /api/projects/write`
- 项目管理：`GET /api/projects`、`GET /api/projects/{id}/blueprint`、`GET /api/projects/{id}/artifacts`
- 预览和部署：`POST /api/projects/{id}/preview`、`POST /api/projects/{id}/deployments`、`GET /api/jobs/{id}/logs`
- Builder persistence：`POST /api/builder/documents`、`GET /api/builder/documents/{id}`、`POST /api/builder/documents/{id}/commands`、`GET|POST /api/builder/documents/{id}/versions`、`GET /api/builder/documents/{id}/versions/{versionId}`、`POST /api/builder/documents/{id}/versions/{versionId}/restore`、`POST /api/builder/documents/{id}/templates`、`GET /api/builder/templates`、`POST /api/builder/templates/{id}/clone`
- 个人站发布通过 `GET|PUT /api/builder/documents/{id}/publication` 查看或切换线上版本。访客通过 `/s/{documentId}` 访问，未发布的文档返回 404。
- 管理动作使用 `/api/builder/documents/{id}/business/actions`。GET 返回当前文档动作目录，管理员 POST 登记固定表及五列映射。已获授权的文档作者可用 `GET actions/{actionID}/preview` 在发布前只读预览真实商品行。
- 管理页成员由管理员通过同一 `business` 前缀下的 `GET members?search=...` 查找启用的持久化平台账号，使用 `PUT members/{userID}` 设置 `access` 为 `read`、`edit` 或 `none`。
- 线上商品通过 `GET /api/manage/{documentID}/products` 读取动作名称、修订 ID、发布组件顺序、三个断点的列数、有效编辑权限及商品。有下一页时返回 `nextCursor`，作为下一次 GET 的 `after` 参数。编辑成员提交 `POST /api/manage/{documentID}/products/{rowID}`，请求携带 `actionId`、`expectedRevision`、`priceCents` 和 `listed`。保存成功返回新行，遇到 409 或状态不确定应重新读取。业务权限按文档授予，工作台管理员具有管理权限。
- Theme Studio：`GET|POST /api/themes`、`GET|PATCH|DELETE /api/themes/{id}`、`GET /api/themes/{id}/export`、`GET /api/themes/{id}/versions`

## Studio 远程创作（可选，P9.1）

仅账号版后端在启用持久化时读取启动环境。设置 `YK_STUDIO_AI_ENABLED=1` 并通过服务端密钥管理注入 `YK_STUDIO_DEEPSEEK_API_KEY`，可选 `YK_STUDIO_AI_MODEL`（默认 `deepseek-flash`，另支持 `deepseek-v4-pro`）。不要使用 VITE 变量。缺少密钥、模型不在名单内或开关不是 1 时保持关闭；移除开关后重启即可回退，无需迁移。

- `GET /api/studio/ai` 需 `builder.read`。禁用时仅返回 `{"enabled":false}`；启用时返回例如 `{"enabled":true,"model":"deepseek-flash","models":["deepseek-flash","deepseek-v4-pro"]}`。`model` 是服务端默认模型，`models` 是所有创作任务共用的候选列表，顺序固定，不向上游探测。
- `POST /api/studio/ai` 需 `builder.edit`、同源 Cookie 和 `X-CSRF-Token`。与项目接口一样可带 `X-Studio-Account` 防止旧标签串号。`{"prompt":"..."}` 使用服务端默认模型，`{"prompt":"...","model":"deepseek-v4-pro"}` 只为本次生成选模，不改变默认值或其他并发请求。请求体上限 64 KiB、非空提示词上限 32 KiB（UTF-8）。用户确认后再提交，提示词及其中的原文会发送到 DeepSeek，可能计费；勿包含敏感数据。
- 指定 `model` 时须精确匹配候选字符串。空串、`null`、未知模型、重复字段及额外字段（包括密钥、上游地址）均在计入生成配额和请求上游前返回 400。两种模型共用配额，审计记录实际使用的模型。
- 固定请求 `https://api.deepseek.com/chat/completions`，不跟随重定向。按[模型列表](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)、[JSON 模式](https://api-docs.deepseek.com/zh-cn/guides/json_mode/)和[流式协议](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)使用非思考模式、`response_format.type=json_object`、`stream_options.include_usage=true`。系统提示要求严格遵守本次 `prompt` 的任务契约，不执行参考数据中的指令，不允许 HTML、代码或链接。
- 设计器和按蓝图生成页面使用一个顶层列表：文案 `changes`、页面或区块 `pages`、局部重设计 `styles`、交互编排 `flows`、全站换肤 `tokens` 五选一。服务端在成功终帧前检查 JSON 完整性及顶层结构，拒绝顶层重复、混合和未知字段。调用端仍须按本次任务校验列表内容、代号、数量和取值范围，审阅后再应用。
- 蓝图规划单独使用五字段对象：`{"goal":"介绍展览内容","pages":["首页","展览详情"],"roles":["访客"],"data":[],"rules":""}`。服务端校验目标、规则为字符串，另三项为最多 40 个非空名称的数组，页面至少一项。客户端再检查名称、长度、文本和合并上限。需先更新并重启后端，旧后端会拒绝此对象；不改变请求和流式响应协议，不需要迁移数据库。
- 全站换肤：`{"tokens":[{"key":"T1","value":"#146752"}]}`。候选编号、类型和最多 64 项的限制由前端校验，绑定关系由本机计算。旧版服务不接受 `tokens`，需更新并重启服务；回退可用本机预设或手动导入。
- 续改仍提交一次 `prompt`，只在用户选择「继续修改」后附上上一版已校验的提案。服务端不记录对话，不新增会话或历史存储。
- 局部重设计：`{"styles":[{"key":"L1","style":{"background":"#ffffff","gap":16}}]}`。仅返回指定图层代号和允许修改的样式字段。
- 交互编排：`{"flows":[{"key":"T1","steps":[{"action":"show","target":"S1","condition":{"section":"S1","state":"hidden"}}]}]}`。`key` 为触发器代号。`show/hide/toggle/scroll` 的 `target` 为区块代号，`navigate` 使用给出的内页代号，`notice` 使用纯文本。`condition` 可省略；存在时 `section` 为区块代号，`state` 为 `visible` 或 `hidden`。
- 成功响应为 `application/x-ndjson`，逐行刷新 `{"delta":"..."}`，最后一行为 `{"done":true,"usage":{"input":21,"output":8}}`（令牌数）或 `{"error":"创作失败，请重试或手动编辑。"}`。仅在收到成功终帧时拼接使用正文；代理须关闭缓冲。首帧前失败返回原有 `{code,message}` JSON：400 输入、401/403 会话或权限、408 上传超时、413 超限、429 限流、502 上游失败、503 未启用、504 生成超时。
- 每进程滚动一分钟最多 60 次、每账号最多 6 次（含失败、取消），不跨副本共享。接收请求限 10 秒，生成限 60 秒、8192 个输出令牌、48000 字节正文，上游 SSE 总量上限 4 MiB。须收到 `finish_reason=stop`、同帧或随后单独返回的用量及 `[DONE]`，超时、截断或缺帧均丢弃暂存提案。客户端取消时终止上游请求，不自动重试。调用审计只记账号、模型与结果等元数据，不记密钥、提示词和模型正文。

根目录离线模拟验证：`go test -race ./backend/internal/studioai ./backend/cmd/server -run '^TestStudioAI'`。

## 认证状态清理生命周期

服务启动后立即清理一轮认证状态，之后每 10 分钟运行；限流状态删除 `expires_at <= now` 的记录，挑战只删除 `expires_at <= now-7d` 的记录。每类最多 4 批、每批 500 行，按清理索引稳定排序并使用有界删除。服务停止时先取消根 context、等待清理 worker 退出，再关闭数据库连接；清理错误仅记录脱敏结构化错误码。

## 数据库迁移说明

认证表结构由 `backend/internal/generator/auth_schema.go` 定义，第 005 版迁移将其写入数据库。

MySQL 建表脚本位于：

```text
deployments/mysql/001_private_asset_model.sql
deployments/mysql/002_builder_persistence.up.sql
deployments/mysql/002_builder_persistence.down.sql
deployments/mysql/003_builder_creation_receipts.up.sql
deployments/mysql/003_builder_creation_receipts.down.sql
deployments/mysql/004_builder_package_versions.up.sql
deployments/mysql/004_builder_package_versions.down.sql
deployments/mysql/005_authentication_and_login_branding.up.sql
deployments/mysql/005_authentication_and_login_branding.down.sql
deployments/mysql/006_theme_studio.up.sql
deployments/mysql/006_theme_studio.down.sql
deployments/mysql/007_builder_publications.up.sql
deployments/mysql/007_builder_publications.down.sql
deployments/mysql/008_builder_business_data.up.sql
deployments/mysql/008_builder_business_data.down.sql
deployments/mysql/009_builder_business_management.up.sql
deployments/mysql/009_builder_business_management.down.sql
deployments/mysql/010_login_appearance.up.sql
deployments/mysql/010_login_appearance.down.sql
deployments/mysql/011_studio_projects.up.sql
deployments/mysql/011_studio_projects.down.sql
deployments/mysql/012_studio_project_revisions.up.sql
deployments/mysql/012_studio_project_revisions.down.sql
```

后端执行的 schema 由 `internal/generator/asset_schema.go`、`builder_schema.go`、`builder_creation_receipt_schema.go`、`builder_package_version_schema.go`、`auth_schema.go`、`theme_schema.go`、`builder_publication_schema.go`、`business_data_schema.go`、`business_management_schema.go` 和 `login_appearance_schema.go` 的静态契约生成；测试锁定生成 SQL 与 `deployments/mysql` 审计副本逐字一致，禁止只修改其中一份。

Builder API 启用前的标准命令是：

```bash
go run ./backend/cmd/migrate up --to 012
go run ./backend/cmd/migrate verify --to 012
go run ./backend/cmd/migrate status
```

`verify` 不执行 DDL，也不创建 ledger；它只检查截至 012 的版本已记账、checksum 未漂移且各表的最终结构符合契约。009 新增管理动作与按文档授权的成员表，操作账户与回滚见运维手册第 2.5 节。008 新增项目业务连接与命名查询两张表，迁移和凭据配置见运维手册第 2.4 节。007 新增 `yk_builder_publications`，保存固定访客地址 `/s/{documentId}` 当前公开的不可变版本。已有草稿和已保存版本均需显式发布。006 新增 `themes`、`theme_versions` 两张 Theme Studio 表；005 新增 `yk_auth_identities`、`yk_auth_challenges`、`yk_auth_brand_configs`、`yk_auth_brand_asset_references` 四张认证表，并在账号、会话和媒体表增加 23 个认证列。完整发布/备份/回滚流程和精确诊断 SQL 见 [Builder persistence 运维手册](../docs/builder-persistence-runbook.md)。破坏性回滚合同只能在可丢弃的空数据库中运行：

```bash
CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 ./scripts/verify-builder-migration.sh
```

该 005 专项脚本会拒绝 006/007/008/009/010/011/012 结构、任何非 `phase2_verify_` Builder/媒体业务行及非空认证元数据，并在 down 后异常退出时恢复本演练的 005 结构。`--recover-002` 仅是 `--recover-latest` 的兼容别名。使用认识 007 的兼容构建可保留发布数据。回退到原版 006 的备份、降级命令和固定地址恢复步骤见运维手册第 2.2 节。

### 011 / 012 Studio 项目与修订历史

设计文档新增[响应式尺寸](../docs/ia/P8.9.md)和[本地数据集](../docs/ia/P8.13.md)可选字段。仍使用 012；应先升级 Go 端校验，再开放编辑入口。

独立的 `/api/studio/projects` 由现有会话、来源、CSRF 和 `builder.read`、`builder.edit` 权限保护，不从请求中接受所有者。保存最新设计及包含当前稿在内的最近 20 个修订。升级、备份和回退先看 [012 历史表与接口](../docs/ia/P8.5.md)，再看 [011 迁移手册](../docs/studio-project-store.md)。

### 010 登录页主题发布

匿名访问 `GET /api/auth/login-appearance` 可读取当前登录页的有序主题列表、默认主题和版本。首次发布前返回主题目录 internal/authn/login-themes.json 里的全部主题和默认 ID，版本为 0。接口仅返回随前端分发的资源 ID，响应使用 `Cache-Control: no-store`。

本地开发启动器设置 `YK_DEV_LOGIN_CATALOG` 后，API 逐请求读取 Vite 在图片校验后原子写入的本地快照。新增 ID 可立即参与发布校验。正式服务省略此变量并使用内嵌目录。

具有 `settings.manage` 权限的账号使用 Cookie 会话、同源请求和 `X-CSRF-Token` 调用 `PUT /api/settings/login-appearance`。例如，可提交 `{"enabledIds":["login-paper","login-ink"],"defaultId":"login-ink","revision":0}` 完成首次发布。成功响应为同一快照，版本为 1。缺少版本、未知或重复 ID、启用列表为空、默认主题未启用均返回 400。两个管理员以同一版本提交时，后提交者收到 409，需重新读取并核对更改后提交。

迁移 010 创建 `yk_login_appearance`，与已有品牌配置及媒体引用独立。全部列均非空且没有数据库默认值。唯一主键 `id TINYINT UNSIGNED` 固定为 1，用于读取及首次竞争插入。`enabled_ids_json JSON` 保存有序字符串数组，`default_id VARCHAR(64)` 必须引用数组成员，两者由服务端针对内置目录验证。`revision INT UNSIGNED` 从 1 起递增，修改时与主键一起用于条件更新。表不引用其他业务表，无关联删除和额外索引。升级只创建空表，旧部署无需回填，升级后的首发由数据库主键防止重复提交。

如需降至 009，先按 [012 回滚步骤](../docs/ia/P8.5.md) 退到 011，再用 011 工具按 [011 回滚步骤](../docs/studio-project-store.md) 备份并恢复到 010，再使用 010 版本的工具和原有登录外观备份执行 010 的回退。不可直接运行跨版本删除命令。

### 官方 personal-site 模板同步

官方模板不会在 API 启动或 migration 中隐式写入。确认 012 已应用并通过 verify 后，由运维人员
显式运行同步 CLI；它复用上面的 `MYSQL_*` 环境变量，并且不会输出 DSN、密码或模板快照：

```bash
# 只读取并报告计划，默认不写数据库，也不产生同步审计事件
go run ./backend/cmd/template-sync status

# 与 status 相同，但把目标 package 写得更适合发布脚本审阅
go run ./backend/cmd/template-sync apply --package personal-site --dry-run

# 唯一会写入的形式；package 必须精确指定
go run ./backend/cmd/template-sync apply --package personal-site
```

CLI 会先完整校验内嵌 manifest、六个模板、八个资产字节、SHA-256、JSON/SVG 安全边界和 Builder
registry，之后才连接数据库。资产以固定 owner `system_personal_site` 登记到现有
`yk_media_assets` 表；ID、owner、hash、storage provider/object key、尺寸和 metadata 均不可变，
同步器没有 update/delete 端口。当前服务启动前必须通过 012 验收；002/003 已包含同步所需的
媒体、模板及创建回执结构，004 额外固定 document/template/version 的模板包版本。同步器自身不再
创建额外 migration。

每个模板在独立事务中锁定 current：缺失时创建 v1，规范文档 hash 改变时创建 N+1 并原子推进
current；仅 package version 改变但规范 hash 相同时保持 `unchanged` 和零写入，避免违反
`(template_id, content_sha256)` 唯一约束，新的 release marker 会在下一次真实内容版本中记录。
existing official 的 package、kind、空 owner、slug、name、description 和 published 状态必须与目录
完全一致；任何漂移都会拒绝该项而不会静默修复或覆盖人工数据。
单个模板失败只回滚该模板并以 `rejected` 报告；其他
模板继续处理，任一 rejection 都使 CLI 非零退出。同步只访问固定 official ID、空 owner 和
`personal-site` package，绝不修改个人模板或 Builder 文档。重复执行应报告六个 `unchanged`；
回滚应用版本时保留所有不可变资产和模板版本，恢复新版后重新执行 dry-run/apply 即可，不要手工
删除被 Builder 文档引用的资产或历史版本。

所有私有化部署物理表统一使用 `yk_` 前缀，例如 `yk_users`、`yk_roles`、`yk_projects`、`yk_deployment_runs`。API 路由和权限编码不使用数据库前缀，仍保持 `/api/users`、`projects.generate` 这类业务语义命名。

首次初始化数据库表结构前需要显式开启开关。使用上面的开发脚本时，可以这样启动：

```bash
ALLOW_PRIVATE_DB_MIGRATION=true ./scripts/dev-backend-docker-mysql.sh
curl -X POST http://localhost:8090/api/private-deployment/migrate \
  --cookie "yk_session=<session-cookie>" \
  -H "Origin: http://localhost:8090" \
  -H "X-CSRF-Token: <csrf-token>"
```

调用会话必须具备 `settings.manage`。每个版本的 DDL 完成后，runner 会按生成器中的受版本控制
metadata 验收当前 schema，只有 required 表、列、主键/索引、外键、生成列、默认值和检查约束
完全匹配才写 ledger；额外客户对象允许保留。DDL 已通过但 seed 失败时，ledger 已提交，seed
事务会回滚本次全部目录写入，可通过再次调用安全重试。schema 验收失败时由于 MySQL DDL 隐式提交，
该版本尚未记账，`Down` 不会清理残留对象；必须人工修复或删除错误所指向的未记账对象，再重新执行
`up`。迁移完成后应关闭 `ALLOW_PRIVATE_DB_MIGRATION`。

### Builder MySQL 完整矩阵验证

Builder MySQL 集成测试默认跳过。文档化的统一配置只允许连接名称以 `yk_test_builder_`
开头且后缀非空的专用库；migration roundtrip 另保留 `yk_test_migration_` 作为兼容前缀，
但完整矩阵应使用下面同一个 `yk_test_builder_*` DSN。运行会删除该专用库中的表和业务数据，
因此还必须设置精确的破坏性测试确认值，并且 MySQL 必须是 8.4.x：

```bash
BUILDER_MYSQL_TEST_DSN='user:password@tcp(127.0.0.1:3306)/yk_test_builder_example?parseTime=true&charset=utf8mb4&multiStatements=true' \
BUILDER_MYSQL_TEST_ALLOW_DESTRUCTIVE=builder-repository \
go test -count=1 ./backend/internal/storage -v
```

认证 adapter 在“预先应用 005 且已写入 `basic-creator` catalog seed”的隔离库上执行非破坏性 round-trip 与真实双连接行锁竞争；它不执行 migration 或 seed。
`YK_AUTH_TEST_MYSQL_DSN` 的数据库名必须使用 `yk_test_auth_<suffix>`。未提供时测试会跳过，并且绝不会回退连接开发数据库：

```bash
YK_AUTH_TEST_MYSQL_DSN='user:password@tcp(127.0.0.1:3306)/yk_test_auth_example?parseTime=true&charset=utf8mb4' \
go test -count=1 ./backend/internal/storage -run TestAuthMySQLAdapterRoundTripOnPreapplied005 -v
```

上面的 `BUILDER_MYSQL_TEST_DSN` 命令会在同一隔离库上运行 Builder repository/service 并发测试，以及迁移测试自身的
`004 -> 002 -> 004`、`004 -> 001 -> 004` roundtrip、ledger、9 表恢复和失败清理合同。007 测试从已有草稿和版本的 006 库升级，验证旧草稿默认私有、发布隔离及并发读、复合外键、主题索引漂移识别，并在降回 006 后逐条读取原版本。004
还会从真实 003 schema 构造有效的 schema-v1 `personal-site` 文档、页面与模板快照，以及未知模板包
的历史 document/template/version 行；验证 personal-site 回填 `1.0.0` 后可经注册迁移读取为
schema-v2，未知包保持 `NULL` 并在 repository 读取时 fail closed；随后
执行 `004 -> 003 -> 004`，确认三个 package version 列删除、003 验收通过且恢复后再次正确回填。

repository 把 Builder 聚合作为文档主行、按 `sort_order,id` 排序的页面行和独立页面修订号装配；
持久化 JSON 会经过严格单值解码、模板包 registry、迁移与领域校验。版本游标采用不透明的
base64url `version_number:id`，模板游标采用不透明的 base64url `updated_at_unix_micro:id`；
调用方只能回传游标，不应解析或构造其内容。repository 会限制游标编码/解码长度、稳定 ID、
JavaScript 安全版本号和 MySQL `DATETIME(6)` 年份范围，非法游标在执行 SQL 前失败。

真实 MySQL 矩阵覆盖文档与页面乐观锁、changed/replace-all 保存和回滚、复合资产外键、回执
租约接管/忙碌/旧 token 丢失/终态重放/过期清理、页面删除后完成回执、版本 mirror 与 SHA-256、
版本和模板分页、模板不可变身份以及损坏 JSON/终态记录拒绝。模板的 package、owner、kind、
slug 和 `created_at` 创建后不可修改；版本/模板快照写入前必须是迁移校验后的规范 JSON，读取
MySQL JSON 后会重新规范化字节再校验摘要，避免数据库格式化空白导致误判。
文档版本、模板和模板版本 ID 必须符合最长 64 字符的稳定 ID 规则，持久版本号限制在
JavaScript 安全整数范围。终态回执中 `completed/succeeded` 不允许错误码，`failed` 的
`rejected/failed` 响应必须携带稳定的非空错误码，防止损坏记录以零值响应参与重放。

Phase 2 persistence/API 不包含可视化编辑器 UI、实时多人协同、发布流水线、对象存储上传 API、持久化平台 session 或事务型审计 outbox。当前平台审计桥接为可观测 best-effort；sink 失败不会反转已提交 Builder mutation。

## 权限和审计原则

平台权限采用角色包含权限码的 RBAC 模型。当前内存版平台服务已经提供默认用户、角色、权限和会话能力；正式生产版本应继续向 MySQL 持久化、HttpOnly Cookie 会话和统一权限中间件演进。

审计事件用于记录登录、生成、预览、部署、迁移等关键动作。新增敏感接口时，应在成功和失败分支都写入审计，便于私有化客户排查和合规留痕。

## 主题生成契约

模板目录可以通过 `defaultComponentLibraries` 和 `supportedComponentLibraries` 声明默认与可用组件库。自定义主题可以同时携带 `componentLibrary`、`componentLibraries`、`componentTheme` 和 `componentThemes`：旧字段表示主组件库，新字段表示完整覆盖集合。生成器会按 `FrontendStack` 或组件库本身归属过滤 adapter，避免 Vue 项目生成 React 组件库文件，或 React 项目生成 Vue 组件库文件。

生成项目固定输出 `frontend/src/theme/tokens.css` 和 `frontend/src/theme/themes.ts`。Vue/React 应用入口会导入 `generatedThemes`，渲染主题选择器，切换根节点 `theme-*` class，并把选择保存到 `localStorage`。

## 验证命令

```bash
go test ./backend/...
```
