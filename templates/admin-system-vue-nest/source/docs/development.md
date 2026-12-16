# Admin Bloom 开发文档

本文说明如何从零启动项目、理解目录、添加页面、添加接口、调试问题和提交前验证。目标读者是第一次接触 Vue + NestJS + Prisma 的开发者。

## 1. 环境要求

建议版本：

- Node.js `^20.19 || ^22.12 || >=24.0`；该范围与 Prisma 7.8 的运行时要求一致。
- npm 10 或更高版本。
- Docker Desktop。
- MySQL 8.4，本项目开发与迁移验收均使用该版本。

确认命令：

```bash
node -v
npm -v
docker -v
```

## 2. 安装依赖

在项目目录执行：

```bash
npm install
```

项目目录：

```bash
cd /Users/yokry/yk-web-generator/template-examples/admin-system
```

## 3. 本地启动

一条命令启动完整开发环境：

```bash
npm run dev
```

这个命令会自动执行：

1. 启动 Docker MySQL。
2. 生成 Prisma Client。
3. 执行数据库迁移。
4. 写入种子数据。
5. 启动 NestJS API。
6. 启动 Vite 前端。

访问地址：

```text
前端：http://127.0.0.1:5188/
登录：http://127.0.0.1:5188/login
API：http://127.0.0.1:5190/api/health
Swagger：http://127.0.0.1:5190/api/docs
```

如果只想单独启动：

```bash
npm run db:setup
npm run dev:api
npm run dev:web
```

## 4. 默认账号

```text
系统所有者：admin@example.com / 13800000000
系统管理员：sysadmin@example.com / 13800000004
运营管理员：operator@example.com / 13800000001
审计员：auditor@example.com / 13800000002
只读观察员：readonly@example.com / 13800000003
统一密码：AdminBloom@2026
短信验证码：246810
```

## 5. 常用命令

```bash
npm run dev              # 启动完整开发环境
npm run db:setup         # 准备数据库、迁移和种子数据
npm run typecheck:web    # 检查前端 TypeScript 和 Vue 类型
npm run typecheck:api    # 检查后端 TypeScript 类型
npm run test:unit        # 跑前端单元测试
npm run test:api         # 跑后端单元/API 测试
npm run test:tenant-prisma-scope # 用真实 Prisma 7/MySQL 验证租户查询 facade 与跨租户写隔离
npm run test:migrations  # 在隔离 MySQL 8.4 容器中验证完整历史迁移链和租户约束
npm run test:seed        # 验证双租户种子的原子回滚、碰撞保护、精确数据和幂等性
npm run test:api:e2e     # 重建演示数据库并运行真实跨租户 API E2E
npm run test:e2e         # 重建演示数据库并运行 Playwright 浏览器 E2E
npm run build            # 普通构建：类型检查、单元/API 测试和 release 产物，不依赖 Docker
npm run verify:release   # 正式发布门禁：迁移、租户 Prisma、种子、API E2E、浏览器 E2E、普通 build
npm run build:fast       # 快速打包，跳过测试但保留类型检查
npm run clean            # 清理 dist、release 和临时构建产物
```

### 5.1 租户迁移自动验收

`npm run test:migrations` 使用 Docker CLI 启动一次性 MySQL 8.4 容器，先通过 `SELECT VERSION()` 拒绝非 8.4 实例，再依次执行六份历史迁移、写入包含 64 字符用户 ID 的旧结构 fixture，并执行两份租户迁移。脚本会验证确定性成员哈希、成功/失败 LoginAudit 主体规则、密钥密文形状、严格 scope、唯一默认项，以及 21 项表驱动复合租户外键错配矩阵；任何负向写入意外成功或错误类别不符都会以非零状态退出。

本地和 CI 都只需要可访问的 Docker daemon，不需要外部数据库或真实凭据。容器 root 密码每次随机生成且不写入文件；成功、失败、`SIGINT` 或 `SIGTERM` 都会执行 `docker rm -f` 并校验清理结果。冷 CI 可通过 `MIGRATION_TEST_COMMAND_TIMEOUT_MS` 和 `MIGRATION_TEST_STARTUP_TIMEOUT_MS` 调整命令/启动超时，也可通过 `MIGRATION_TEST_MYSQL_IMAGE` 指定内部 MySQL 8.4 镜像：

```bash
npm run test:migrations
MIGRATION_TEST_MYSQL_IMAGE=registry.example/mysql:8.4 npm run test:migrations
MIGRATION_TEST_COMMAND_TIMEOUT_MS=900000 MIGRATION_TEST_STARTUP_TIMEOUT_MS=600000 npm run test:migrations
```

正式发布必须执行 `npm run verify:release`。普通 `npm run build` 刻意不启动 Docker，适合日常构建，但不能替代数据库和浏览器发布门禁；根目录 GitHub Actions 会在 admin-system 或门禁 workflow 变化时执行 `npm ci`、Prisma Client 生成、迁移测试、真实租户 Prisma 隔离测试、原子种子测试、真实跨租户 API E2E、浏览器租户切换 E2E 和普通 build。

租户查询的复合索引优化留到 Task 7-9：先收集真实仓储查询，再以 MySQL 8.4 `EXPLAIN ANALYZE` 验证扫描行数、排序和回表成本；本阶段不凭猜测增加重复索引。

### 5.2 双租户种子与隔离验收

`prisma/seed.ts` 会稳定重建两个演示租户：`tenant-admin-bloom` 和 `tenant-northwind`。两边各自拥有组织、部门、员工、角色、资源、订单、客户、工作台、设置、集成、工作空间和环境数据；ID、组织编码、订单/客户编号和资源物化路径均带租户前缀。`user-admin` 是唯一同时加入两个租户的演示账号，并且只有 Admin Bloom membership 是默认租户；其他演示账号只属于一个租户。

种子只重建上述两个固定演示租户的数据，不删除其他租户。全局演示账号、两个租户的清理和重建位于同一个 60 秒 Prisma interactive transaction：任一模块或租户失败都会回滚到执行前状态。事务第一步会预检所有固定字符串主键、Tenant code、Permission 字典和全局 User；固定 ID 被其他租户占用，或演示 User 已加入外部租户时，seed 会在任何删除或更新前失败。

这是明确的破坏性演示操作。直接执行 seed 必须显式授权：

```bash
ADMIN_ALLOW_DESTRUCTIVE_SEED=true npm run db:seed
```

缺少 `ADMIN_ALLOW_DESTRUCTIVE_SEED=true` 时，seed 在读取/写入数据库前失败。`npm run db:setup` 和 `npm run dev` 是本地 demo 入口，脚本内部已显式传入该开关；不得在生产环境复用这个开关。默认 membership 必须同时写入 `defaultUserSlot=userId`，默认 workspace 必须同时写入 `defaultTenantSlot=tenantId`；非默认记录的对应槽必须显式为 `null`，否则 MySQL CHECK 会拒绝写入。

执行完整数据库准备并验收隔离：

```bash
npm run db:setup
npx tsx --tsconfig tsconfig.backend.json scripts/verify-tenant-seed.ts
```

验收脚本直接使用原始 Prisma Client，并把完整快照加载、独立 oracle 和纯关系断言分离。oracle 为每个 seeded 模型声明精确身份集合与数量，角色权限/资源授权使用完整集合，组织、部门、资源树精确检查 parent、path、depth、根数量、无环和叶节点完整性。`scripts/tenant-seed-contract.ts` 另行声明全部 membership、status、默认槽、主角色、MembershipRole 集合，以及每个员工应绑定的 membership；未关联账号的员工也逐条声明 `membershipId=null`。

每次验收会为排除时间戳、自增主键和 bcrypt hash 后的完整稳定快照输出 SHA-256 摘要。`npm run test:seed` 自动比较连续两次 seed 的完整快照，并验证未授权调用不写数据、资源叶节点和授权缺失会失败、Northwind 中途 trigger 故障会回滚两个租户、第三租户抢占固定 ID 会在清理前失败；`finally` 会删除 trigger/碰撞租户并恢复 demo 数据。测试不创建 Session/LoginAudit，也不把这两个运行时模型声明为种子正向样本。

### 5.3 租户 Prisma 访问边界

租户业务只能注入 `TenantPrismaService`，不能注入原始 `PrismaService`。`forTenant(context)` 返回的不是 Prisma Client Proxy，而是冻结的 null-prototype 白名单 facade：顶层只有 19 个租户数据面模型，每个模型只暴露 15 个已审计操作。`$parent`、内部请求方法、raw SQL、事务、Tenant/User/Session/LoginAudit/Permission 等控制面 delegate 均不存在。任何 relation 读取、`where` 过滤、`orderBy` 排序和 relation 写入都直接拒绝；写入根对象中的 unchecked relation scalar FK 也全部拒绝，只有由 scope 强制覆盖的 `tenantId` 例外。`select` 只允许当前 Prisma runtime data model 中的 scalar 字段。需要关联用户、权限聚合、跨模型写入、事务或原始 SQL 时，必须建立固定 DTO、强制租户条件且有隔离测试的专用 repository。

通用 facade 因此不会直接创建需要 `userId`、`organizationId`、`departmentId`、`membershipId`、`roleId`、`resourceId`、`parentId` 等外键的记录。后续专用 repository 必须先验证目标记录属于当前租户及允许的关联范围，再执行固定形状的写入；不能通过 Prisma unchecked input 绕回通用 delegate。

facade 类型只映射白名单模型和操作，不公开原始 delegate 对象。Prisma delegate 的泛型参数同时决定 relation input、scalar input 和条件化返回类型；对其做静态深层 relation 字段剔除会破坏查询结果推导，并可能与生成客户端的 DMMF 漂移。因此 Task 4 保留 Prisma 的操作参数类型以维持调用方推导，安全边界由每次调用时读取的 runtime data model 绝对 fail-closed；类型不能替代运行时校验。

执行真实数据库回归：

```bash
npm run test:tenant-prisma-scope
```

命令会创建随机宿主端口的独立 MySQL 8.4 容器，生成 Prisma Client 并在临时数据库应用全部迁移，不会启动或清理共享开发库。MySQL 镜像为 `/var/lib/mysql` 创建的匿名 volume 仅在测试运行期间存在：cleanup 会在删除前从本次容器 mounts 记录精确 volume ID，使用 `docker rm -f -v` 同时删除容器和匿名卷，再逐个 `docker volume inspect` 验证这些 ID 不存在；禁止使用 `docker volume prune` 或删除任何未由本次容器 inspect 得到的 volume。

容器名使用 crypto 随机 run ID，并同时写入项目、测试类型、run ID 三项所有权 label。执行器在调用 `docker run` 前即进入无条件清理范围；即使 Docker CLI 已超时而 daemon 稍后才完成创建，`finally` 仍会在 `TENANT_SCOPE_TEST_LATE_CREATE_WINDOW_MS` 的有界窗口内反复按精确名称 inspect。默认窗口为 5000ms；一旦发现容器，必须核对全部 label 后才允许读取 mounts 或删除，并继续观察到窗口结束，防止 daemon 再次落盘。若容器直到窗口截止后的最终检查才出现，cleanup 仍会删除并验证本次容器和卷，但会明确失败，提示 daemon 创建延迟已超出门禁假设。label 不匹配时容器和 volume 都不得触碰。cleanup 使用独立的 `TENANT_SCOPE_TEST_CLEANUP_TIMEOUT_MS`，不复用被测命令超时或主 shutdown abort；删除后再次 inspect 容器并验证本次记录的匿名 volume ID 全部不存在。随机 MySQL 密码只通过子进程环境传入，Docker argv 和统一脱敏后的错误输出均不含密码。

脚本覆盖 facade 属性白名单、delegate `$parent` 逃逸、控制面模型、真实 Nest application context 解析、全部 relation 读/过滤/排序/写拒绝、典型 unchecked FK 攻击后的数据库快照不变、标量查询、普通与复合唯一条件，以及 createMany/upsert/update/delete 的跨租户伪造。FK 矩阵覆盖成员的 user/主角色、员工的组织/部门/成员、组织和部门父级、资源父级、MembershipRole/RoleResource 复合键，以及 TenantSecret 的 workspace/environment；矩阵键从生成 metadata 自动穷尽校验，schema 新增非 `tenantId` relation scalar 时未补攻击会直接失败。主测试错误会先被显式保存，再分步关闭 Nest、按外键顺序删数、做零残留计数并断连；任一步失败都不会跳过后续清理。主流程与清理同时失败时，聚合错误把主错误放在 `errors[0]` 并设为 `cause`，避免清理错误覆盖隔离失败。

Prisma 命令、`docker run/inspect/rm/volume inspect` 和 MySQL 健康检查都使用异步子进程，不使用 `spawnSync` 或 `Atomics.wait`。每个命令在独立 POSIX process group 中运行；超时或信号到达时创建并复用同一个 termination promise，先向整组发送 `SIGTERM`，宽限期后仍存活则发送 `SIGKILL`。健康重试使用可被 shutdown 唤醒的异步 delay；cleanup 命令使用独立 timeout，不受主 shutdown abort。SIGINT/SIGTERM handler 持续监听到统一收尾完成，重复同类或混合信号不会恢复默认退出、改变第一信号决定的 130/143，或触发第二次 cleanup；退出前会移除 handler。命令 close 也必须等待 termination promise，最后由 main 的唯一 cleanup 在确认整个进程组退出后删除容器。该执行器支持 macOS 和 Linux，不支持 Windows。`forTenant(context)` 由后续 Task 6 的 request-scoped provider 在每个请求内最多调用一次；当前不建立按 tenantId 的全局缓存，避免租户数量增长造成无界驻留。

`npm run db:generate` 先生成 Prisma Client，再调用与 Prisma 版本锁定一致的 `@prisma/internals@7.8.0 getDMMF` 读取 `prisma/schema.prisma`，稳定生成并入库 `backend/src/database/generated/tenant-model-metadata.ts`。文件包含 schema SHA-256，以及 19 个租户模型各自排序后的 scalar、relation、relation scalar 字段；生成器要求每个 DMMF `relationFromFields` 都是字符串数组并且引用当前模型真实 scalar。`npm run db:metadata:check` 做逐字节漂移检查，`test:api`、`verify:release` 和 CI 在适当入口执行该门禁，禁止用正则或 `_engineConfig.inlineSchema` 猜测 schema。

`TenantPrismaService` 启动时只接受 Prisma runtime field kind `object`、`scalar`、`enum`。19 个租户模型必须各自提供非空 fields，并包含 kind 为 scalar 的 `tenantId`；未知 kind、空字段、缺少 `tenantId` 或把 `tenantId` 标成 relation 都会启动失败。runtime 模型名、scalar/relation 字段必须与生成 metadata 精确一致，生成 metadata 中的 relation scalar 还必须引用 runtime scalar；任一不一致都 fail closed。

### 5.4 多租户认证上下文

`User` 只负责全局 email/phone/passwordHash 登录身份，不再保存全局角色。密码登录与短信登录使用同一条认证链路：先校验 active User，再查询 active、未过期且所属 Tenant 为 active 的 `TenantMembership`，按 `isDefault desc, createdAt asc, id asc` 选择初始租户。登录响应中的 `activeTenant` 表示当前会话租户，`availableTenants` 表示该账号当前可进入的全部租户。

当前角色和权限只从 active membership 的有效 `MembershipRole` 集合解析。`primaryRoleId` 不是授权事实，只能把该集合中仍存在的主角色排到首位用于展示；assignment 已撤销但指针残留时必须 fail closed。Role 必须属于当前租户且状态为 active；资源编码只接收当前租户已启用的 `SystemResource`。`Permission.name` 与资源 code 按确定性顺序合并并去重，禁止从其他租户的角色或资源补充权限。Guard 与 AuthService 共用同一个纯权限策略，避免登录、profile 与请求鉴权语义漂移。

JWT 必须包含非空的 `sub`、`tenantId`、`membershipId`、`sessionId`。`JwtAuthGuard` 会先校验 Session 未过期且三个主体 ID 与 JWT 完全一致，再复核 membership、Tenant、User 仍有效。Guard 构建的 `TenantContext` 会选择当前租户 active workspace：优先默认 workspace，其次按 `createdAt` 和 `id` 稳定排序。`ADMIN_AUTH_REQUIRED=false` 允许无 token 的普通 optional-auth 路由匿名通过；一旦携带 token，仍执行完整校验。`/auth/profile` 和 `/auth/switch-tenant` 依赖明确的认证主体，即使 optional-auth 开启，无主体时也统一返回 401，不能继续到 Service 或抛出 TypeError。

Session 发放分为准备与提交两步：先生成 sessionId、四项 claims 并完成 JWT 签名，再写入 Session，避免签名服务失败留下孤儿会话。短信登录使用 `id + pending + expiresAt` 的 `updateMany` CAS 单次消费验证码，并把 CAS 与 Session 创建放在同一个 Prisma interactive transaction 中；并发请求只能有一个提交成功，Session 写入或事务失败会同时回滚验证码消费。成功审计只在事务提交后写入，且审计失败不反向破坏认证结果。

切换租户调用：

```http
POST /api/auth/switch-tenant
Authorization: Bearer <current-token>
Content-Type: application/json

{"tenantId":"tenant-northwind"}
```

`tenantId` 必须是去除首尾空白后长度为 1 到 64 的字符串；数组、对象、空白和超长值在 Controller 边界返回 400，Service 对非 HTTP 调用执行同样的防御性校验。目标租户必须存在当前用户 active、未过期的 membership。成功后创建新的 Session/JWT，不删除旧 Session，因此不同标签页可以保留不同租户上下文。`GET /api/auth/profile` 始终基于 Guard 已确认的当前 membership 返回角色、权限、activeTenant 和 availableTenants，不能退回全局角色查询。

### 5.5 跨租户 E2E 和浏览器验证

真实运行时隔离由两类 E2E 覆盖：

```bash
npm run test:api:e2e
npm run test:e2e
```

`test:api:e2e` 会先执行 `npm run db:setup`，再通过真实 Nest application、JWT、Session、Guard 和 Prisma 查询验证运行时隔离。当前覆盖 Admin Bloom 与 Northwind 两个租户：同一用户切换租户后只能读取当前租户订单；伪造 `X-Tenant-Id` 不能越权；跨租户更新返回 404 且不泄露目标记录；membership 或 tenant 被停用后，已发放 token 会在下一次请求中失效。

`test:e2e` 同样先执行 `npm run db:setup`，再启动 API 和 Vite 前端，通过 Playwright 验证桌面与移动入口的租户切换。浏览器用例会登录默认租户、切换到 Northwind、刷新后确认租户上下文保持，并模拟切换失败时页面仍停留在原租户。普通 `npm run test:api` 不包含 `*.e2e-spec.ts`，避免日常后端测试被数据库重建和浏览器启动拖慢。

## 6. 新增前端页面

假设要新增“合同管理”页面：

1. 在 `src/features/contracts/ContractsView.vue` 新建页面。
2. 在 `src/app/dynamicResources.ts` 注册组件 Key：

```ts
"contracts.view": () => import("../features/contracts/ContractsView.vue")
```

3. 在数据库资源表中增加 `MENU` 资源：

```text
type: MENU
name: 合同管理
routePath: /contracts
routeName: contracts
componentKey: contracts.view
```

4. 给角色授权该资源。
5. 登录后前端会通过 `/api/auth/runtime-resources` 获取资源并动态注册路由。

注意：不要直接在侧边栏硬编码新菜单。菜单应来自资源表。

## 7. 新增后端接口

后端接口一般按以下顺序处理：

1. 在 `backend/src/modules/admin/admin.controller.ts` 添加 Controller 方法。
2. 在 `backend/src/modules/admin/admin.service.ts` 添加业务方法。
3. 如果有复杂校验，把可测试规则放到 `backend/src/domain/`。
4. 如果需要权限控制，给 Controller 方法加 `@Permissions(...)`。
5. 如果需要数据库字段，修改 `prisma/schema.prisma` 并新增迁移。
6. 更新 `README.md` 或对应文档。

业务逻辑不要写在 Controller 里。Controller 只负责接收参数、调用 Service、返回结果。

## 8. 新增数据库字段

数据库变更必须包含：

- Prisma schema 修改。
- 迁移 SQL。
- 字段业务含义。
- 取值约束。
- 索引或唯一约束原因。
- 种子数据调整。
- 文档更新。

示例注释方向：

```prisma
/// 用户状态。
/// 业务含义：控制账号是否允许登录。
/// 取值：active=启用，disabled=停用。
/// 设计原因：账号停用不删除用户，保留历史操作和员工绑定关系。
status String @default("active") @db.VarChar(32)
```

## 9. 前端 API 请求约定

所有 API 请求都通过 `src/services/adminApiService.ts`。

不要在页面里直接写：

```ts
fetch("/api/xxx")
```

统一入口的好处：

- 自动注入 JWT。
- 统一处理 401。
- 统一维护 API 类型。
- 方便后续替换后端域名。

## 10. ResourceTable 开发约定

列表页优先使用 `ResourceTable.vue`。

基本结构：

```vue
<ResourceTable
  title="用户列表"
  subtitle="登录账号、角色、员工档案和组织归属集中管理"
  :columns="columns"
  :data="users"
  row-key="id"
/>
```

如果需要标题右侧按钮：

```vue
<template #actions>
  <n-button type="primary">新增用户</n-button>
</template>
```

如果需要标题下方自定义内容：

```vue
<template #toolbar-extra>
  <n-tag>客户健康分已同步</n-tag>
</template>
```

不要在页面里重复实现分页、列设置和搜索，除非组件能力确实不满足。

## 11. 抽屉开发约定

业务抽屉优先使用 `useResponsiveDrawer`。

原因：

- 桌面端右侧抽屉体验好。
- 手机端右侧抽屉容易溢出，应自动切换为底部或全屏抽屉。
- 页脚按钮需要固定，避免长表单滚动后找不到保存按钮。

新增抽屉时要检查：

- 标题是否清楚。
- 必填项是否标识。
- 保存按钮是否固定在 footer。
- 手机端是否可完整操作。

## 12. 权限开发约定

新增页面或按钮时，需要同时考虑：

- 是否需要菜单资源。
- 是否需要功能资源。
- 哪些角色默认拥有权限。
- 未授权用户是否应该隐藏入口还是显示禁用状态。

菜单资源控制页面入口，功能资源控制页面内按钮和 API。

## 13. 树形组件开发约定

组织树、菜单资源树、角色授权资源树等业务树统一使用
`src/components/treeOptionLeafState.ts` 规范化节点状态。

构造 Naive UI `TreeOption` 时遵循以下规则：

- 节点存在真实下级数据时，保留 `children` 并设置 `isLeaf: false`。
- 节点没有下级数据时，设置 `isLeaf: true`，同时把 `children` 设为 `undefined`。
- 不要把空数组 `children: []` 直接传入树组件，避免末级节点出现无意义的展开/收起图标。
- 新增业务树时复用 `normalizeTreeOptionLeafState`，不要在页面内重复判断。

示例：

```ts
const children = record.children?.map(toTreeOption) ?? [];

return normalizeTreeOptionLeafState({
  key: record.id,
  label: record.name,
  children,
});
```

## 14. 常见问题

### 端口访问不了

检查端口：

```bash
lsof -i :5188
lsof -i :5190
```

如果旧进程占用端口，停止后重新执行：

```bash
npm run dev
```

### 数据没有变化

确认是否连接到 Docker MySQL：

```text
mysql://admin_bloom:admin_bloom_password@127.0.0.1:3307/admin_bloom
```

重新写入种子数据（仅限本地演示库）：

```bash
ADMIN_ALLOW_DESTRUCTIVE_SEED=true npm run db:seed
```

### 新菜单不显示

检查：

1. `system_resources.visible` 是否为 true。
2. `system_resources.enabled` 是否为 true。
3. 是否是 `DIRECTORY` 或 `MENU`。
4. `MENU` 是否有 `routePath` 和 `componentKey`。
5. 当前用户角色是否已授权该资源。

### 动态路由访问空白

检查 `componentKey` 是否在 `src/app/dynamicResources.ts` 白名单中。

## 15. 提交前检查

至少执行：

```bash
npm run typecheck:web
npm run typecheck:api
npm run test:unit
npm run test:api
npm run test:migrations
npm run test:seed
npm run verify:release
```

如果改了全局样式、布局样式或组件库相关样式，还需要在浏览器检查桌面和窄屏视口，重点看：

- 是否横向溢出。
- 操作列是否压缩。
- 抽屉是否可滚动且 footer 固定。
- 按钮、开关、输入框尺寸是否正常。
- 是否有大面积无意义空白。
