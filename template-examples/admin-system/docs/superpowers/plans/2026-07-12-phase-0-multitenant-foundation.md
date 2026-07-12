# 阶段 0：完整多租户基础 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把当前单租户 Admin Bloom 模板升级为可运行、可切换、全链路隔离的多租户基础平台，并建立后续工作空间、数据中心、页面生成器和权限编译器共同依赖的 TenantContext。

**Architecture:** 全局 `User` 只表示自然人账号，`TenantMembership` 表示账号加入租户，角色通过成员关系授权，`Employee` 在租户内与成员一对一绑定。JWT 固化当前 `tenantId` 和 `membershipId`，所有租户业务请求必须经过 `JwtAuthGuard` 构造不可缺省的 `TenantContext`；业务服务只能通过 `TenantPrismaService.forTenant(context)` 访问租户表。首期使用 MySQL 共享库共享表，所有唯一约束、缓存键和运行记录包含租户维度。

**Tech Stack:** Vue 3、TypeScript、Naive UI、Axios、NestJS 11、Prisma 7、MySQL 8.4、Vitest、Supertest、Playwright、Docker Compose。

---

## 0. 实施范围和文件结构

本计划只实现主蓝图的阶段 0，不实现数据中心、Page Schema、权限编译器、工作流、插件或代码生成器。

完整产品边界、领域模型和后续阶段以 `docs/superpowers/specs/2026-07-12-configurable-admin-platform-blueprint-design.md` 为准。本计划只把其中的多租户控制面、租户数据隔离、租户会话和基础环境能力落成一个可独立验收的增量。

### 新增后端文件

- `backend/src/common/tenant/tenant-context.ts`：TenantContext 类型、状态常量和断言。
- `backend/src/common/tenant/tenant-context.spec.ts`：租户上下文纯逻辑测试。
- `backend/src/common/tenant/current-tenant.decorator.ts`：Controller 参数装饰器。
- `backend/src/common/tenant/tenant-log-context.interceptor.ts`：把租户、成员和 traceId 注入结构化日志。
- `backend/src/common/tenant/tenant-log-context.interceptor.spec.ts`：日志上下文不泄露凭据测试。
- `backend/src/database/tenant-query-scope.ts`：Prisma 操作的租户条件注入纯函数。
- `backend/src/database/tenant-query-scope.spec.ts`：读写、批量和越权条件测试。
- `backend/src/database/tenant-prisma.service.ts`：创建租户限定 Prisma Client。
- `backend/src/modules/tenants/tenants.module.ts`：租户模块。
- `backend/src/modules/tenants/tenants.controller.ts`：当前租户和工作空间基础接口。
- `backend/src/modules/tenants/tenants.service.ts`：租户成员、工作空间和环境查询。
- `backend/src/modules/tenants/tenant-secret.service.ts`：AES-256-GCM 密钥加解密。
- `backend/src/modules/tenants/tenant-secret.service.spec.ts`：密钥不落明文和篡改检测测试。
- `backend/src/modules/tenants/tenant-isolation.e2e-spec.ts`：真实 API 跨租户隔离测试。
- `backend/src/modules/accounts/account-directory.service.ts`：全局账号读写与租户成员绑定的唯一入口。
- `backend/src/modules/accounts/account-directory.service.spec.ts`：账号唯一性和跨租户成员边界测试。
- `backend/src/modules/accounts/accounts.module.ts`：封装并导出全局账号目录服务，避免租户业务模块自行注入原始 Prisma Client。

### 新增前端文件

- `src/components/TenantSwitcher.vue`：桌面与移动端共用租户切换组件。
- `src/components/tenantSwitcherState.ts`：无 UI 的租户切换状态逻辑。
- `src/components/tenantSwitcherState.spec.ts`：切换、回滚和默认租户测试。

### 新增数据库文件

- `prisma/migrations/20260712090000_tenant_control_plane/migration.sql`：租户控制面、新增可空租户字段和数据回填。
- `prisma/migrations/20260712100000_tenant_constraints/migration.sql`：非空、复合唯一索引、外键和旧授权结构收口。
- `scripts/verify-tenant-seed.ts`：执行双租户种子计数、管理员成员关系和订单集合隔离验收。

### 修改文件

- `prisma/schema.prisma`：Tenant、Membership、Workspace、Environment、Secret 和租户关系。
- `prisma/seed.ts`：生成两个租户和隔离的真实数据。
- `backend/src/config/env.ts`：增加加密主密钥配置。
- `backend/src/database/database.module.ts`：导出 `TenantPrismaService`。
- `backend/src/common/auth-token.ts`：JWT Claims 类型。
- `backend/src/common/auth.guard.ts`：校验成员和构造 TenantContext。
- `backend/src/modules/auth/auth.service.ts`：登录租户选择和切换。
- `backend/src/modules/auth/auth.controller.ts`：租户切换接口。
- `backend/src/modules/auth/auth.module.ts`：模块依赖。
- `backend/src/modules/admin/admin.controller.ts`：所有租户 API 显式传入 TenantContext。
- `backend/src/modules/admin/admin.service.ts`：租户查询迁移。
- `backend/src/modules/admin/admin.module.ts`：导入 AccountsModule 和租户数据库能力。
- `backend/src/app.module.ts`：注册 TenantsModule。
- `src/types/admin.ts`：TenantSummary、ActiveTenant、AuthUser 和 AuthPayload。
- `src/services/authSession.ts`：保存当前租户与可用租户。
- `src/services/adminApiService.ts`：租户切换 API 与认证会话请求。
- `src/layouts/AdminShell.vue`：顶部和移动菜单加入租户切换。
- `src/styles/global.css`：明确业务 class 的响应式样式。
- `.env.example`：生产必填加密主密钥。
- `README.md`、`docs/design.md`、`docs/development.md`、`docs/deployment.md`：同步多租户文档。

### 开始实施前的基线检查

在 Task 1 前先记录当前主干基线，避免把已有失败误判为多租户改造引入的回归：

```bash
cd /Users/yokry/yk-web-generator/template-examples/admin-system
npm run typecheck:api
npm run typecheck:web
npm run test:api
npm run test:unit
npm run build
```

Expected: 五条命令均以退出码 0 结束。如果已有失败，先把命令、测试名和错误输出记录到当前任务说明中并修复基线；不要在带失败基线的情况下开始数据库迁移。

## Task 1: 定义 TenantContext 和 JWT Claims 契约

**Files:**
- Create: `backend/src/common/tenant/tenant-context.ts`
- Create: `backend/src/common/tenant/tenant-context.spec.ts`
- Modify: `backend/src/common/auth-token.ts`

- [ ] **Step 1: 先写 TenantContext 失败测试**

```ts
import { describe, expect, it } from "vitest";
import { buildTenantContext } from "./tenant-context";

describe("buildTenantContext", () => {
  it("builds an immutable tenant context from verified membership data", () => {
    const context = buildTenantContext({
      tenantId: "tenant-admin-bloom",
      membershipId: "membership-admin",
      userId: "user-admin",
      workspaceId: "workspace-default",
    });

    expect(context).toEqual({
      tenantId: "tenant-admin-bloom",
      membershipId: "membership-admin",
      userId: "user-admin",
      workspaceId: "workspace-default",
    });
    expect(Object.isFrozen(context)).toBe(true);
  });

  it.each(["", "  ", undefined])("rejects missing tenant id: %s", (tenantId) => {
    expect(() =>
      buildTenantContext({
        tenantId,
        membershipId: "membership-admin",
        userId: "user-admin",
      }),
    ).toThrow("租户上下文不完整");
  });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `npm run test:api -- backend/src/common/tenant/tenant-context.spec.ts`

Expected: FAIL，提示 `Cannot find module './tenant-context'`。

- [ ] **Step 3: 实现不可缺省的 TenantContext**

```ts
export interface TenantContext {
  readonly tenantId: string;
  readonly membershipId: string;
  readonly userId: string;
  readonly workspaceId?: string;
}

export interface TenantJwtClaims {
  sub: string;
  tenantId: string;
  membershipId: string;
  sessionId: string;
}

export function buildTenantContext(input: {
  tenantId?: string;
  membershipId?: string;
  userId?: string;
  workspaceId?: string;
}): TenantContext {
  const tenantId = String(input.tenantId ?? "").trim();
  const membershipId = String(input.membershipId ?? "").trim();
  const userId = String(input.userId ?? "").trim();
  if (!tenantId || !membershipId || !userId) {
    throw new Error("租户上下文不完整");
  }

  return Object.freeze({
    tenantId,
    membershipId,
    userId,
    workspaceId: input.workspaceId?.trim() || undefined,
  });
}
```

将 `backend/src/common/auth-token.ts` 的泛型调用保留，并从 `tenant-context.ts` 统一导出 `TenantJwtClaims`，避免 AuthService 和 Guard 各自定义 Claims。

- [ ] **Step 4: 运行单测**

Run: `npm run test:api -- backend/src/common/tenant/tenant-context.spec.ts`

Expected: PASS，2 组测试全部通过。

- [ ] **Step 5: 提交**

```bash
git add template-examples/admin-system/backend/src/common
git commit -m "feat(admin-template): add tenant context contract"
```

## Task 2: 建立租户控制面 Prisma 模型

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260712090000_tenant_control_plane/migration.sql`
- Create: `prisma/migrations/20260712100000_tenant_constraints/migration.sql`

- [ ] **Step 1: 在 Prisma Schema 中加入控制面模型**

```prisma
/// 租户是业务数据的最高隔离边界。
/// code 用于域名、日志和运维识别；同一平台全局唯一，创建后不可修改。
model Tenant {
  id          String   @id @db.VarChar(64)
  code        String   @unique @db.VarChar(64)
  name        String   @db.VarChar(120)
  status      String   @default("active") @db.VarChar(32)
  planCode    String   @map("plan_code") @db.VarChar(64)
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")
  memberships TenantMembership[]
  membershipRoles MembershipRole[]
  workspaces  Workspace[]
  environments Environment[]
  secrets     TenantSecret[]
  sessions    Session[]
  loginAudits LoginAudit[]
  dashboardMetrics DashboardMetric[]
  dashboardTrendPoints DashboardTrendPoint[]
  dashboardQueueItems DashboardQueueItem[]
  orders      Order[]
  customers   Customer[]
  roles       Role[]
  resources   SystemResource[]
  roleResources RoleResource[]
  organizations Organization[]
  departments Department[]
  employees   Employee[]
  auditLogs   AuditLog[]
  adminSettings AdminSetting[]
  integrations Integration[]

  @@index([status], map: "idx_tenants_status")
  @@map("tenants")
}

/// 全局账号加入租户的成员关系。
/// 同一 user 在同一 tenant 中只能有一条成员记录；角色授权必须挂在成员而不是全局账号上。
model TenantMembership {
  id            String   @id @db.VarChar(64)
  tenantId      String   @map("tenant_id") @db.VarChar(64)
  userId        String   @map("user_id") @db.VarChar(64)
  primaryRoleId String?  @map("primary_role_id") @db.VarChar(64)
  status        String   @default("active") @db.VarChar(32)
  isDefault     Boolean  @default(false) @map("is_default")
  expiresAt     DateTime? @map("expires_at")
  createdAt     DateTime @default(now()) @map("created_at")
  updatedAt     DateTime @updatedAt @map("updated_at")
  tenant        Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  user          User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  primaryRole   Role?    @relation("MembershipPrimaryRole", fields: [primaryRoleId], references: [id], onDelete: SetNull)
  roleAssignments MembershipRole[]
  employee      Employee?
  sessions      Session[]

  @@unique([tenantId, userId], map: "uk_memberships_tenant_user")
  @@index([userId, status], map: "idx_memberships_user_status")
  @@index([tenantId, status], map: "idx_memberships_tenant_status")
  @@map("tenant_memberships")
}

/// 成员在当前租户内的多角色授权关系。
model MembershipRole {
  tenantId    String @map("tenant_id") @db.VarChar(64)
  membershipId String @map("membership_id") @db.VarChar(64)
  roleId       String @map("role_id") @db.VarChar(64)
  assignedAt   DateTime @default(now()) @map("assigned_at")
  tenant       Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  membership   TenantMembership @relation(fields: [membershipId], references: [id], onDelete: Cascade)
  role         Role @relation(fields: [roleId], references: [id], onDelete: Cascade)

  @@id([tenantId, membershipId, roleId])
  @@index([roleId], map: "idx_membership_roles_role_id")
  @@map("membership_roles")
}

/// 工作空间是租户内部的应用和团队协作边界，不承担跨租户隔离职责。
model Workspace {
  id        String   @id @db.VarChar(64)
  tenantId  String   @map("tenant_id") @db.VarChar(64)
  code      String   @db.VarChar(64)
  name      String   @db.VarChar(120)
  status    String   @default("active") @db.VarChar(32)
  isDefault Boolean  @default(false) @map("is_default")
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")
  tenant    Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  secrets   TenantSecret[]

  @@unique([tenantId, code], map: "uk_workspaces_tenant_code")
  @@index([tenantId, status], map: "idx_workspaces_tenant_status")
  @@map("workspaces")
}

/// 租户环境保存开发、测试和生产等发布目标的元数据。
model Environment {
  id        String   @id @db.VarChar(64)
  tenantId  String   @map("tenant_id") @db.VarChar(64)
  code      String   @db.VarChar(32)
  name      String   @db.VarChar(80)
  type      String   @db.VarChar(32)
  status    String   @default("active") @db.VarChar(32)
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")
  tenant    Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@unique([tenantId, code], map: "uk_environments_tenant_code")
  @@map("environments")
}

/// 租户密钥只保存 AES-256-GCM 密文、随机 IV 和认证标签，不保存明文。
model TenantSecret {
  id         String   @id @db.VarChar(64)
  tenantId   String   @map("tenant_id") @db.VarChar(64)
  environmentId String? @map("environment_id") @db.VarChar(64)
  key        String   @db.VarChar(120)
  cipherText Bytes    @map("cipher_text") @db.LongBlob
  iv         Bytes    @db.VarBinary(12)
  authTag    Bytes    @map("auth_tag") @db.VarBinary(16)
  keyVersion Int      @default(1) @map("key_version")
  createdAt  DateTime @default(now()) @map("created_at")
  updatedAt  DateTime @updatedAt @map("updated_at")
  tenant     Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  environment Environment? @relation(fields: [environmentId], references: [id], onDelete: Cascade)

  @@unique([tenantId, environmentId, key], map: "uk_tenant_secrets_scope_key")
  @@index([tenantId], map: "idx_tenant_secrets_tenant_id")
  @@map("tenant_secrets")
}
```

- [ ] **Step 2: 给租户业务模型增加 tenantId**

以下模型必须增加 `tenantId`、`tenant` 关系和 `@@index([tenantId])`：

`DashboardMetric`、`DashboardTrendPoint`、`DashboardQueueItem`、`Order`、`Customer`、`Role`、`SystemResource`、`RoleResource`、`Organization`、`Department`、`Employee`、`AuditLog`、`AdminSetting`、`Integration`。

同时补齐关系反向字段：

```prisma
// User
memberships TenantMembership[]

// Role
tenant                Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
primaryMemberships    TenantMembership[] @relation("MembershipPrimaryRole")
membershipAssignments MembershipRole[]

// TenantMembership
loginAudits LoginAudit[]

// Environment
secrets TenantSecret[]
```

`Session` 关联 `Tenant` 和 `TenantMembership`；`LoginAudit` 可选关联 `Tenant` 和 `TenantMembership`。运行 `prisma validate` 前不得遗漏任何反向关系。

额外收口以下租户唯一约束：

```prisma
// Role 新增稳定 code，角色名称和编码均在租户内唯一。
@@unique([tenantId, code], map: "uk_roles_tenant_code")
@@unique([tenantId, name], map: "uk_roles_tenant_name")

// Department 和 Employee 的业务编号唯一性包含 tenantId。
@@unique([tenantId, organizationId, code], map: "uk_departments_tenant_org_code")
@@unique([tenantId, organizationId, employeeNo], map: "uk_employees_tenant_org_no")

// AdminSetting 不能继续让所有租户共用 id=default。
key String @default("default") @db.VarChar(32)
@@unique([tenantId, key], map: "uk_admin_settings_tenant_key")
```

将全局唯一约束改为租户内唯一：

```prisma
// DashboardMetric
key String @db.VarChar(64)
@@unique([tenantId, key], map: "uk_dashboard_metrics_tenant_key")

// SystemResource
code String @db.VarChar(160)
path String @db.VarChar(512)
@@unique([tenantId, code], map: "uk_resources_tenant_code")
@@unique([tenantId, path], map: "uk_resources_tenant_path")

// Organization
code String @db.VarChar(32)
@@unique([tenantId, code], map: "uk_organizations_tenant_code")

// Employee：用 membershipId 物理表达“tenant + user”一对一绑定。
membershipId String? @unique @map("membership_id") @db.VarChar(64)
membership TenantMembership? @relation(fields: [membershipId], references: [id], onDelete: SetNull)
```

`User` 保持全局账号，不增加 `tenantId`。`LoginVerificationCode` 保持登录前全局能力。`LoginAudit` 增加可空 `tenantId` 和 `membershipId`，因为失败登录可能尚未确定租户。`Session` 增加必填 `tenantId`、`membershipId` 和对应关系。

- [ ] **Step 3: 编写第一段数据迁移**

`20260712090000_tenant_control_plane/migration.sql` 必须包含详细中文注释并按以下顺序执行：

```sql
-- 1. 创建 tenants、tenant_memberships、membership_roles、workspaces、environments、tenant_secrets。
-- 2. 创建默认租户 tenant-admin-bloom，承接升级前的全部单租户数据。
-- 3. 为所有租户业务表增加可空 tenant_id；LoginAudit 增加可空 membership_id；Session 增加可空 membership_id。
-- 4. 把旧数据 tenant_id 回填为 tenant-admin-bloom。
-- 5. 为每个现有用户创建默认成员 membership-<user_id>。
-- 6. 把 user_roles 复制到 membership_roles，把 users.role_id 回填到 tenant_memberships.primary_role_id。
-- 7. 把 employees.user_id 转换为 employees.membership_id。
-- 8. 为默认租户创建 default 工作空间和 development/testing/production 环境。
```

禁止先添加 `NOT NULL` 再回填，否则现有数据迁移会失败。

- [ ] **Step 4: 编写约束收口迁移**

`20260712100000_tenant_constraints/migration.sql` 按以下顺序：

```sql
-- 1. 检查所有租户表不存在 tenant_id IS NULL；存在时 SIGNAL SQLSTATE '45000' 阻止迁移。
-- 2. tenant_id 改为 NOT NULL，添加租户外键和索引。
-- 3. 删除原全局唯一索引，创建带 tenant_id 的复合唯一索引。
-- 4. Session 的 tenant_id、membership_id 改为 NOT NULL。
-- 5. Employee 删除 user_id 关系，membership_id 设为唯一可空关系。
-- 6. 删除 user_roles 和 users.role_id；认证逻辑只使用 membership_roles 与 primary_role_id。
```

MySQL DDL 会隐式提交，两个迁移文件都必须在注释中写明失败后的人工恢复步骤，不能宣称整个文件可事务回滚。

- [ ] **Step 5: 生成 Prisma Client 并检查迁移**

Run:

```bash
npm run db:generate
npx prisma validate
npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script > /tmp/admin-bloom-final-schema.sql
```

Expected: Prisma schema valid；生成 SQL 包含所有 tenant 外键和复合唯一索引。

- [ ] **Step 6: 提交**

```bash
git add template-examples/admin-system/prisma
git commit -m "feat(admin-template): add tenant database foundation"
```

## Task 3: 把种子数据改为两个真实隔离租户

**Files:**
- Modify: `prisma/seed.ts`
- Modify: `backend/data/admin-data.json` only if static fixture fields require tenant-neutral source data
- Create: `scripts/verify-tenant-seed.ts`

- [ ] **Step 1: 抽取租户种子上下文**

```ts
interface TenantSeedContext {
  tenantId: string;
  tenantCode: string;
  idPrefix: string;
  organizationCode: string;
  orderPrefix: string;
}

const tenantFixtures: TenantSeedContext[] = [
  {
    tenantId: "tenant-admin-bloom",
    tenantCode: "admin-bloom",
    idPrefix: "ab",
    organizationCode: "101",
    orderPrefix: "AB",
  },
  {
    tenantId: "tenant-northwind",
    tenantCode: "northwind",
    idPrefix: "nw",
    organizationCode: "201",
    orderPrefix: "NW",
  },
];
```

- [ ] **Step 2: 让每个 seed 函数显式接收上下文**

把 `seedDashboard`、`seedOrdersAndCustomers`、`seedRoles`、`seedSystemResources`、`seedUsers`、`seedOrganizationTree`、`seedAuditSettingsAndIntegrations` 修改为：

```ts
async function seedOrdersAndCustomers(context: TenantSeedContext) {
  await prisma.order.createMany({
    data: buildOrders(context).map((order) => ({
      ...order,
      tenantId: context.tenantId,
      id: `${context.orderPrefix}-${order.id}`,
    })),
  });
}
```

所有 ID、资源 path、组织 code、订单编号和角色 ID 使用租户前缀，确保测试既能验证 `tenant_id`，也能从页面直观看出当前数据属于哪个租户。

- [ ] **Step 3: 创建成员和租户角色**

默认演示账号加入两个租户，其他账号只加入一个租户：

```ts
await prisma.tenantMembership.createMany({
  data: [
    {
      id: "membership-admin-ab",
      tenantId: "tenant-admin-bloom",
      userId: "user-admin",
      primaryRoleId: "ab-role-owner",
      status: "active",
      isDefault: true,
    },
    {
      id: "membership-admin-nw",
      tenantId: "tenant-northwind",
      userId: "user-admin",
      primaryRoleId: "nw-role-owner",
      status: "active",
      isDefault: false,
    },
  ],
});
```

- [ ] **Step 4: 重建数据库并验证计数**

Run:

```bash
npm run db:setup
npx tsx --tsconfig tsconfig.backend.json scripts/verify-tenant-seed.ts
```

新增 `scripts/verify-tenant-seed.ts`，使用原始 Prisma Client 仅执行种子验收：分别按 `tenant-admin-bloom` 和 `tenant-northwind` 统计组织、角色、资源、订单、客户、设置和管理员 membership；任一计数为 0、管理员缺少任一 membership，或两个租户订单 ID 有交集时以退出码 1 失败。

```ts
import { PrismaClient } from "../backend/generated/prisma/client";
import { createPrismaAdapter } from "../backend/src/database/prisma-adapter";

const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
const tenantIds = ["tenant-admin-bloom", "tenant-northwind"] as const;

try {
  const orderSets = new Map<string, Set<string>>();
  for (const tenantId of tenantIds) {
    const [organizations, roles, resources, orders, customers, settings, memberships] =
      await Promise.all([
        prisma.organization.count({ where: { tenantId } }),
        prisma.role.count({ where: { tenantId } }),
        prisma.systemResource.count({ where: { tenantId } }),
        prisma.order.findMany({ where: { tenantId }, select: { id: true } }),
        prisma.customer.count({ where: { tenantId } }),
        prisma.adminSetting.count({ where: { tenantId } }),
        prisma.tenantMembership.count({ where: { tenantId, userId: "user-admin" } }),
      ]);
    const counts = { organizations, roles, resources, orders: orders.length, customers, settings, memberships };
    if (Object.values(counts).some((count) => count === 0)) {
      throw new Error(`${tenantId} seed is incomplete: ${JSON.stringify(counts)}`);
    }
    orderSets.set(tenantId, new Set(orders.map(({ id }) => id)));
    console.log(tenantId, counts);
  }

  const overlap = [...orderSets.get(tenantIds[0])!].filter((id) => orderSets.get(tenantIds[1])!.has(id));
  if (overlap.length) throw new Error(`Cross-tenant order ids found: ${overlap.join(",")}`);
  console.log("Tenant seed isolation verified");
} finally {
  await prisma.$disconnect();
}
```

Expected: 输出两个租户各模型计数和 `Tenant seed isolation verified`，退出码为 0。

- [ ] **Step 5: 提交**

```bash
git add template-examples/admin-system/prisma/seed.ts template-examples/admin-system/backend/data/admin-data.json template-examples/admin-system/scripts/verify-tenant-seed.ts
git commit -m "test(admin-template): seed two isolated tenants"
```

## Task 4: 建立 TenantPrismaService 强制数据隔离

**Files:**
- Create: `backend/src/database/tenant-query-scope.ts`
- Create: `backend/src/database/tenant-query-scope.spec.ts`
- Create: `backend/src/database/tenant-prisma.service.ts`
- Modify: `backend/src/database/database.module.ts`

- [ ] **Step 1: 写租户条件注入失败测试**

```ts
import { describe, expect, it } from "vitest";
import { scopeTenantOperation } from "./tenant-query-scope";

describe("scopeTenantOperation", () => {
  it("injects tenant id into reads without trusting caller input", () => {
    expect(
      scopeTenantOperation("Order", "findMany", { where: { status: "pending" } }, "tenant-a"),
    ).toEqual({ where: { status: "pending", tenantId: "tenant-a" } });
  });

  it("overrides a forged tenant id", () => {
    expect(
      scopeTenantOperation("Customer", "findMany", { where: { tenantId: "tenant-b" } }, "tenant-a"),
    ).toEqual({ where: { tenantId: "tenant-a" } });
  });

  it("injects tenant id into createMany rows", () => {
    expect(
      scopeTenantOperation("Order", "createMany", { data: [{ id: "1" }, { id: "2" }] }, "tenant-a"),
    ).toEqual({ data: [{ id: "1", tenantId: "tenant-a" }, { id: "2", tenantId: "tenant-a" }] });
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:api -- backend/src/database/tenant-query-scope.spec.ts`

Expected: FAIL，缺少实现模块。

- [ ] **Step 3: 实现租户操作作用域**

```ts
const TENANT_MODELS = new Set([
  "DashboardMetric", "DashboardTrendPoint", "DashboardQueueItem",
  "Order", "Customer", "Role", "SystemResource", "RoleResource",
  "Organization", "Department", "Employee", "AuditLog",
  "AdminSetting", "Integration", "TenantMembership", "MembershipRole",
  "Workspace", "Environment", "TenantSecret",
]);

const WHERE_OPERATIONS = new Set([
  "findMany", "findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow",
  "update", "updateMany", "delete", "deleteMany", "count", "aggregate", "groupBy", "upsert",
]);

const UPDATE_OPERATIONS = new Set(["update", "updateMany"]);

export function scopeTenantOperation(
  model: string,
  operation: string,
  originalArgs: Record<string, any>,
  tenantId: string,
) {
  if (!TENANT_MODELS.has(model)) return originalArgs;
  const args = structuredClone(originalArgs ?? {});

  // 嵌套 create/upsert/connectOrCreate 不经过独立模型 query hook，容易漏注入 tenantId。
  // 租户写入必须拆成显式事务中的平铺操作。
  assertNoNestedTenantWrites(args);

  if (operation === "create") {
    args.data = { ...(args.data ?? {}), tenantId };
  } else if (operation === "upsert") {
    args.create = { ...(args.create ?? {}), tenantId };
    args.update = { ...(args.update ?? {}) };
    delete args.update.tenantId;
  } else if (operation === "createMany") {
    const dataWasArray = Array.isArray(args.data);
    const rows = dataWasArray ? args.data : [args.data];
    const scopedRows = rows.map((row: Record<string, unknown>) => ({ ...row, tenantId }));
    args.data = dataWasArray ? scopedRows : scopedRows[0];
  }

  if (WHERE_OPERATIONS.has(operation)) {
    args.where = { ...(args.where ?? {}), tenantId };
  }

  if (UPDATE_OPERATIONS.has(operation) && args.data && typeof args.data === "object") {
    delete args.data.tenantId;
  }

  const supported = new Set([...WHERE_OPERATIONS, "create", "createMany"]);
  if (!supported.has(operation)) {
    throw new Error(`租户模型 ${model} 不支持未审计操作 ${operation}`);
  }
  return args;
}
```

`assertNoNestedTenantWrites` 递归检查 `create`、`createMany`、`upsert`、`connectOrCreate` 关系键；发现后抛出“租户模型禁止嵌套写入，请使用显式事务”。测试必须额外覆盖 `findUniqueOrThrow`、`upsert`、单对象 `createMany`、更新时移除伪造 tenantId、嵌套写入拒绝，以及未知操作直接失败。

- [ ] **Step 4: 用 Prisma Extension 创建租户 Client**

```ts
@Injectable()
export class TenantPrismaService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  forTenant(context: TenantContext) {
    return this.prisma.$extends({
      name: `tenant-${context.tenantId}`,
      query: {
        $allModels: {
          $allOperations: async ({ model, operation, args, query }) =>
            query(scopeTenantOperation(model, operation, args as Record<string, any>, context.tenantId) as never),
        },
      },
    });
  }
}
```

禁止把原始 `PrismaService` 注入租户业务模块。原始 Client 只保留给 Auth、Health、租户控制面和平台运维模块。

Prisma Extension 的模型 query hook 不会自动约束 `$queryRaw`、`$executeRaw`、`$queryRawUnsafe` 和 `$executeRawUnsafe`。阶段 0 禁止租户业务模块调用这四类 API；确需 SQL 时必须新增一个只接受 `TenantContext`、强制绑定 tenantId 参数并有隔离测试的专用 repository，不能直接暴露原始方法。

- [ ] **Step 5: 导出服务并运行测试**

`DatabaseModule` providers/exports 同时加入 `TenantPrismaService`。

Run: `npm run test:api -- backend/src/database/tenant-query-scope.spec.ts`

Expected: PASS，读、写、伪造 tenantId、批量和 update 不可修改 tenantId 的测试全部通过。

- [ ] **Step 6: 提交**

```bash
git add template-examples/admin-system/backend/src/database
git commit -m "feat(admin-template): enforce tenant scoped prisma access"
```

## Task 5: 改造认证、会话和租户切换

**Files:**
- Modify: `backend/src/common/auth.guard.ts`
- Modify: `backend/src/modules/auth/auth.service.ts`
- Modify: `backend/src/modules/auth/auth.controller.ts`
- Modify: `backend/src/modules/auth/auth.module.ts`
- Create: `backend/src/modules/auth/auth.service.spec.ts`

- [ ] **Step 1: 写登录与切换租户测试**

测试至少覆盖：

```ts
it("returns default membership and available tenants after login", async () => {
  const payload = await service.login("admin@example.com", "AdminBloom@2026");
  expect(payload.user.activeTenant.id).toBe("tenant-admin-bloom");
  expect(payload.user.availableTenants).toHaveLength(2);
});

it("rejects switching to a tenant without active membership", async () => {
  await expect(service.switchTenant("user-operator", "tenant-northwind"))
    .rejects.toThrow("无权进入该租户");
});
```

- [ ] **Step 2: 修改登录查询**

登录只按全局 `User` 校验账号和密码，然后读取有效 memberships：

```ts
const memberships = await this.prisma.tenantMembership.findMany({
  where: {
    userId: user.id,
    status: "active",
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  },
  include: { tenant: true, primaryRole: true },
  orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
});
if (!memberships.length) throw new UnauthorizedException("账号未加入可用租户");
```

- [ ] **Step 3: JWT 固化当前租户**

```ts
const accessToken = await this.jwtService.signAsync({
  sub: user.id,
  tenantId: membership.tenantId,
  membershipId: membership.id,
  sessionId,
} satisfies TenantJwtClaims);
```

Session 同时保存 tenantId 和 membershipId。返回的 `AuthUser` 包含：

```ts
{
  id, email, phone, name, role, permissions,
  activeTenant: { id, code, name, planCode },
  availableTenants: memberships.map(({ tenant }) => ({ id, code, name, planCode })),
}
```

- [ ] **Step 4: 新增切换接口**

```ts
@Post("switch-tenant")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
switchTenant(@Req() request: RequestWithUser, @Body("tenantId") tenantId: string) {
  return this.authService.switchTenant(request.user!.id, tenantId);
}
```

切换成功创建新 Session/JWT，旧 JWT 仍可在到期前访问原租户；如果需要强制单会话，后续另设会话撤销策略，不在本阶段引入。

- [ ] **Step 5: Guard 重新校验 Membership**

`AuthenticatedUser` 增加 `tenant: TenantContext`。Guard 根据 JWT Claims 查询 `tenantMembership`，必须同时匹配 `membershipId`、`tenantId`、`userId`、成员状态、租户状态和有效期，再构建 TenantContext。

```ts
request.user = {
  id: user.id,
  email: user.email,
  name: user.name,
  roleId: membership.primaryRoleId ?? undefined,
  permissions,
  tenant: buildTenantContext({
    tenantId: membership.tenantId,
    membershipId: membership.id,
    userId: user.id,
    workspaceId: membership.tenant.workspaces[0]?.id,
  }),
};
```

`AuthenticatedUser.roleId` 改为可选字段。Guard 同时查询并校验 `sessionId`：Session 必须未过期，并且它的 userId、tenantId、membershipId 与 JWT 完全一致；任一不一致都返回 401。

- [ ] **Step 6: 运行认证测试**

Run: `npm run test:api -- backend/src/modules/auth/auth.service.spec.ts backend/src/common/auth-token.spec.ts`

Expected: PASS；无 membership、停用租户、过期 membership 和非法切换均返回 401。

- [ ] **Step 7: 提交**

```bash
git add template-examples/admin-system/backend/src/common template-examples/admin-system/backend/src/modules/auth
git commit -m "feat(admin-template): add tenant aware authentication"
```

## Task 6: 增加 Controller TenantContext 参数装饰器

**Files:**
- Create: `backend/src/common/tenant/current-tenant.decorator.ts`
- Create: `backend/src/common/tenant/current-tenant.decorator.spec.ts`

- [ ] **Step 1: 写参数提取测试**

测试装饰器内部纯函数：

```ts
expect(readTenantContext({ user: { tenant: context } } as RequestWithUser)).toBe(context);
expect(() => readTenantContext({} as RequestWithUser)).toThrow("缺少租户上下文");
```

- [ ] **Step 2: 实现装饰器**

```ts
export function readTenantContext(request: RequestWithUser): TenantContext {
  if (!request.user?.tenant) throw new UnauthorizedException("缺少租户上下文");
  return request.user.tenant;
}

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    readTenantContext(context.switchToHttp().getRequest<RequestWithUser>()),
);
```

- [ ] **Step 3: 固化后续 Controller 迁移规则**

后续 Task 7、8、9 在迁移每组业务方法时，同步修改对应 Controller；只要调用租户业务服务，都显式传入：

```ts
orders(@CurrentTenant() tenant: TenantContext) {
  return this.adminService.orders(tenant);
}

createOrder(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
  return this.adminService.createOrder(tenant, body);
}
```

删除 `currentUserId?: string` 这种可选上下文传递方式。用户 ID 从 `tenant.userId` 读取。

- [ ] **Step 4: 类型检查**

Run: `npm run typecheck:api`

Expected: PASS。此任务只增加可复用契约，不提交会让主干类型检查失败的半成品 Controller 改造。

- [ ] **Step 5: 提交 Controller 契约**

```bash
git add template-examples/admin-system/backend/src/common/tenant
git commit -m "feat(admin-template): add current tenant decorator"
```

## Task 7: 迁移工作台、订单、客户、设置与集成数据

**Files:**
- Modify: `backend/src/modules/admin/admin.controller.ts`
- Modify: `backend/src/modules/admin/admin.service.ts`
- Create: `backend/src/modules/admin/admin-tenant-data.spec.ts`

- [ ] **Step 1: 写跨租户服务测试**

为 `dashboardOverview`、`orders`、`customers`、`settings` 各写一组：tenant A 只能返回 A 数据，tenant B 只能返回 B 数据。

- [ ] **Step 2: 注入 TenantPrismaService**

```ts
constructor(
  @Inject(TenantPrismaService) private readonly tenantDb: TenantPrismaService,
) {}
```

本任务涉及的所有模型改用：

```ts
const db = this.tenantDb.forTenant(tenant);
return db.order.findMany({ orderBy: { createdOn: "desc" } });
```

- [ ] **Step 3: 逐个迁移方法**

迁移以下方法及其私有辅助方法：

- `dashboardOverview`
- `orders`
- `createOrder`
- `updateOrderStatus`
- `approveOrders`
- `customers`
- `settings`
- `updateSettings`
- `resetSettings`

所有更新和删除先通过租户 Client 查询，不允许仅按外部传入 ID 使用原始 Prisma Client。

同步修改上述方法对应的 `AdminController` 入口，使用 `@CurrentTenant() tenant: TenantContext` 并把 tenant 作为第一个 service 参数；迁移一个入口就完成其 service 和测试，不保留 Controller/Service 签名不一致的中间提交。

- [ ] **Step 4: 审计写入当前租户与当前演员**

把：

```ts
private async appendAudit(action: string, target: string, actor = "林夏")
```

替换为：

```ts
private async appendActivity(tenant: TenantContext, action: string, target: string) {
  const db = this.tenantDb.forTenant(tenant);
  await db.auditLog.create({
    data: {
      id: `audit-${Date.now()}-${randomUUID().slice(0, 8)}`,
      actor: tenant.userId,
      action,
      target,
      time: new Date().toISOString(),
    },
  });
}
```

- [ ] **Step 5: 运行测试**

Run: `npm run test:api -- backend/src/modules/admin/admin-tenant-data.spec.ts`

Expected: PASS，A/B 数据集合无交集，伪造 B 的订单 ID 在 A 上下文返回 404。

- [ ] **Step 6: 提交**

```bash
git add template-examples/admin-system/backend/src/modules/admin
git commit -m "feat(admin-template): isolate operational data by tenant"
```

## Task 8: 迁移角色、资源、用户成员授权

**Files:**
- Modify: `backend/src/modules/admin/admin.controller.ts`
- Modify: `backend/src/modules/admin/admin.service.ts`
- Modify: `backend/src/modules/admin/admin.module.ts`
- Create: `backend/src/modules/admin/admin-tenant-access.spec.ts`
- Create: `backend/src/modules/accounts/account-directory.service.ts`
- Create: `backend/src/modules/accounts/account-directory.service.spec.ts`
- Create: `backend/src/modules/accounts/accounts.module.ts`

- [ ] **Step 1: 写角色与资源隔离测试**

覆盖：

- tenant A 角色不能授予 tenant B 资源。
- tenant A 管理员不能修改 tenant B membership。
- 相同资源 code 可以在两个租户分别存在。
- runtime resources 只来自当前 membership 的角色。

- [ ] **Step 2: 把 UserRole 逻辑迁移为 MembershipRole**

`updateUserRoles` 改为接收 `membershipId` 或从目标 userId + 当前 tenantId 查 membership。事务内：

```ts
const targetMembership = await db.tenantMembership.findFirst({
  where: { tenantId: tenant.tenantId, userId: targetUserId },
});
if (!targetMembership) throw new NotFoundException("租户成员不存在");

await db.membershipRole.deleteMany({ where: { membershipId: targetMembership.id } });
await db.membershipRole.createMany({
  data: roleIds.map((roleId) => ({ membershipId: targetMembership.id, roleId })),
});
```

创建前必须确认所有 `roleIds` 均属于当前 tenant。

- [ ] **Step 3: 迁移访问控制方法**

先创建 `AccountDirectoryService`，它是租户业务代码访问全局 `User` 的唯一入口：

```ts
@Injectable()
export class AccountDirectoryService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async getAccountForMembership(tenant: TenantContext, userId: string) {
    const membership = await this.prisma.tenantMembership.findFirst({
      where: { tenantId: tenant.tenantId, userId },
      include: { user: true },
    });
    if (!membership) throw new NotFoundException("租户成员不存在");
    return { membership, account: membership.user };
  }
}
```

`AccountsModule` 导入 `DatabaseModule`、提供并导出 `AccountDirectoryService`；`AdminModule` 导入 `AccountsModule`。禁止把该服务声明成全局 provider，以便模块依赖保持可见、可测试。

账号创建、全局邮箱/手机号唯一校验、密码重置和账号基础信息修改都封装在该服务中；每个入口必须先验证目标 user 在当前 tenant 有 membership。

然后迁移以下 `AdminService` 方法：

迁移：

- `accessControl`
- `systemResources`
- `runtimeResources`
- `createSystemResource`
- `updateSystemResource`
- `deleteSystemResource`
- `updateRoleResources`
- `createRole`
- `updateRolePermissions`
- `copyRole`
- `updateRoleStatus`
- `disableRoles`
- `createUser`
- `updateUser`
- `deleteUser`
- `resetUserPassword`
- `updateUserRoles`
- `updateUserStatus`
- `userEmployeeOptions`

全局 `User` 的邮箱、手机和密码更新调用 `AccountDirectoryService`；membership、角色、资源和员工绑定使用 tenant Client。需要原子修改全局账号与成员关系时，由 `AccountDirectoryService` 提供一个明确命名的事务方法，并在每个 membership where 中显式携带 tenantId。`AdminService` 不允许直接注入原始 `PrismaService`。

同步迁移这些方法对应的 `AdminController` 入口，使用 `@CurrentTenant()` 传入 tenant；账号授权请求体只携带目标 userId/roleIds，不接收客户端 tenantId。

- [ ] **Step 4: 角色成员数改为实时 membership 统计**

不再使用全局 User 数量。角色成员数为当前租户有效 membership roles 的去重计数。

- [ ] **Step 5: 运行测试和类型检查**

Run:

```bash
npm run test:api -- backend/src/modules/admin/admin-tenant-access.spec.ts
npm run typecheck:api
```

Expected: PASS；旧 `UserRole`、`user.roleId` 和跨租户资源引用不再出现在业务代码。

- [ ] **Step 6: 提交**

```bash
git add template-examples/admin-system/backend/src/modules/admin template-examples/admin-system/backend/src/modules/accounts
git commit -m "feat(admin-template): scope access control to memberships"
```

## Task 9: 迁移组织、部门与员工

**Files:**
- Modify: `backend/src/modules/admin/admin.controller.ts`
- Modify: `backend/src/modules/admin/admin.service.ts`
- Create: `backend/src/modules/admin/admin-tenant-organization.spec.ts`

- [ ] **Step 1: 写组织隔离测试**

覆盖：

- 两个租户可以拥有相同组织 code。
- tenant A 无法通过 tenant B 的 organizationId 查询树。
- tenant A 无法在 tenant B 组织下新增部门或员工。
- 员工只能绑定当前租户的 membership。

- [ ] **Step 2: 迁移组织作用域辅助方法**

把 `getCurrentEmployee`、`getOrganizationInCurrentScope`、`getDepartmentInCurrentScope`、`getEmployeeInCurrentScope` 改为必收 TenantContext，并全部使用 tenant Client。

```ts
private async getCurrentEmployee(tenant: TenantContext) {
  const db = this.tenantDb.forTenant(tenant);
  const employee = await db.employee.findUnique({
    where: { membershipId: tenant.membershipId },
  });
  if (!employee) throw new ForbiddenException("当前租户成员未绑定员工档案");
  return employee;
}
```

- [ ] **Step 3: 迁移组织写入方法**

迁移：

- `organizationTree`
- `createOrganization`
- `updateOrganization`
- `createDepartment`
- `updateDepartment`
- `createEmployee`
- `updateEmployee`

路径和同级名称检查必须发生在当前租户内。组织 code 唯一错误消息改为“当前租户内组织编码已存在”。

- [ ] **Step 4: 运行测试**

Run: `npm run test:api -- backend/src/modules/admin/admin-tenant-organization.spec.ts`

Expected: PASS，跨租户 ID 返回 404/403，不泄露目标对象名称或存在性。

- [ ] **Step 5: 提交**

```bash
git add template-examples/admin-system/backend/src/modules/admin
git commit -m "feat(admin-template): isolate organization data by tenant"
```

## Task 10: 增加租户日志上下文和稳定错误追踪

**Files:**
- Create: `backend/src/common/tenant/tenant-log-context.interceptor.ts`
- Create: `backend/src/common/tenant/tenant-log-context.interceptor.spec.ts`
- Modify: `backend/src/common/api-exception.filter.ts`
- Modify: `backend/src/app.module.ts`

- [ ] **Step 1: 先写日志上下文测试**

```ts
it("includes tenant identifiers without copying credentials", () => {
  const context = buildTenantLogContext({
    id: "trace-1",
    user: {
      id: "user-1",
      tenant: {
        tenantId: "tenant-a",
        membershipId: "membership-a",
        userId: "user-1",
      },
    },
  } as RequestWithUser & { id: string });

  expect(context).toEqual({
    traceId: "trace-1",
    tenantId: "tenant-a",
    membershipId: "membership-a",
    userId: "user-1",
  });
  expect(JSON.stringify(context)).not.toMatch(/password|secret|token/i);
});
```

- [ ] **Step 2: 实现日志拦截器**

```ts
export function buildTenantLogContext(
  request: RequestWithUser & { id?: string },
) {
  return {
    traceId: request.id,
    tenantId: request.user?.tenant?.tenantId,
    membershipId: request.user?.tenant?.membershipId,
    userId: request.user?.id,
  };
}

@Injectable()
export class TenantLogContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<
      RequestWithUser & { id?: string; log?: { assign(value: object): void } }
    >();
    request.log?.assign(buildTenantLogContext(request));
    return next.handle();
  }
}
```

用 `APP_INTERCEPTOR` 全局注册。拦截器在 Guard 完成后运行，因此能读取已经验证的 TenantContext。

- [ ] **Step 3: 统一错误响应 traceId**

`ApiExceptionFilter` 同时获取 Request，使用 Nest `Logger` 记录未知异常；删除 `console.error`。响应格式固定为：

```ts
response.status(status).json({
  error: {
    message: status === HttpStatus.INTERNAL_SERVER_ERROR ? "服务端处理失败" : message,
    traceId: request.id,
  },
});
```

日志可记录错误堆栈、tenantId、membershipId 和 traceId，但不能记录 Authorization、密码、短信验证码和租户密钥。

- [ ] **Step 4: 运行测试**

Run: `npm run test:api -- backend/src/common/tenant/tenant-log-context.interceptor.spec.ts`

Expected: PASS，日志上下文字段稳定且没有敏感信息。

- [ ] **Step 5: 提交**

```bash
git add template-examples/admin-system/backend/src/common template-examples/admin-system/backend/src/app.module.ts
git commit -m "feat(admin-template): add tenant aware request tracing"
```

## Task 11: 建立租户、工作空间、环境与密钥服务

**Files:**
- Create: `backend/src/modules/tenants/tenants.module.ts`
- Create: `backend/src/modules/tenants/tenants.controller.ts`
- Create: `backend/src/modules/tenants/tenants.service.ts`
- Create: `backend/src/modules/tenants/tenant-secret.service.ts`
- Create: `backend/src/modules/tenants/tenant-secret.service.spec.ts`
- Modify: `backend/src/config/env.ts`
- Modify: `backend/src/app.module.ts`
- Modify: `.env.example`

- [ ] **Step 1: 添加环境变量校验**

```ts
const DEVELOPMENT_ENCRYPTION_KEY = Buffer.from(
  "admin-bloom-dev-key-32-bytes!!!!",
).toString("base64");

ADMIN_ENCRYPTION_KEY: Joi.string()
  .base64()
  .custom((value, helpers) =>
    Buffer.from(value, "base64").length === 32 ? value : helpers.error("any.invalid"),
  )
  .default(DEVELOPMENT_ENCRYPTION_KEY),
```

`readAdminEnv()` 在 `NODE_ENV=production` 且值等于开发默认密钥时必须抛出启动错误。开发 `.env.example` 使用占位说明，不提交生产真实密钥。生成命令：

```bash
openssl rand -base64 32
```

- [ ] **Step 2: 先写密钥服务失败测试**

```ts
it("encrypts without storing plaintext and rejects tampered auth tag", () => {
  const encrypted = service.encrypt("mysql://secret");
  expect(JSON.stringify(encrypted)).not.toContain("mysql://secret");
  expect(service.decrypt(encrypted)).toBe("mysql://secret");
  expect(() => service.decrypt({ ...encrypted, authTag: Buffer.alloc(16) })).toThrow();
});
```

- [ ] **Step 3: 实现 AES-256-GCM**

使用 `node:crypto` 的 `createCipheriv/createDecipheriv`、12 字节随机 IV、16 字节 authTag；Additional Authenticated Data 使用 `${tenantId}:${environmentId ?? "shared"}:${key}`，防止密文被移动到其他租户或 key。

- [ ] **Step 4: 提供基础只读接口**

```ts
@Get("tenant-context")
current(@CurrentTenant() tenant: TenantContext) {
  return this.tenantsService.getRuntimeContext(tenant);
}

@Get("workspaces")
workspaces(@CurrentTenant() tenant: TenantContext) {
  return this.tenantsService.listWorkspaces(tenant);
}

@Get("environments")
environments(@CurrentTenant() tenant: TenantContext) {
  return this.tenantsService.listEnvironments(tenant);
}
```

密钥接口只返回 `id/key/environmentId/keyVersion/updatedAt`，不返回明文、cipherText、iv 或 authTag。

- [ ] **Step 5: 运行测试**

Run: `npm run test:api -- backend/src/modules/tenants/tenant-secret.service.spec.ts`

Expected: PASS；篡改、错误 AAD 和错误主密钥均无法解密。

- [ ] **Step 6: 提交**

```bash
git add template-examples/admin-system/backend/src/config template-examples/admin-system/backend/src/modules/tenants template-examples/admin-system/backend/src/app.module.ts template-examples/admin-system/.env.example
git commit -m "feat(admin-template): add tenant runtime and encrypted secrets"
```

## Task 12: 增加前端租户会话和切换器

**Files:**
- Modify: `src/types/admin.ts`
- Modify: `src/services/authSession.ts`
- Modify: `src/services/adminApiService.ts`
- Create: `src/components/tenantSwitcherState.ts`
- Create: `src/components/tenantSwitcherState.spec.ts`
- Create: `src/components/TenantSwitcher.vue`
- Modify: `src/layouts/AdminShell.vue`
- Modify: `src/styles/global.css`

- [ ] **Step 1: 扩展前端类型**

```ts
export interface TenantSummary {
  id: string;
  code: string;
  name: string;
  planCode: string;
}

export interface AuthUser {
  id: string;
  email: string;
  phone: string;
  name: string;
  role: string;
  permissions: string[];
  activeTenant: TenantSummary;
  availableTenants: TenantSummary[];
}
```

- [ ] **Step 2: 先写租户切换状态测试**

```ts
it("keeps the old session when tenant switching fails", async () => {
  const result = await switchTenantSession(currentSession, "tenant-b", async () => {
    throw new Error("network");
  });
  expect(result.session).toBe(currentSession);
  expect(result.error).toBe("network");
});
```

- [ ] **Step 3: 增加 API 和会话原子更新**

```ts
export function switchTenant(tenantId: string) {
  return requestJson<AuthPayload>("/auth/switch-tenant", {
    method: "POST",
    data: { tenantId },
  });
}
```

收到完整 AuthPayload 后一次性替换 token 和 user；请求失败不能提前修改 `activeTenant`。

Axios 不额外发送 `X-Tenant-Id`。后端日志、授权和数据隔离只读取已经验签并校验 Session 的 JWT TenantContext，避免出现请求头与令牌租户不一致的双重来源。

- [ ] **Step 4: 使用 Naive UI 构建 TenantSwitcher**

使用 `NDropdown`，显示当前租户名称和套餐。切换时：

1. 按钮进入 loading 且防重复点击。
2. 请求 `/auth/switch-tenant`。
3. 更新会话。
4. `resetRuntimeResources()`。
5. 重新加载 profile、动态菜单和当前路由权限。
6. 当前路由无权限时跳到 `/dashboard`。

- [ ] **Step 5: 放置到桌面和移动端**

桌面放在 `topbar-actions` 的 SLA 后、全局搜索前。移动端放在抽屉用户卡上方，不把完整桌面选择器堆到首屏。

固定尺寸图标和按钮使用明确业务 class 与 `flex-shrink: 0`；禁止使用 `.tenant-switcher button` 等组件库内部后代选择器。

- [ ] **Step 6: 运行前端测试和类型检查**

Run:

```bash
npm run test:unit -- src/components/tenantSwitcherState.spec.ts
npm run typecheck:web
```

Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add template-examples/admin-system/src
git commit -m "feat(admin-template): add tenant switching experience"
```

## Task 13: 完成真实跨租户 E2E 和浏览器验证

**Files:**
- Create: `backend/src/modules/tenants/tenant-isolation.e2e-spec.ts`
- Create: `tests/e2e/tenant-switching.spec.ts`
- Modify: `playwright.config.ts` if the project does not yet define webServer entries

- [ ] **Step 1: 写 API 隔离 E2E**

使用 Supertest 登录同一管理员的两个租户上下文，断言：

```ts
const aOrders = await request(app).get("/api/orders").set("Authorization", `Bearer ${tokenA}`);
const bOrders = await request(app).get("/api/orders").set("Authorization", `Bearer ${tokenB}`);
expect(aOrders.body.every((row: { id: string }) => row.id.startsWith("AB-"))).toBe(true);
expect(bOrders.body.every((row: { id: string }) => row.id.startsWith("NW-"))).toBe(true);
expect(new Set(aOrders.body.map((row: { id: string }) => row.id))).not.toContain(
  bOrders.body[0].id,
);
```

补充伪造 `X-Tenant-Id`、跨租户资源 ID、停用 membership 和停用 tenant 测试。

- [ ] **Step 2: 运行真实 MySQL 集成测试**

Run:

```bash
npm run db:setup
npm run test:api -- backend/src/modules/tenants/tenant-isolation.e2e-spec.ts
```

Expected: PASS；所有跨租户访问返回 401、403 或 404，不返回目标对象详情。

- [ ] **Step 3: 写浏览器租户切换 E2E**

Playwright 场景：

1. 使用管理员登录。
2. 确认当前租户为 Admin Bloom。
3. 打开订单页并看到 `AB-` 数据。
4. 切换到 Northwind。
5. 菜单重新加载，订单变为 `NW-` 数据。
6. 刷新页面后仍保持 Northwind。
7. 模拟切换 API 失败，界面仍显示原租户且可继续操作。

- [ ] **Step 4: 桌面和移动端视觉验证**

使用项目本地 Playwright 依赖检查：

- 1440x900：租户切换器不挤压搜索、导出和头像。
- 390x844：首屏仍优先展示页面内容，租户切换位于移动菜单抽屉。
- 无横向溢出。
- 移动抽屉、表格、按钮和头像尺寸正常。
- 切换 loading 和错误提示不会引发布局跳动。

- [ ] **Step 5: 提交**

```bash
git add template-examples/admin-system/backend/src/modules/tenants template-examples/admin-system/tests template-examples/admin-system/playwright.config.ts
git commit -m "test(admin-template): verify tenant isolation end to end"
```

## Task 14: 同步文档、打包和最终质量门禁

**Files:**
- Modify: `README.md`
- Modify: `docs/design.md`
- Modify: `docs/development.md`
- Modify: `docs/deployment.md`
- Modify: `docs/build.md`
- Modify: `scripts/build.mjs` only if new environment/example files are not copied to release output

- [ ] **Step 1: 更新设计与开发文档**

必须明确：

- User、Membership、Employee 的区别。
- TenantContext 请求链路。
- 哪些模型属于控制面，哪些属于租户数据面。
- 如何新增租户业务表并包含 tenantId、索引、缓存键和测试。
- 为什么业务模块不能注入原始 PrismaService。
- 如何运行双租户种子和隔离测试。

- [ ] **Step 2: 更新部署文档**

增加：

- `ADMIN_ENCRYPTION_KEY` 生成、注入、轮换和备份要求。
- 迁移必须先备份并按两个 migration 文件顺序执行。
- MySQL DDL 隐式提交风险和失败恢复步骤。
- 生产部署后验证两个租户健康、登录和数据隔离。
- 密钥日志脱敏和访问权限。

- [ ] **Step 3: 执行全部自动化验证**

Run:

```bash
npm run typecheck:api
npm run typecheck:web
npm run test:api
npm run test:unit
npm run build
```

Expected: 全部退出码为 0，release 包包含最新 Prisma schema、两个多租户 migration、种子和文档。

- [ ] **Step 4: 检查数据库和代码禁区**

Run:

```bash
rg -n "prisma\.(order|customer|role|systemResource|roleResource|organization|department|employee|adminSetting|integration)" backend/src/modules
rg -n '\$(queryRaw|executeRaw|queryRawUnsafe|executeRawUnsafe)' backend/src/modules
rg -n "password|secret|cipherText|authTag" backend/src src --glob '!**/*.spec.ts'
```

Expected:

- 租户业务模块不存在绕开 TenantPrismaService 的原始模型调用。
- 租户业务模块不存在绕开租户作用域的 Raw SQL；确有专用 repository 时逐项核对 tenantId 参数和隔离测试。
- 日志和 API DTO 不返回明文密码、密钥、cipherText 或 authTag。

- [ ] **Step 5: 更新 Codebase Knowledge Graph**

运行 codebase-memory MCP `detect_changes(project=..., since=HEAD~14)`，确认 Auth、Database、Admin、Tenant 模块的影响范围与计划一致；随后重新索引仓库。

- [ ] **Step 6: 最终提交**

```bash
git add template-examples/admin-system/README.md template-examples/admin-system/docs template-examples/admin-system/scripts
git commit -m "docs(admin-template): document multitenant foundation"
```

## 阶段 0 完成标准

全部满足后才能进入阶段 1：

- 同一全局账号可以切换两个租户。
- JWT、Session、Membership 和 TenantContext 一致。
- 所有现有业务 API 都通过租户 Client 访问租户表。
- 伪造请求头或其他租户资源 ID 不能越权。
- 组织、角色、资源、员工、订单、客户、设置和工作台数据全部隔离。
- 租户密钥不以明文保存或返回。
- 桌面与移动端租户切换体验可用且无布局破坏。
- Prisma 迁移具备详细业务注释和失败恢复说明。
- 单元、集成、E2E、类型检查和正式打包全部通过。
- 当前文档、release 文档和代码行为一致。
