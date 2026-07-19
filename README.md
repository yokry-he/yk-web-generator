# YK Web Generator

用于前端项目生成的全栈 Web 工作台。当前版本采用 Go 后端和 Vue 3 前端，面向“选择模板、配置预设、替换变量、预览并导出可运行项目”的工作流。

## Tech Stack

- Backend: Go 1.26, standard library HTTP server
- Frontend: Vue 3, TypeScript, Vite, VueUse
- Design: task-first IA, centralized CSS tokens, WCAG 2.1 AA-oriented semantics

## Project Structure

```text
backend/       Go API server and project generation logic
frontend/      Vue app
docs/ia/       Information architecture notes
templates/     Template project sources and package manifests
```

## Template Project Workspace

真实磁盘模板位于 `templates/` 下，生成时由后端模板目录管线直接读取：

```text
templates/official-site-vue-go/    Vue 3 + Go 官网模板（type: official-site）
templates/personal-homepage-vue/   Vue 3 个人主页模板（type: personal-homepage）
```

每个模板包含 `manifest.json`（声明 `entryDir`、`requiredVariables`、`optionalVariables`、
`themeInjection`）和 `source/` 源码树。品牌与个人信息已完成变量抽取：官网模板使用
`brand.*` 宏，个人主页模板使用 `profile.*` 宏；生成请求未提供变量时使用后端默认值。

生成行为：

- 模板 ID 命中磁盘模板（catalog `sourceDir`、`templates/<templateId>/source` 同名目录，或
  manifest `id`/`type` 匹配）时，遍历 `source/` 生成产物：文本文件执行 `$M{}` 宏替换
  （缺变量严格报错并指出文件与缺失变量），二进制原样拷贝；`node_modules/`、`dist/`、
  `.git/`、`.DS_Store`、`*.log` 不进入产物。
- manifest 声明 `themeInjection` 时，按所选主题写出 tokens CSS 与主题元数据 TS；两个
  内置模板的 `src/main.ts` 都会在 `styles.css` 之后引入生成的 tokens 文件（模板独立
  开发时使用仓库内的默认占位文件）。
- 未命中磁盘模板的模板保持内置骨架管线不变；预设与组件库适配对磁盘模板不注入代码，
  只记录在 blueprint 元数据中。
- 模板根目录通过 `TEMPLATES_DIR` 解析：默认取 cwd 下 `templates/`（从仓库根启动），
  其次 `../templates/`（从 `backend/` 启动）；私有化镜像内为 `/app/templates`。

## Commercial Workspace Capabilities

- Template library: built-in project types for official sites, personal homepages, admin systems, tool sites, and playful sites. `official-site` and `personal-homepage` are backed by real template sources under `templates/` (see Template Project Workspace); the rest use the built-in skeleton pipeline.
- Template families and industry packs: commercial template governance now groups generation by template prototype, industry kit, feature presets, and theme tokens.
- Industry-aware generation: requests can include `industryPack`; compatible industry packs inject default variables, preview sections, and recommended presets.
- Template governance: templates expose version, owner, source, license, risk level, compatible stacks, required variables, optional variables, file manifests, and governance checks.
- Template variable governance: templates declare required variables, and `/api/templates/scan` can auto-detect `$M{...}` macros from template snippets (content mode) or from the real files under `templates/<id>/source/` (directory mode, compared against the manifest's required/optional variables).
- Preset library: reusable feature presets such as theme switching, i18n, responsive navigation, auth shell, data tables, and analytics cards.
- Theme library: built-in light monochrome themes plus custom theme creation in the UI. Each theme derives a full `primary50`–`primary900` color scale from its accent color (deterministic white/black mixing; `focus` defaults to the 600 step), so component-library adapters never collapse the scale into a single color.
- Component theme adapters: templates can declare `defaultComponentLibraries` and `supportedComponentLibraries`. Generated projects receive universal CSS tokens plus component-library adapter files for every selected library that matches the generated frontend stack.
- Runtime theme switcher: generated Vue and React apps import `generatedThemes`, render a theme selector, update the root `theme-*` class, and persist the selected theme in `localStorage`.
- Generation quality checks: macro rendering, variable coverage, selected theme count, and generated file count are returned with every blueprint. `POST /api/projects/package` and `/api/projects/write` enforce them as a quality gate: any check with status `fail` returns `409 {"error":"quality_gate","checks":[...]}` unless the request sets `"force": true`. `POST /api/projects/generate` stays informational.
- Reproducible dependencies: generated `package.json` pins caret versions aligned with the workbench frontend (for example `vue ^3.5.25`, `vite ^7.2.4`, `vue-router ^5.1.0`, `typescript ^5.9.3`, `react ^19.2.7`) instead of `latest`.
- Delivery modes: download a generated zip or write the project into a workspace-relative local directory.
- Platform access: private deployments use persistent HttpOnly Cookie sessions, in-memory CSRF credentials, centralized route protection, role/permission catalogs, and audit events.
- Project library: generated blueprints are saved in the platform workspace and can be reopened through project, blueprint, and artifact APIs.
- Preview worker: saved projects can create temporary preview sessions with a source workspace, generated preview HTML, and job logs. Previews and deployments are served by a Go-native static file server (in-process `net/http` listener, no `python3` requirement); session/run IDs are collision-proof, total active sessions are capped, and the server purges stale workspaces at boot, sweeps expired previews every minute, and stops everything on shutdown.
- Audit trail: recent generation/export records are available from `/api/generations`; platform security and governance events are available from `/api/audit-events` after login.

## Template Macro Syntax

模板变量统一使用 `$M{namespace.key}` 语法，避免和 Vue `{{ value }}`、React JSX `{value}`、JavaScript `${value}` 冲突。

Examples:

```text
$M{brand.name}
$M{brand.headline}
$M{brand.primaryCta}
$M{theme.color.primary}
$M{preset.i18n.enabled}
```

The backend scanner only treats `$M{...}` as generator macros. Vue syntax such as `{{ title }}` remains untouched.

`POST /api/templates/scan` accepts an optional `templateId`. Content mode scans the request body snippet and compares it against the catalog's required variables; directory mode (only `templateId`, no `content`) scans the real files under `templates/<id>/source/` and compares against the disk manifest's `requiredVariables`/`optionalVariables`, returning `coverage`, `missingVariables`, `extraVariables`, and `scannedFiles`.

## 个人站点 Builder Phase 1 领域核心

Phase 1 建立的是可视化个人站点 Builder 的可测试领域核心，而不是可操作的编辑器页面。核心契约在 TypeScript 与 Go 两端保持一致，为后续画布、组件面板、属性面板、保存 API 和模板生成提供稳定边界。

### 目录与模块职责

```text
frontend/src/features/builder/core/
  types.ts          BuilderDocument、BuilderNode 与共享值对象类型
  registry.ts       版本化组件描述符、插槽和父子放置规则
  validation.ts     文档结构、节点唯一性和组件放置校验
  commands.ts       不可变编辑命令、紧凑逆命令和原子失败边界
  history.ts        最多 100 步的 undo/redo 历史
  migrations.ts     连续、显式、不可变的 schema 迁移注册表
  fixtures.ts       从共享 JSON 加载并迭代深拷贝 v1 fixture
  contract.test.ts  TypeScript 侧共享契约与所有权测试

backend/internal/builder/
  model.go          与 TypeScript 对齐的严格 JSON 传输模型
  registry.go       服务端组件注册与放置规则
  validation.go     服务端确定性文档校验
  command.go        与前端命令语义一致的不可变命令执行
  clone.go          BuilderDocument/Command 唯一规范 clone、所有权与资源预算边界
  migration.go      服务端 schema 迁移管线
  fixture.go        嵌入并严格解码共享 v1 fixture
  testdata/document-v1.json  历史路径保留；当前内容是 schema v2 的跨语言规范 fixture
                    TypeScript 与 Go 唯一共享的规范 fixture
```

### 数据流与不变量

领域数据按以下顺序流动：

```text
BuilderDocument
  -> registry + validation（拒绝未知组件、重复 ID 和非法插槽关系）
  -> command（从旧文档生成新文档 + 紧凑 inverse，不修改输入）
  -> history（记录 command/inverse，驱动 undo/redo）
  -> migration（读取旧 schema 时逐版本迁移到当前版本）
```

- `schemaVersion` 表示持久化 JSON 结构版本；v1 的规范值为 `1`。它只通过显式迁移提升，不等同于文档编辑次数。
- `revision` 表示同一 schema 下的编辑修订号，后续可用于乐观并发控制。
- 每个页面必须拥有 `page-root`，节点 ID 在整份文档中唯一；组件的类型和版本必须存在于 registry，父组件与目标 slot 必须同时允许该放置关系。
- JSON 持久化边界在 TypeScript 与 Go 两端都执行严格检查。TypeScript 在语义校验前，以迭代方式验证 required own enumerable data property、结构化对象的精确字段白名单、JSON 值域和引用环，访问器属性不会被执行；Go 在 `json.Unmarshal` 时按精确大小写拒绝未知或缺失字段。两端对已经成功解码的合法领域模型继续使用 canonical semantic `ValidationError`（组件、版本、ID、slot 与 placement）；JSON shape/解码错误文本不要求跨语言逐字一致。
- `dataSources`、`props`、样式属性、响应式属性、binding 属性、children slot 和 effect option 等动态 Record 允许业务自定义键，但值必须满足各自的严格结构。JSON 数据不得包含 `undefined`、函数、symbol、bigint、非有限数字或引用环；响应式值始终持有自己的 `base` 字段，首次只写 tablet/desktop 时以 `base: null` 表示尚无移动端覆盖。
- 命令执行具备原子性：校验失败不会修改输入；成功时返回新文档和可执行的 inverse。新命令会清空 redo 栈，历史最多保留 100 步。
- `backend/internal/builder/testdata/document-v1.json` 因兼容既有 import 保留历史文件名，当前是 schema v2 fixture 的唯一事实源（包含精确 `templatePackageVersion`），固定使用两空格缩进并保留文件末尾换行。真正的 v1→v2 行为由迁移测试中的显式旧 JSON 覆盖。前端通过静态 JSON import 使用它，Go 通过 `go:embed` 使用同一文件，因此浏览器运行时不依赖文件系统。
- `createBuilderFixture()` 与 `FixtureDocument()` 每次都返回完全独立的对象；调用方修改嵌套节点、数组或 map 不会污染后续调用。

### 扩展 Builder 核心

新增组件描述符时，在前端 `createFixtureRegistry` 与 Go `FixtureRegistry` 中注册同一个 `type@version`，同时声明节点种类、允许的父组件、命名 slot 的 `accepts/min/max` 以及默认属性。新增或调整后必须补充 registry、placement 和 document validation 测试，避免仅在 UI 层限制非法结构。

新增编辑命令时，应在两端命令联合类型中增加明确的 JSON 字段，保持零值、显式 `null` 和字段存在性语义；实现必须不修改输入，并提供能精确恢复原状态的紧凑 inverse。命令测试至少覆盖成功、inverse 往返、非法 ID/索引/放置关系、调用方传入对象的所有权和失败原子性。

Go 侧跨层复制统一调用 `builder.CloneDocument` 与 `builder.CloneCommands`，`builderapp` 不再维护第二份 Builder 字段拷贝清单。一次 clone 会在整份文档或整批命令范围内拒绝共享 Node、共享 map、引用环和重叠 slice backing range；独立但等值的对象合法。slice range 在预检完成后统一排序并以 O(n log n) 检测重叠，预检状态会持有真实输入 backing storage 到 clone 结束，避免 GC 地址复用误报。clone 先执行资源与身份预检再分配输出，节点使用不构造临时 Document 的共用显式 walker，允许 6,000 层合法节点树；当前 fail-closed 上限为 10,000 个真实输入节点、100,000 个真实动态值和 256 层动态容器。动态值只接受 JSON 值域（含 array、无自定义 marshaler 的命名标量/map/slice、有效 `json.Number`）；除精确 `json.Number` 外，实现 `json.Marshaler` 或 `encoding.TextMarshaler` 的具体类型及其指针类型会在预检中拒绝且不会执行 marshaler，同时继续拒绝非有限浮点数、无效 `json.Number`、指针、函数、channel 和其他不支持类型。新增 `builder.Command` 字段时必须同步扩展 canonical clone，并更新字段清单漂移测试。

`UpdateProps` 的公共协议是 `{ patch, removeKeys? }`：`patch` 只承载可序列化的新值，删除必须放入唯一、非空且不与 `patch` 键重叠的 `removeKeys`。禁止用 `patch: { key: undefined }` 表示删除，因为 JSON 序列化会静默丢失该键，使前后端执行不同的命令。执行时先写入 `patch` 再删除 `removeKeys`；任何字段非法时整条命令原子失败。内部 `RestoreProps` inverse 保存完整的旧 props，也必须保持 JSON-compatible。

新增 schema 版本时，先定义旧版本到下一连续版本的单步迁移，再分别注册到 TypeScript 与 Go migration registry。迁移必须复制输入、更新 `schemaVersion`、保留未知业务数据，并测试缺失迁移、重复注册、迁移异常和最终文档校验。不要直接让读取代码“兼容所有历史形状”，也不要用 `revision` 代替 schema migration。

### 验证命令

```bash
# 前端 Builder 单元与契约测试
npm --prefix frontend test

# 前端类型检查与生产构建
npm --prefix frontend run build

# Go 全仓测试，以及 Builder 竞态检测
go test ./...
go test -race ./backend/internal/builder

# 确认现有个人主页模板仍可独立构建
npm --prefix templates/personal-homepage-vue/source run build
```

### Phase 1 范围边界与后续方向

Phase 1 **没有**新增数据库表、数据库迁移、HTTP route、可视化编辑器 UI、拖拽交互、`dnd-kit` 集成、个人主页业务组件，也没有改变生成项目的输出。当前交付只锁定领域模型、校验、命令/逆命令、历史、schema migration 和跨语言 fixture。

Phase 2 已在该核心之上交付 MySQL repository、应用用例、HTTP API、乐观并发、幂等回执、文档版本和个人模板快照；可视化画布、图层树、属性面板、拖拽适配器以及生成器消费 BuilderDocument 的流程仍属于后续阶段。

## 个人站点 Builder Phase 2 persistence/API

Builder persistence 兼容默认值为 `BUILDER_PERSISTENCE_ENABLED=false`。所有业务 API（包括 Builder、生成、预览、部署和治理接口）现在默认要求持久化 Cookie 会话；未携带 Cookie 返回 401，持久化认证未启用但客户端携带 Cookie 时返回 503。健康检查与显式认证 bootstrap 路由保留公开。启用前必须显式执行迁移并通过只读验证；API 启动只验证最新 005 ledger/checksum/live schema，不会自动迁移。005 增加 `yk_auth_identities`、`yk_auth_challenges`、`yk_auth_brand_configs`、`yk_auth_brand_asset_references` 四张认证表及 23 个认证列：

```bash
go run ./backend/cmd/migrate up --to 005
go run ./backend/cmd/migrate verify --to 005
go run ./backend/cmd/migrate status
```

当前 Builder 路由共 10 个 method/path：

- `POST /api/builder/documents`
- `GET /api/builder/documents/{id}`
- `POST /api/builder/documents/{id}/commands`
- `GET /api/builder/documents/{id}/versions`
- `POST /api/builder/documents/{id}/versions`
- `GET /api/builder/documents/{id}/versions/{versionId}`
- `POST /api/builder/documents/{id}/versions/{versionId}/restore`
- `POST /api/builder/documents/{id}/templates`
- `GET /api/builder/templates`
- `POST /api/builder/templates/{id}/clone`

Phase 2 尚不包含可视化编辑器 UI、实时协同、发布流水线、对象存储上传 API、持久化平台 session 或事务型审计 outbox。完整表结构、备份、上线、checksum/schema 故障处理、幂等租约、冲突排查和破坏性回滚验证见 [Builder persistence 运维手册](docs/builder-persistence-runbook.md)。

## 个人站点 Builder Phase 3A 编辑器

Phase 3A 在模板库提供官方/个人 Builder 模板目录，并通过 `/templates -> 开始编辑 -> /builder/:documentId` 进入独立懒加载编辑器。编辑器包含页面、组件、图层、属性面板，响应式预览，命令历史与 autosave，以及显式的版本、冲突、恢复和“保存为个人模板”工作流。完整启用条件、权限、设备矩阵、键盘操作、回滚和排障见 [Builder 编辑器运行与验收手册](docs/builder-editor-runbook.md)。

前端入口由 `VITE_BUILDER_EDITOR_ENABLED` 控制（仅显式设为 `false` 时关闭）；后端仍需 `BUILDER_PERSISTENCE_ENABLED=true`、最新 005 迁移、有效平台会话和 `builder.read`/`builder.edit` 权限。默认 provider 已注册正式 `personal-site@1.0.0`，并继续对未知包或不匹配版本 fail closed。仅本地验收时，可在 development build 中显式设置 `VITE_BUILDER_ACCEPTANCE_PACKAGE_ENABLED=true` 额外注册确定性的 `test-package`；production build 始终忽略该验收包。

Phase 3A 自动化验证：

```bash
cd backend
go test -count=1 ./...
go test -race ./cmd/server ./internal/builder ./internal/builderapi ./internal/builderapp ./internal/storage
go vet ./...

cd ../frontend
npm test
npm run build

cd ../templates/personal-homepage-vue/source
npm run build

cd ../../..
git diff --check
```

## 个人站点 Builder Phase 3B 模板包

Phase 3B 已接入完整 `personal-site` 包：3 个身份预设、6 个不可变官方模板、8 个真实页面、20 个业务组件、8 个可持久化切换主题、10 个具备静态 fallback 的效果，以及 8 个受控 SVG 资产。模板库仍从 Builder API 读取官方/个人记录；可信 package metadata 只增量丰富命中的官方模板，旧生成器、非 personal 模板和个人模板不被覆盖。

官方模板不会随服务启动隐式写库。应用 005 后，显式运行 `go run ./backend/cmd/template-sync apply --package personal-site`；重复运行应报告 6 个 `unchanged` 且不产生新版本。启用、完整验证、浏览器 OPEN gate、回滚和排障见 [Personal Site Package 运行与验收手册](docs/personal-site-package-runbook.md)。

## Run

### Frontend authentication boundary

The Vue application keeps one authentication state source in `frontend/src/features/auth/session.ts`. Its state transitions through `unknown`, `restoring`, `anonymous`, and `authenticated`; identity transitions use an epoch so late restores and 401 responses cannot overwrite a newer login. The CSRF credential is held only in memory and is never written to `localStorage`. All application and Builder requests are restricted to same-origin `/api/...` paths whose raw pathname contains only non-empty ASCII alphanumeric, `_`, and `-` segments; dynamic repository IDs additionally follow the shared 1 to 64 character, leading-alphanumeric contract before transport. Mutations receive `X-CSRF-Token` from that state source, while caller-supplied Bearer and CSRF headers are discarded.

The named-route whitelist is centralized in `frontend/src/features/auth/routes.ts` and currently contains only `login`. Every other route is protected by default. Initial navigation completes session restore before a protected component or `AppShell` can mount; anonymous visitors retain their complete internal path in a validated `redirect` query. Bootstrap authentication requests use an abortable 8-second default timeout (the session source accepts a validated 100 ms to 30 s override for tests or host integration). A restore outage remains `unknown` and redirects to the standalone login page with `reason=session_unavailable`; an unconfirmed server logout clears local identity but uses only the stable `reason=logout_unconfirmed` route state and never reports a confirmed sign-out.

During the time-limited migration window, startup reads the legacy `yk-platform-token` key once and removes it before network I/O. It first calls `GET /api/auth/session`: a valid Cookie session wins and discards the legacy value, exactly 401 clears any stale session Cookie and permits the subsequent `POST /api/auth/exchange`, and every other failure stops without exchange. The legacy value is never mixed with Cookie credentials or restored after failure. Settings no longer contains an embedded login form; it consumes the current Cookie session and loads users, roles, and audit records only when the corresponding `users.manage`, `roles.manage`, and `audit.read` permissions are present.

`/login` is a standalone responsive page and never renders the application shell. Password sign-in posts to `POST /api/login`; configured email/SMS channels use `POST /api/auth/otp/request` and `POST /api/auth/otp/verify`, while disabled channels remain visible with an administrator-setup state. Both flows clear secret state immediately after constructing the request and use abortable bounded attempts so unmounts, timeouts, and newer sessions reject late responses. A successful first OTP verification creates a Basic Creator account and accepts the returned Cookie-session snapshot before returning only to a validated internal path. Empty fields and stable server errors receive localized summaries, associations, countdown status, and focus handling. Google/GitHub remain fail-closed until their backend adapters are delivered. The standalone Naive UI language selector persists only the validated `zh-CN`, `en`, or `ja` identifier and synchronizes the document language. The three built-in ImageGen visuals can be switched immediately on the page and always retain a CSS gradient fallback. Their responsive derivatives, provenance, metadata policy, verification command, and future branding-management boundary are documented in [Login brand asset runbook](docs/auth-login-brand-assets.md).

```bash
# 一键启动完整开发栈（推荐）：Docker MySQL + 迁移 + 管理员引导 + API + 前端
npm run dev

# 停止
npm run stop          # 或 ./scripts/stop.sh
```

`npm run dev` 执行 `scripts/dev-docker.sh`：自动拉起 Docker Compose 中的 MySQL、应用迁移到 005、调用 `go run ./backend/cmd/seed-admin` 幂等引导平台管理员，然后同时启动 API（:8090）与前端（:5173，附加参数透传给 Vite）。首次从 `deployments/private.env.example` 生成 `deployments/private.env` 时，脚本会自动把示例里的弱口令替换为随机强密码；登录账号与密码见该文件的 `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD`。

```bash
# 或者分开手动启动
# API
cd backend
go run ./cmd/server

# Frontend
cd frontend
npm install
npm run dev
```

The frontend dev server proxies `/api` to `http://localhost:8090`.

### 管理员引导（seed-admin）

phase-3 的认证体系不提供注册端点（常规账号由 OTP 验证流程创建）。首次需要密码管理员时：

```bash
export MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306 MYSQL_DATABASE=yk_web_generator \
       MYSQL_USER=yk_admin MYSQL_PASSWORD=... \
       PLATFORM_ADMIN_EMAIL=admin@example.local \
       PLATFORM_ADMIN_PASSWORD='<至少 12 位的强密码>'
go run ./backend/cmd/seed-admin
```

该工具幂等：重复执行会重置密码哈希、恢复 `platform-admin` 角色与 active 状态；执行前会同步内置 RBAC 角色/权限（`yk_roles` / `yk_permissions`），要求迁移 005 已应用。它永远不会在输出中打印密码。

### Backend + MySQL for Local Development

如果只想启动后端，并在启动前自动拉起数据库，可以使用下面两个脚本：

```bash
# 推荐：通过统一 API 启动入口选择数据库模式
./scripts/start-api.sh --mysql=local
./scripts/start-api.sh --mysql=docker

# 也可以直接使用专用脚本
# 使用本机已安装的 MySQL，再启动本机 Go 后端
./scripts/dev-backend-local-mysql.sh

# 使用 Docker Compose 中的 MySQL，再启动本机 Go 后端
./scripts/dev-backend-docker-mysql.sh
```

两个脚本都会默认使用 `MYSQL_HOST=127.0.0.1`、`MYSQL_PORT=3306`、`MYSQL_DATABASE=yk_web_generator`、`MYSQL_USER=yk_admin`、`MYSQL_PASSWORD=change-me`。脚本会先检测 MySQL 是否已经运行；已运行且可连接时不会重复启动 MySQL，只会继续启动 `go run ./backend/cmd/server`。首次使用本机 MySQL 时，如默认账号无法连接，脚本会尝试用 `MYSQL_ROOT_USER` / `MYSQL_ROOT_PASSWORD` 创建开发库和账号。

## API

- `GET /api/health`
- `GET /api/auth/config`
- `POST /api/auth/password`（兼容别名：`POST /api/login`）
- `POST /api/auth/otp/request`
- `POST /api/auth/otp/verify`
- `GET /api/auth/session`
- `POST /api/auth/logout`
- `GET /api/users`
- `GET /api/roles`
- `GET /api/audit-events`
- `GET /api/stacks`
- `GET /api/projects`
- `GET /api/projects/{id}/blueprint`
- `GET /api/projects/{id}/artifacts`
- `POST /api/projects/{id}/preview`
- `POST /api/projects/{id}/deployments`
- `GET /api/preview-sessions/{id}/preview`
- `POST /api/preview-sessions/{id}/stop`
- `GET /api/deploy-targets`
- `GET /api/deployment-runs`
- `POST /api/deployment-runs/{id}/stop`
- `GET /api/jobs/{id}/logs`
- `GET /api/template-families`
- `GET /api/templates`
- `GET /api/templates/{id}/versions`
- `GET /api/industry-packs`
- `GET /api/private-deployment/schema`
- `POST /api/private-deployment/migrate`
- `GET /api/generations`
- `POST /api/templates/scan`
- `POST /api/projects/generate`
- `POST /api/projects/package`
- `POST /api/projects/write`

Builder persistence 启用后还提供上节列出的 10 个 `/api/builder/*` method/path；这些路由只使用 middleware 注入的 Cookie session actor，并校验 `builder.read` / `builder.edit` 权限。

`POST /api/projects/package` 与 `POST /api/projects/write` 执行质量门禁：blueprint 的任一质量检查为 `fail` 时返回 `409 {"error":"quality_gate","checks":[...]}`；在请求 JSON 中设置 `"force": true` 可强制交付。`POST /api/projects/generate` 不做门禁，始终返回检查信息。

Example generation request:

```json
{
  "name": "customer-portal",
  "description": "B2B customer self-service portal",
  "frontend": "vue",
  "backend": "go",
  "features": ["auth", "dashboard", "api-client"],
  "designMode": "operational",
  "template": "admin-system",
  "industryPack": "manufacturing",
  "presets": ["theme-switch", "i18n", "data-table"],
  "themeIds": ["sky", "sage"],
  "customThemes": [
    {
      "id": "custom-brand",
      "label": "Custom Brand",
      "mode": "light",
      "type": "custom",
      "seedColor": "#2563eb",
      "frontendStack": "vue",
      "componentLibrary": "naive-ui",
      "componentLibraries": ["naive-ui", "element-plus"],
      "tokens": {
        "bg": "#f8fbff",
        "surface": "#ffffff",
        "ink": "#111827",
        "muted": "#64748b",
        "line": "#dbe3ef",
        "accent": "#2563eb",
        "accent2": "#1d4ed8"
      },
      "tags": ["custom", "generated", "soft", "vue", "naive-ui", "element-plus"]
    }
  ],
  "variables": {
    "brand.name": "Acme Admin",
    "brand.headline": "Operate with clarity",
    "brand.tagline": "A generated admin shell.",
    "brand.primaryCta": "Open dashboard",
    "brand.contactEmail": "hello@example.com"
  }
}
```

## Private Deployment Data Model

The first MySQL 8.x migration for private deployments is available at:

```text
deployments/mysql/001_private_asset_model.sql
```

It defines the prefixed platform tables for users, roles, permissions, template families, templates, template versions, industry packs, presets, themes, projects, generation runs, preview sessions, deployment targets, deployment runs, and audit events. All physical table names use the `yk_` prefix, for example `yk_users`, `yk_templates`, `yk_projects`, and `yk_audit_events`.

Private deployment examples are available under:

```text
deployments/private.env.example
deployments/docker-compose.private.yml
deployments/server.Dockerfile
```

To initialize a private MySQL database, copy `deployments/private.env.example` to `deployments/private.env`, set the MySQL and `PLATFORM_ADMIN_PASSWORD` values, temporarily set `ALLOW_PRIVATE_DB_MIGRATION=true`, start the stack, then call:

```bash
curl -X POST http://localhost:8090/api/private-deployment/migrate \
  --cookie "yk_session=<session-cookie>" \
  -H "Origin: http://localhost:8090" \
  -H "X-CSRF-Token: <csrf-token>"
```

该接口还要求登录会话具备 `settings.manage` 权限。runner 会在每段 DDL 后使用当前数据库的
`information_schema` 验收表、列、索引、外键、生成列和检查约束，验收通过后才写迁移台账；
额外的客户表、列和索引会保留。随后在单个事务内执行可重试的幂等内置目录 seed。MySQL DDL 会隐式
提交；若 DDL 后验收失败，由于该版本尚未写入 ledger，`Down` 不会处理这些对象。应先按错误中的
table/object 定位差异，人工修复或删除该次执行产生的未记账残留对象，确认后再重试。seed 事务失败会
回滚全部目录写入，连接恢复后可直接重试接口。
Set `ALLOW_PRIVATE_DB_MIGRATION=false` again after migration.

The local bootstrap platform account defaults to `admin@example.local` / `admin123` if the platform admin environment variables are not set. Change these values before using a private deployment beyond local development.

Preview workspaces default to `previews/` and expire after 30 minutes. The preview and local deployment runtimes are Go-native static file servers: the server binds a loopback listener inside the process and serves the workspace with `net/http`, so no `python3` (or any external process) is required, including in the distroless private image. Set `PREVIEW_RUNTIME=python` (or `DEPLOYMENT_RUNTIME=python`) to explicitly fall back to the legacy `python3 -m http.server` child process. Session and deployment run IDs use `项目ID-UnixNano-随机6位后缀`, so concurrent starts never collide. The total number of active previews plus deployment runs is capped at 10 by default (`WORKER_MAX_ACTIVE` to override); exceeding requests fail with a clear error instead of queueing processes. At startup the server purges leftover directories under the preview/deployment workspaces, sweeps expired previews every minute, and on SIGINT/SIGTERM stops every active session before exiting. `/api/jobs/{id}/logs` returns at most the last 64 KB of a log file. Override with `PREVIEW_WORKSPACE_DIR`, `PREVIEW_BASE_URL`, `PREVIEW_TTL_MINUTES`, `PREVIEW_BIND_HOST`, and (python fallback only) `PREVIEW_PYTHON_PATH` in private deployments.

Deployment runs default to `deployment-runs/`. The first executable target is `local-static`, which serves generated artifacts from the same Go-native runtime and records port, PID, command, artifact path, URL, and logs. `local-docker` and `ssh-customer` are listed as planned targets so compatibility and UI flows are visible before wiring Docker/SSH commands. Override with `DEPLOYMENT_WORKSPACE_DIR`, `DEPLOYMENT_BIND_HOST`, and (python fallback only) `DEPLOYMENT_PYTHON_PATH`.
