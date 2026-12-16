import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hash } from "bcryptjs";
import { Prisma, PrismaClient } from "../backend/generated/prisma/client";
import { createPrismaAdapter } from "../backend/src/database/prisma-adapter";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataFile = join(__dirname, "../backend/data/admin-data.json");
const rootPrisma = new PrismaClient({ adapter: createPrismaAdapter() });

type SeedClient = Prisma.TransactionClient;

const DESTRUCTIVE_SEED_FLAG = "ADMIN_ALLOW_DESTRUCTIVE_SEED";
const DEMO_TENANT_IDS = ["tenant-admin-bloom", "tenant-northwind"] as const;
const RESOURCE_LOCAL_IDS = [
  "res-dashboard",
  "res-business",
  "res-orders",
  "res-orders-actions",
  "res-orders-approve",
  "res-customers",
  "res-platform",
  "res-organization",
  "res-users",
  "res-users-actions",
  "res-users-create",
  "res-users-update",
  "res-users-grant",
  "res-users-reset-password",
  "res-roles",
  "res-roles-actions",
  "res-roles-grant",
  "res-resources",
  "res-resources-actions",
  "res-resources-create",
  "res-resources-update",
  "res-resources-delete",
  "res-data-platform",
  "res-data-governance",
  "res-data-assets",
  "res-data-assets-catalog",
  "res-data-assets-lineage",
  "res-settings",
] as const;
const ORGANIZATION_LOCAL_IDS = ["org-root", "org-east", "org-south", "org-shanghai", "org-hangzhou"] as const;
const DEPARTMENT_LOCAL_IDS = [
  "dept-root-operations",
  "dept-root-risk",
  "dept-east-success",
  "dept-east-audit",
  "dept-east-success-key",
  "dept-shanghai-sales",
  "dept-hangzhou-service",
] as const;
const EMPLOYEE_LOCAL_IDS = [
  "emp-admin",
  "emp-system-admin",
  "emp-operator",
  "emp-auditor",
  "emp-readonly",
  "emp-cs-key",
  "emp-hz-service",
] as const;

const adminUser = {
  id: "user-admin",
  email: "admin@example.com",
  phone: "13800000000",
  name: "林夏",
  localRoleId: "owner",
};
const adminBloomUsers = [
  adminUser,
  {
    id: "user-system-admin",
    email: "sysadmin@example.com",
    phone: "13800000004",
    name: "系统管理员",
    localRoleId: "system-admin",
  },
  {
    id: "user-operator",
    email: "operator@example.com",
    phone: "13800000001",
    name: "唐宁",
    localRoleId: "operator",
  },
  {
    id: "user-auditor",
    email: "auditor@example.com",
    phone: "13800000002",
    name: "许明",
    localRoleId: "auditor",
  },
  {
    id: "user-readonly",
    email: "readonly@example.com",
    phone: "13800000003",
    name: "周澄",
    localRoleId: "readonly",
  },
] as const;
const northwindUsers = [
  adminUser,
  {
    id: "user-nw-operator",
    email: "operator@northwind.example.com",
    phone: "13900000001",
    name: "Northwind 运营员",
    localRoleId: "operator",
  },
  {
    id: "user-nw-auditor",
    email: "auditor@northwind.example.com",
    phone: "13900000002",
    name: "Northwind 审计员",
    localRoleId: "auditor",
  },
] as const;
const allDemoUsers = Array.from(
  new Map([...adminBloomUsers, ...northwindUsers].map((user) => [user.id, user])).values(),
);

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

const tenantName = (context: TenantSeedContext) =>
  context.tenantCode === "admin-bloom" ? "Admin Bloom" : "Northwind";
const tenantId = (context: TenantSeedContext, localId: string) => `${context.idPrefix}-${localId}`;
const roleId = (context: TenantSeedContext, localRoleId: string) =>
  `${context.idPrefix}-role-${localRoleId}`;
const membershipId = (context: TenantSeedContext, userId: string) =>
  userId === "user-admin"
    ? `membership-admin-${context.idPrefix}`
    : `membership-${context.idPrefix}-${userId.replace(/^user-/, "")}`;
const usersForContext = (context: TenantSeedContext) =>
  context.tenantCode === "admin-bloom" ? adminBloomUsers : northwindUsers;

interface SeedStore {
  dashboard: {
    metrics: Array<{
      key: string;
      label: string;
      value: string;
      delta: string;
      tone: string;
      chartType: string;
      chartValue?: number;
      series: number[];
    }>;
    trendPoints: Array<{
      label: string;
      orders: number;
      revenue: number;
      exceptionRate: number;
    }>;
    queues: Array<{
      label: string;
      count: number;
      tone: string;
    }>;
  };
  orders: Array<{
    id: string;
    customer: string;
    owner: string;
    status: string;
    amount: string;
    priority: string;
    channel: string;
    createdAt: string;
    note: string;
  }>;
  customers: Array<{
    id: string;
    name: string;
    tier: string;
    contact: string;
    health: number;
    lastTouch: string;
    owner: string;
    contractValue: string;
    nextAction: string;
  }>;
  roles: Array<{
    id: string;
    name: string;
    members: number;
    scope: string;
    status: string;
    permissions: string[];
  }>;
  auditLogs: Array<{
    id: string;
    actor: string;
    action: string;
    target: string;
    time: string;
  }>;
  settings: {
    pageSize: number;
    auditRetention: number;
    notifyEmail: string;
    riskMode: string;
    autoSync: boolean;
    requireReview: boolean;
  };
  integrations: Array<{
    name: string;
    status: string;
    tone: string;
    detail: string;
  }>;
}

async function loadSeedStore() {
  const raw = await readFile(dataFile, "utf8");
  return JSON.parse(raw) as SeedStore;
}

function assertDestructiveSeedAllowed() {
  if (process.env[DESTRUCTIVE_SEED_FLAG] !== "true") {
    throw new Error(
      `${DESTRUCTIVE_SEED_FLAG}=true is required because this command deletes and rebuilds both demo tenants`,
    );
  }
}

function buildOwnerMap(entries: Array<{ id: string; tenantId: string }>) {
  return new Map(entries.map(({ id, tenantId }) => [id, tenantId]));
}

function assertTenantOwnedRecords(
  model: string,
  records: Array<{ id: string; tenantId: string }>,
  expectedOwners: Map<string, string>,
) {
  for (const record of records) {
    const expectedTenantId = expectedOwners.get(record.id);
    if (expectedTenantId && record.tenantId !== expectedTenantId) {
      throw new Error(
        `${model} fixture id ${record.id} is owned by ${record.tenantId}; expected ${expectedTenantId}. Seed aborted before cleanup.`,
      );
    }
  }
}

/**
 * 完整 preflight 是事务中的第一项数据库操作。它只读取数据，覆盖所有稳定字符串
 * 主键、Tenant code、全局账号占用和权限字典；任一冲突都会在任何清理或更新前终止。
 */
async function preflightSeed(prisma: SeedClient, store: SeedStore) {
  const scopedEntries = <T extends readonly string[]>(
    localIds: T,
    toId: (context: TenantSeedContext, localId: T[number]) => string,
  ) =>
    tenantFixtures.flatMap((context) =>
      localIds.map((localId) => ({ id: toId(context, localId), tenantId: context.tenantId })),
    );
  const roleEntries = tenantFixtures.flatMap((context) =>
    store.roles.map((role) => ({ id: roleId(context, role.id), tenantId: context.tenantId })),
  );
  const membershipEntries = tenantFixtures.flatMap((context) =>
    usersForContext(context).map((user) => ({
      id: membershipId(context, user.id),
      tenantId: context.tenantId,
    })),
  );
  const workspaceEntries = scopedEntries(
    ["workspace-default", "workspace-operations"] as const,
    (context, localId) => tenantId(context, localId),
  );
  const environmentEntries = scopedEntries(
    ["environment-development", "environment-testing", "environment-production"] as const,
    (context, localId) => tenantId(context, localId),
  );
  const orderEntries = tenantFixtures.flatMap((context) =>
    store.orders.map((order) => ({ id: `${context.orderPrefix}-${order.id}`, tenantId: context.tenantId })),
  );
  const customerEntries = tenantFixtures.flatMap((context) =>
    store.customers.map((customer) => ({
      id: `${context.orderPrefix}-${customer.id}`,
      tenantId: context.tenantId,
    })),
  );
  const auditEntries = tenantFixtures.flatMap((context) =>
    store.auditLogs.map((log) => ({ id: tenantId(context, log.id), tenantId: context.tenantId })),
  );
  const settingEntries = scopedEntries(["setting-default"] as const, (context, localId) =>
    tenantId(context, localId),
  );
  const fixedModels = [
    ["TenantMembership", membershipEntries, prisma.tenantMembership],
    ["Workspace", workspaceEntries, prisma.workspace],
    ["Environment", environmentEntries, prisma.environment],
    ["Order", orderEntries, prisma.order],
    ["Customer", customerEntries, prisma.customer],
    ["Role", roleEntries, prisma.role],
    [
      "SystemResource",
      scopedEntries(RESOURCE_LOCAL_IDS, (context, localId) => tenantId(context, localId)),
      prisma.systemResource,
    ],
    [
      "Organization",
      scopedEntries(ORGANIZATION_LOCAL_IDS, (context, localId) => tenantId(context, localId)),
      prisma.organization,
    ],
    [
      "Department",
      scopedEntries(DEPARTMENT_LOCAL_IDS, (context, localId) => tenantId(context, localId)),
      prisma.department,
    ],
    [
      "Employee",
      scopedEntries(EMPLOYEE_LOCAL_IDS, (context, localId) => tenantId(context, localId)),
      prisma.employee,
    ],
    ["AuditLog", auditEntries, prisma.auditLog],
    ["AdminSetting", settingEntries, prisma.adminSetting],
  ] as const;

  for (const [model, entries, delegate] of fixedModels) {
    const expectedOwners = buildOwnerMap([...entries]);
    const records = await (delegate.findMany as unknown as (args: unknown) => Promise<Array<{ id: string; tenantId: string }>>)({
      where: { id: { in: [...expectedOwners.keys()] } },
      select: { id: true, tenantId: true },
    });
    assertTenantOwnedRecords(model, records, expectedOwners);
  }

  const expectedTenantCodes = new Map(tenantFixtures.map((context) => [context.tenantId, context.tenantCode]));
  const tenants = await prisma.tenant.findMany({
    where: {
      OR: [
        { id: { in: tenantFixtures.map(({ tenantId }) => tenantId) } },
        { code: { in: tenantFixtures.map(({ tenantCode }) => tenantCode) } },
      ],
    },
    select: { id: true, code: true },
  });
  for (const tenant of tenants) {
    const expectedCode = expectedTenantCodes.get(tenant.id);
    if (!expectedCode || tenant.code !== expectedCode) {
      throw new Error(
        `Tenant fixture collision for id=${tenant.id}, code=${tenant.code}. Seed aborted before cleanup.`,
      );
    }
  }

  const demoTenantIds = new Set<string>(DEMO_TENANT_IDS);
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { id: { in: allDemoUsers.map(({ id }) => id) } },
        { email: { in: allDemoUsers.map(({ email }) => email) } },
        { phone: { in: allDemoUsers.map(({ phone }) => phone) } },
      ],
    },
    select: {
      id: true,
      email: true,
      phone: true,
      memberships: { select: { tenantId: true } },
    },
  });
  for (const user of users) {
    const expectedByContact = allDemoUsers.find(
      (fixture) => fixture.email === user.email || fixture.phone === user.phone,
    );
    if (expectedByContact && expectedByContact.id !== user.id) {
      throw new Error(
        `Demo user contact ${user.email}/${user.phone} belongs to ${user.id}; expected ${expectedByContact.id}. Seed aborted before cleanup.`,
      );
    }
    if (allDemoUsers.some(({ id }) => id === user.id)) {
      const externalTenantIds = user.memberships
        .map(({ tenantId }) => tenantId)
        .filter((tenantId) => !demoTenantIds.has(tenantId));
      if (externalTenantIds.length > 0) {
        throw new Error(
          `Demo user ${user.id} is used by external tenants ${externalTenantIds.join(",")}; global account fields will not be overwritten.`,
        );
      }
    }
  }

  const permissionNames = Array.from(new Set(store.roles.flatMap((role) => role.permissions)));
  const permissionCodes = permissionNames.map((name) => `admin:${name}`);
  const permissions = await prisma.permission.findMany({
    where: { OR: [{ name: { in: permissionNames } }, { code: { in: permissionCodes } }] },
    select: { name: true, code: true, group: true },
  });
  for (const permission of permissions) {
    if (
      permission.code !== `admin:${permission.name}` ||
      permission.group !== permission.name ||
      !permissionNames.includes(permission.name)
    ) {
      throw new Error(
        `Permission fixture collision for name=${permission.name}, code=${permission.code}, group=${permission.group}. Seed aborted before cleanup.`,
      );
    }
  }
}

/**
 * Replaces only the two known demo tenants. Task 2 migrates legacy records into
 * Admin Bloom with their old global IDs, so an upsert-only seed would leave a
 * mixture of prefixed and unprefixed data. Deletion follows the tenant-scoped
 * foreign-key graph and removes self-referencing trees from leaves to roots.
 */
async function resetTenantSeedData(prisma: SeedClient, context: TenantSeedContext) {
  const where = { tenantId: context.tenantId };

  await prisma.loginAudit.deleteMany({ where });
  await prisma.session.deleteMany({ where });
  await prisma.employee.deleteMany({ where });
  await prisma.membershipRole.deleteMany({ where });
  await prisma.roleResource.deleteMany({ where });
  await prisma.rolePermission.deleteMany({ where: { role: where } });
  await prisma.tenantMembership.deleteMany({ where });

  for (const resource of await prisma.systemResource.findMany({
    where,
    orderBy: { depth: "desc" },
    select: { id: true },
  })) {
    await prisma.systemResource.delete({ where: { id: resource.id } });
  }
  await prisma.role.deleteMany({ where });

  for (const department of await prisma.department.findMany({
    where,
    orderBy: { depth: "desc" },
    select: { id: true },
  })) {
    await prisma.department.delete({ where: { id: department.id } });
  }
  for (const organization of await prisma.organization.findMany({
    where,
    orderBy: { depth: "desc" },
    select: { id: true },
  })) {
    await prisma.organization.delete({ where: { id: organization.id } });
  }

  await prisma.dashboardMetric.deleteMany({ where });
  await prisma.dashboardTrendPoint.deleteMany({ where });
  await prisma.dashboardQueueItem.deleteMany({ where });
  await prisma.order.deleteMany({ where });
  await prisma.customer.deleteMany({ where });
  await prisma.auditLog.deleteMany({ where });
  await prisma.adminSetting.deleteMany({ where });
  await prisma.integration.deleteMany({ where });

  // Secrets are deleted before their Restrict-scoped workspace/environment targets.
  // The demo seed never writes credentials; this also clears obsolete demo metadata.
  await prisma.tenantSecret.deleteMany({ where });
  await prisma.workspace.deleteMany({ where });
  await prisma.environment.deleteMany({ where });
}

async function seedTenantControlPlane(prisma: SeedClient, context: TenantSeedContext) {
  await prisma.tenant.upsert({
    where: { id: context.tenantId },
    update: {
      code: context.tenantCode,
      name: tenantName(context),
      status: "active",
      planCode: "demo",
    },
    create: {
      id: context.tenantId,
      code: context.tenantCode,
      name: tenantName(context),
      status: "active",
      planCode: "demo",
    },
  });

  await resetTenantSeedData(prisma, context);

  await prisma.workspace.createMany({
    data: [
      {
        id: tenantId(context, "workspace-default"),
        tenantId: context.tenantId,
        code: "default",
        name: `${tenantName(context)} 默认工作空间`,
        status: "active",
        isDefault: true,
        defaultTenantSlot: context.tenantId,
      },
      {
        id: tenantId(context, "workspace-operations"),
        tenantId: context.tenantId,
        code: "operations",
        name: `${tenantName(context)} 运营工作空间`,
        status: "active",
        isDefault: false,
        defaultTenantSlot: null,
      },
    ],
  });

  await prisma.environment.createMany({
    data: ["development", "testing", "production"].map((code) => ({
      id: tenantId(context, `environment-${code}`),
      tenantId: context.tenantId,
      code,
      name: `${tenantName(context)} ${code}`,
      type: code,
      status: "active",
    })),
  });
}

async function seedDashboard(prisma: SeedClient, context: TenantSeedContext, store: SeedStore) {
  await prisma.dashboardMetric.createMany({
    data: store.dashboard.metrics.map((metric, index) => ({
      ...metric,
      tenantId: context.tenantId,
      sortOrder: index,
    })),
  });

  await prisma.dashboardTrendPoint.deleteMany({ where: { tenantId: context.tenantId } });
  await prisma.dashboardTrendPoint.createMany({
    data: store.dashboard.trendPoints.map((point, index) => ({
      ...point,
      tenantId: context.tenantId,
      sortOrder: index,
    })),
  });

  await prisma.dashboardQueueItem.deleteMany({ where: { tenantId: context.tenantId } });
  await prisma.dashboardQueueItem.createMany({
    data: store.dashboard.queues.map((queue, index) => ({
      ...queue,
      tenantId: context.tenantId,
      sortOrder: index,
    })),
  });
}

async function seedOrdersAndCustomers(prisma: SeedClient, context: TenantSeedContext, store: SeedStore) {
  for (const order of store.orders) {
    const record = {
      ...order,
      id: `${context.orderPrefix}-${order.id}`,
      tenantId: context.tenantId,
      customer: `[${context.orderPrefix}] ${order.customer}`,
    };
    await prisma.order.create({ data: record });
  }

  for (const customer of store.customers) {
    const record = {
      ...customer,
      id: `${context.orderPrefix}-${customer.id}`,
      tenantId: context.tenantId,
      name: `[${context.orderPrefix}] ${customer.name}`,
    };
    await prisma.customer.create({ data: record });
  }
}

async function seedRoles(prisma: SeedClient, context: TenantSeedContext, store: SeedStore) {
  const permissionNames = Array.from(new Set(store.roles.flatMap((role) => role.permissions)));

  for (const name of permissionNames) {
    await prisma.permission.upsert({
      where: { name },
      update: {},
      create: {
        name,
        code: `admin:${name}`,
        group: name,
      },
    });
  }

  for (const role of store.roles) {
    const scopedRoleId = roleId(context, role.id);
    await prisma.role.create({
      data: {
        id: scopedRoleId,
        tenantId: context.tenantId,
        code: `${context.idPrefix}-${role.id}`,
        name: `[${context.orderPrefix}] ${role.name}`,
        members: role.members,
        scope: role.scope,
        status: role.status,
      },
    });

    await prisma.rolePermission.deleteMany({ where: { roleId: scopedRoleId } });
    const permissions = await prisma.permission.findMany({
      where: { name: { in: role.permissions } },
      select: { id: true },
    });
    await prisma.rolePermission.createMany({
      data: permissions.map((permission) => ({
        roleId: scopedRoleId,
        permissionId: permission.id,
      })),
    });
  }
}

async function seedSystemResources(prisma: SeedClient, context: TenantSeedContext) {
  const baseResources = [
    {
      id: "res-dashboard",
      parentId: null,
      type: "MENU",
      name: "工作台",
      code: "system:dashboard:view",
      routePath: "/dashboard",
      routeName: "dashboard",
      componentKey: "dashboard.view",
      icon: "dashboard",
      sortOrder: 10,
      visible: true,
      description: "运营概览首页，对应后台登录后的默认页面。",
    },
    {
      id: "res-business",
      parentId: null,
      type: "DIRECTORY",
      name: "业务运营",
      code: "system:business",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: "business",
      sortOrder: 20,
      visible: true,
      description: "业务运营目录，用于组织订单和客户相关页面。",
    },
    {
      id: "res-orders",
      parentId: "res-business",
      type: "MENU",
      name: "订单管理",
      code: "system:order:view",
      routePath: "/orders",
      routeName: "orders",
      componentKey: "orders.view",
      icon: "orders",
      sortOrder: 10,
      visible: true,
      description: "订单列表、订单审核和批量处理页面。",
    },
    {
      id: "res-orders-actions",
      parentId: "res-orders",
      type: "ACTION_GROUP",
      name: "订单操作",
      code: "system:order:actions",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 10,
      visible: false,
      description: "订单页面内按钮和 API 操作分组。",
    },
    {
      id: "res-orders-approve",
      parentId: "res-orders-actions",
      type: "ACTION",
      name: "审核订单",
      code: "system:order:approve",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 10,
      visible: false,
      description: "允许审核订单或批量审核订单。",
    },
    {
      id: "res-customers",
      parentId: "res-business",
      type: "MENU",
      name: "客户管理",
      code: "system:customer:view",
      routePath: "/customers",
      routeName: "customers",
      componentKey: "customers.view",
      icon: "customers",
      sortOrder: 20,
      visible: true,
      description: "客户分层、健康度和合同金额管理页面。",
    },
    {
      id: "res-platform",
      parentId: null,
      type: "DIRECTORY",
      name: "平台治理",
      code: "system:platform",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: "platform",
      sortOrder: 30,
      visible: true,
      description: "组织、账号、角色、资源和系统配置目录。",
    },
    {
      id: "res-organization",
      parentId: "res-platform",
      type: "MENU",
      name: "组织架构",
      code: "system:organization:view",
      routePath: "/organization",
      routeName: "organization",
      componentKey: "organization.view",
      icon: "organization",
      sortOrder: 10,
      visible: true,
      description: "组织、部门、员工机构树管理页面。",
    },
    {
      id: "res-users",
      parentId: "res-platform",
      type: "MENU",
      name: "用户列表",
      code: "system:user:view",
      routePath: "/users",
      routeName: "users",
      componentKey: "users.view",
      icon: "users",
      sortOrder: 20,
      visible: true,
      description: "登录账号、员工关联和用户角色授权页面。",
    },
    {
      id: "res-users-actions",
      parentId: "res-users",
      type: "ACTION_GROUP",
      name: "用户操作",
      code: "system:user:actions",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 10,
      visible: false,
      description: "用户页面内账号维护、授权和密码重置操作。",
    },
    {
      id: "res-users-create",
      parentId: "res-users-actions",
      type: "ACTION",
      name: "新增用户",
      code: "system:user:create",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 10,
      visible: false,
      description: "允许创建登录账号并关联员工档案。",
    },
    {
      id: "res-users-update",
      parentId: "res-users-actions",
      type: "ACTION",
      name: "编辑用户",
      code: "system:user:update",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 20,
      visible: false,
      description: "允许编辑用户基础信息和状态。",
    },
    {
      id: "res-users-grant",
      parentId: "res-users-actions",
      type: "ACTION",
      name: "用户授权",
      code: "system:user:grant",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 30,
      visible: false,
      description: "允许通过穿梭框给用户授予多个角色。",
    },
    {
      id: "res-users-reset-password",
      parentId: "res-users-actions",
      type: "ACTION",
      name: "重置密码",
      code: "system:user:reset-password",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 40,
      visible: false,
      description: "允许重置用户登录密码。",
    },
    {
      id: "res-roles",
      parentId: "res-platform",
      type: "MENU",
      name: "角色列表",
      code: "system:role:view",
      routePath: "/roles",
      routeName: "roles",
      componentKey: "roles.view",
      icon: "shield",
      sortOrder: 30,
      visible: true,
      description: "角色、成员范围和资源权限授权页面。",
    },
    {
      id: "res-roles-actions",
      parentId: "res-roles",
      type: "ACTION_GROUP",
      name: "角色操作",
      code: "system:role:actions",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 10,
      visible: false,
      description: "角色页面内角色维护和资源授权操作。",
    },
    {
      id: "res-roles-grant",
      parentId: "res-roles-actions",
      type: "ACTION",
      name: "角色授权资源",
      code: "system:role:grant",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 10,
      visible: false,
      description: "允许给角色授予目录、菜单、功能组和功能。",
    },
    {
      id: "res-resources",
      parentId: "res-platform",
      type: "MENU",
      name: "菜单与权限资源",
      code: "system:resource:view",
      routePath: "/resources",
      routeName: "resources",
      componentKey: "resources.view",
      icon: "resources",
      sortOrder: 40,
      visible: true,
      description: "统一维护目录、菜单路由、功能组和功能权限。",
    },
    {
      id: "res-resources-actions",
      parentId: "res-resources",
      type: "ACTION_GROUP",
      name: "资源操作",
      code: "system:resource:actions",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 10,
      visible: false,
      description: "资源管理页面内新增、编辑和删除资源的操作分组。",
    },
    {
      id: "res-resources-create",
      parentId: "res-resources-actions",
      type: "ACTION",
      name: "新增资源",
      code: "system:resource:create",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 10,
      visible: false,
      description: "允许新增目录、菜单、功能组或功能。",
    },
    {
      id: "res-resources-update",
      parentId: "res-resources-actions",
      type: "ACTION",
      name: "编辑资源",
      code: "system:resource:update",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 20,
      visible: false,
      description: "允许编辑资源展示、路由和状态信息。",
    },
    {
      id: "res-resources-delete",
      parentId: "res-resources-actions",
      type: "ACTION",
      name: "删除资源",
      code: "system:resource:delete",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: null,
      sortOrder: 30,
      visible: false,
      description: "允许删除无下级节点的资源。",
    },
    // 多级导航演示数据：用于验证企业后台中常见的“业务域 / 子域 / 模块 / 页面 / 子页面”五级导航。
    // 业务含义：数据中台通常会包含数据治理、资产目录、血缘分析等深层能力，此处使用真实业务命名而不是测试占位名称。
    // 数据约束：前三层为 DIRECTORY，只承载信息架构；后两层为 MENU，分别注册为可访问路由。
    // 设计原因：侧栏折叠逻辑需要同时覆盖多级目录和多级菜单，且菜单作为路由节点时仍可能继续拥有子菜单。
    // 页面策略：新增菜单暂时映射到 blank.view，占位页面为空，后续可以按 componentKey 白名单替换为真实业务页面。
    {
      id: "res-data-platform",
      parentId: null,
      type: "DIRECTORY",
      name: "数据中台",
      code: "system:data-platform",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: "database",
      sortOrder: 40,
      visible: true,
      description: "数据能力目录，用于组织数据治理、资产管理和血缘分析能力。",
    },
    {
      id: "res-data-governance",
      parentId: "res-data-platform",
      type: "DIRECTORY",
      name: "数据治理",
      code: "system:data-governance",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: "governance",
      sortOrder: 10,
      visible: true,
      description: "数据治理子域，承载资产、质量、标准和血缘相关页面。",
    },
    {
      id: "res-data-assets",
      parentId: "res-data-governance",
      type: "DIRECTORY",
      name: "数据资产",
      code: "system:data-governance:assets",
      routePath: null,
      routeName: null,
      componentKey: null,
      icon: "assets",
      sortOrder: 10,
      visible: true,
      description: "数据资产目录，用于集中管理表、字段、指标和资产责任人。",
    },
    {
      id: "res-data-assets-catalog",
      parentId: "res-data-assets",
      type: "MENU",
      name: "资产目录",
      code: "system:data-governance:assets:catalog",
      routePath: "/data-governance/assets",
      routeName: "data-governance-assets",
      componentKey: "blank.view",
      icon: "catalog",
      sortOrder: 10,
      visible: true,
      description: "资产目录页面，后续用于展示数据表、指标、字段和资产分级。",
    },
    {
      id: "res-data-assets-lineage",
      parentId: "res-data-assets-catalog",
      type: "MENU",
      name: "字段血缘",
      code: "system:data-governance:assets:lineage",
      routePath: "/data-governance/assets/lineage",
      routeName: "data-governance-assets-lineage",
      componentKey: "blank.view",
      icon: "lineage",
      sortOrder: 10,
      visible: true,
      description: "字段血缘页面，后续用于展示字段级来源、加工链路和影响分析。",
    },
    {
      id: "res-settings",
      parentId: "res-platform",
      type: "MENU",
      name: "系统设置",
      code: "system:setting:view",
      routePath: "/settings",
      routeName: "settings",
      componentKey: "settings.view",
      icon: "settings",
      sortOrder: 50,
      visible: true,
      description: "系统偏好、集成状态和风控策略配置页面。",
    },
  ];

  const resources = baseResources.map((resource) => ({
    ...resource,
    id: tenantId(context, resource.id),
    parentId: resource.parentId ? tenantId(context, resource.parentId) : null,
    routeName: resource.routeName ? `${context.idPrefix}-${resource.routeName}` : null,
  }));
  const resourceById = new Map(resources.map((resource) => [resource.id, resource]));

  function resourcePath(resourceId: string): string {
    const resource = resourceById.get(resourceId);
    if (!resource) throw new Error(`System resource ${resourceId} not found`);
    return resource.parentId
      ? `${resourcePath(resource.parentId)}/${resource.code}`
      : `/${context.tenantCode}/${resource.code}`;
  }

  function resourceDepth(resourceId: string): number {
    const resource = resourceById.get(resourceId);
    if (!resource) throw new Error(`System resource ${resourceId} not found`);
    return resource.parentId ? resourceDepth(resource.parentId) + 1 : 1;
  }

  for (const resource of resources) {
    await prisma.systemResource.create({
      data: {
        ...resource,
        tenantId: context.tenantId,
        path: resourcePath(resource.id),
        depth: resourceDepth(resource.id),
        enabled: true,
        keepAlive: false,
      },
    });
  }

  const allResourceIds = resources.map((resource) => resource.id);
  const roleResources: Record<string, string[]> = {
    owner: allResourceIds,
    "system-admin": allResourceIds,
    operator: [
      "res-dashboard",
      "res-business",
      "res-orders",
      "res-orders-actions",
      "res-orders-approve",
      "res-customers",
      "res-platform",
      "res-organization",
      "res-users",
      "res-users-actions",
      "res-users-create",
      "res-users-update",
      "res-users-grant",
      "res-users-reset-password",
    ],
    auditor: [
      "res-dashboard",
      "res-business",
      "res-orders",
      "res-customers",
      "res-platform",
      "res-organization",
      "res-users",
      "res-roles",
    ],
    readonly: [
      "res-dashboard",
      "res-business",
      "res-customers",
      "res-platform",
      "res-organization",
    ],
  };

  for (const [localRoleId, resourceIds] of Object.entries(roleResources)) {
    const scopedRoleId = roleId(context, localRoleId);
    await prisma.roleResource.deleteMany({
      where: { tenantId: context.tenantId, roleId: scopedRoleId },
    });
    await prisma.roleResource.createMany({
      data: resourceIds.map((resourceId) => ({
        tenantId: context.tenantId,
        roleId: scopedRoleId,
        resourceId: resourceId.startsWith(`${context.idPrefix}-`)
          ? resourceId
          : tenantId(context, resourceId),
      })),
    });
  }
}

async function seedUsers(
  prisma: SeedClient,
  context: TenantSeedContext,
  passwordHash: string,
) {
  const users = usersForContext(context);

  for (const user of users) {
    const { localRoleId, ...userRecord } = user;
    await prisma.user.upsert({
      where: { id: user.id },
      update: {
        name: user.name,
        email: user.email,
        phone: user.phone,
        passwordHash,
        status: "active",
      },
      create: {
        ...userRecord,
        passwordHash,
        status: "active",
      },
    });

    const scopedMembershipId = membershipId(context, user.id);
    const isDefault = context.tenantCode === "admin-bloom" && user.id === "user-admin";
    const scopedRoleId = roleId(context, localRoleId);
    await prisma.tenantMembership.create({
      data: {
        id: scopedMembershipId,
        tenantId: context.tenantId,
        userId: user.id,
        primaryRoleId: scopedRoleId,
        status: "active",
        isDefault,
        defaultUserSlot: isDefault ? user.id : null,
      },
    });
    await prisma.membershipRole.create({
      data: {
        tenantId: context.tenantId,
        membershipId: scopedMembershipId,
        roleId: scopedRoleId,
      },
    });
  }
}

function createChildCode(parentCode: string | null, siblingIndex: number) {
  const segment = String(siblingIndex).padStart(2, "0");
  return parentCode ? `${parentCode}${segment}` : `1${segment}`;
}

function createDepartmentCode(organizationCode: string, parentDepartmentCode: string | null, siblingIndex: number) {
  const segment = String(siblingIndex).padStart(2, "0");
  return parentDepartmentCode ? `${parentDepartmentCode}${segment}` : `${organizationCode}D${segment}`;
}

async function seedOrganizationTree(prisma: SeedClient, context: TenantSeedContext) {
  const baseOrganizations = [
    {
      id: "org-root",
      code: createChildCode(null, 1),
      name: "Admin Bloom 总部",
      shortName: "总部",
      parentId: null,
      sortOrder: 1,
    },
    {
      id: "org-east",
      code: createChildCode("101", 1),
      name: "华东大区",
      shortName: "华东",
      parentId: "org-root",
      sortOrder: 1,
    },
    {
      id: "org-south",
      code: createChildCode("101", 2),
      name: "华南大区",
      shortName: "华南",
      parentId: "org-root",
      sortOrder: 2,
    },
    {
      id: "org-shanghai",
      code: createChildCode("10101", 1),
      name: "上海分公司",
      shortName: "上海",
      parentId: "org-east",
      sortOrder: 1,
    },
    {
      id: "org-hangzhou",
      code: createChildCode("10101", 2),
      name: "杭州分公司",
      shortName: "杭州",
      parentId: "org-east",
      sortOrder: 2,
    },
  ];

  const organizations = baseOrganizations.map((organization) => ({
    ...organization,
    id: tenantId(context, organization.id),
    code: organization.code.replace(/^101/, context.organizationCode),
    name: `[${context.orderPrefix}] ${organization.name.replace("Admin Bloom", tenantName(context))}`,
    parentId: organization.parentId ? tenantId(context, organization.parentId) : null,
  }));
  const organizationById = new Map(organizations.map((organization) => [organization.id, organization]));

  function organizationPath(organizationId: string): string {
    const organization = organizationById.get(organizationId);
    if (!organization) throw new Error(`Organization ${organizationId} not found`);
    return organization.parentId
      ? `${organizationPath(organization.parentId)}/${organization.code}`
      : `/${organization.code}`;
  }

  function organizationDepth(organizationId: string): number {
    const organization = organizationById.get(organizationId);
    if (!organization) throw new Error(`Organization ${organizationId} not found`);
    return organization.parentId ? organizationDepth(organization.parentId) + 1 : 1;
  }

  for (const organization of organizations) {
    await prisma.organization.create({
      data: {
        ...organization,
        tenantId: context.tenantId,
        path: organizationPath(organization.id),
        depth: organizationDepth(organization.id),
        status: "active",
      },
    });
  }

  const baseDepartments = [
    {
      id: "dept-root-operations",
      organizationId: "org-root",
      code: createDepartmentCode("101", null, 1),
      name: "运营管理中心",
      parentId: null,
      sortOrder: 1,
    },
    {
      id: "dept-root-risk",
      organizationId: "org-root",
      code: createDepartmentCode("101", null, 2),
      name: "风控审计中心",
      parentId: null,
      sortOrder: 2,
    },
    {
      id: "dept-east-success",
      organizationId: "org-east",
      code: createDepartmentCode("10101", null, 1),
      name: "客户成功部",
      parentId: null,
      sortOrder: 1,
    },
    {
      id: "dept-east-audit",
      organizationId: "org-east",
      code: createDepartmentCode("10101", null, 2),
      name: "区域审核组",
      parentId: null,
      sortOrder: 2,
    },
    {
      id: "dept-east-success-key",
      organizationId: "org-east",
      code: createDepartmentCode("10101", "10101D01", 1),
      name: "重点客户小组",
      parentId: "dept-east-success",
      sortOrder: 1,
    },
    {
      id: "dept-shanghai-sales",
      organizationId: "org-shanghai",
      code: createDepartmentCode("1010101", null, 1),
      name: "上海销售部",
      parentId: null,
      sortOrder: 1,
    },
    {
      id: "dept-hangzhou-service",
      organizationId: "org-hangzhou",
      code: createDepartmentCode("1010102", null, 1),
      name: "杭州服务部",
      parentId: null,
      sortOrder: 1,
    },
  ];

  const departments = baseDepartments.map((department) => ({
    ...department,
    id: tenantId(context, department.id),
    organizationId: tenantId(context, department.organizationId),
    code: department.code.replace(/^101/, context.organizationCode),
    name: `[${context.orderPrefix}] ${department.name}`,
    parentId: department.parentId ? tenantId(context, department.parentId) : null,
  }));
  const departmentById = new Map(departments.map((department) => [department.id, department]));

  function departmentPath(departmentId: string): string {
    const department = departmentById.get(departmentId);
    if (!department) throw new Error(`Department ${departmentId} not found`);
    const organization = organizationById.get(department.organizationId);
    if (!organization) throw new Error(`Organization ${department.organizationId} not found`);
    return department.parentId
      ? `${departmentPath(department.parentId)}/${department.code}`
      : `${organizationPath(organization.id)}/${department.code}`;
  }

  function departmentDepth(departmentId: string): number {
    const department = departmentById.get(departmentId);
    if (!department) throw new Error(`Department ${departmentId} not found`);
    return department.parentId ? departmentDepth(department.parentId) + 1 : 1;
  }

  for (const department of departments) {
    await prisma.department.create({
      data: {
        ...department,
        tenantId: context.tenantId,
        path: departmentPath(department.id),
        depth: departmentDepth(department.id),
        status: "active",
      },
    });
  }

  const baseEmployees = [
    {
      id: "emp-admin",
      employeeNo: "E-1001",
      name: "林夏",
      title: "系统所有者",
      email: "linxia@example.com",
      phone: "13800000000",
      organizationId: "org-root",
      departmentId: "dept-root-operations",
      userId: "user-admin",
    },
    {
      id: "emp-system-admin",
      employeeNo: "E-1002",
      name: "系统管理员",
      title: "系统管理员",
      email: "sysadmin@example.com",
      phone: "13800000004",
      organizationId: "org-root",
      departmentId: "dept-root-operations",
      userId: "user-system-admin",
    },
    {
      id: "emp-operator",
      employeeNo: "E-2001",
      name: "唐宁",
      title: "华东运营管理员",
      email: "tangning@example.com",
      phone: "13800000001",
      organizationId: "org-east",
      departmentId: "dept-east-success",
      userId: "user-operator",
    },
    {
      id: "emp-auditor",
      employeeNo: "E-2002",
      name: "许明",
      title: "区域审计员",
      email: "xuming@example.com",
      phone: "13800000002",
      organizationId: "org-east",
      departmentId: "dept-east-audit",
      userId: "user-auditor",
    },
    {
      id: "emp-readonly",
      employeeNo: "E-3101",
      name: "周澄",
      title: "上海观察员",
      email: "zhoucheng@example.com",
      phone: "13800000003",
      organizationId: "org-shanghai",
      departmentId: "dept-shanghai-sales",
      userId: "user-readonly",
    },
    {
      id: "emp-cs-key",
      employeeNo: "E-2003",
      name: "沈越",
      title: "重点客户经理",
      email: "shenyue@example.com",
      phone: "13800000011",
      organizationId: "org-east",
      departmentId: "dept-east-success-key",
      userId: null,
    },
    {
      id: "emp-hz-service",
      employeeNo: "E-3201",
      name: "何川",
      title: "服务顾问",
      email: "hechuan@example.com",
      phone: "13800000012",
      organizationId: "org-hangzhou",
      departmentId: "dept-hangzhou-service",
      userId: null,
    },
  ];

  const northwindUserIds: Record<string, string | null> = {
    "user-admin": "user-admin",
    "user-system-admin": null,
    "user-operator": "user-nw-operator",
    "user-auditor": "user-nw-auditor",
    "user-readonly": null,
  };
  const employees = baseEmployees.map(({ userId, ...employee }) => {
    const scopedUserId =
      context.tenantCode === "admin-bloom" ? userId : userId ? northwindUserIds[userId] : null;
    return {
      ...employee,
      id: tenantId(context, employee.id),
      tenantId: context.tenantId,
      employeeNo: `${context.orderPrefix}-${employee.employeeNo}`,
      name: `[${context.orderPrefix}] ${employee.name}`,
      organizationId: tenantId(context, employee.organizationId),
      departmentId: employee.departmentId ? tenantId(context, employee.departmentId) : null,
      membershipId: scopedUserId ? membershipId(context, scopedUserId) : null,
    };
  });

  for (const employee of employees) {
    await prisma.employee.create({
      data: {
        ...employee,
        status: "active",
      },
    });
  }
}

async function seedAuditSettingsAndIntegrations(
  prisma: SeedClient,
  context: TenantSeedContext,
  store: SeedStore,
) {
  for (const log of store.auditLogs) {
    const record = {
      ...log,
      id: tenantId(context, log.id),
      tenantId: context.tenantId,
      target: `[${context.orderPrefix}] ${log.target}`,
    };
    await prisma.auditLog.create({ data: record });
  }

  await prisma.adminSetting.create({
    data: {
      id: tenantId(context, "setting-default"),
      tenantId: context.tenantId,
      key: "default",
      pageSize: store.settings.pageSize,
      auditRetention: store.settings.auditRetention,
      notifyEmail: store.settings.notifyEmail,
      riskMode: store.settings.riskMode,
      autoSync: store.settings.autoSync,
      requireReview: store.settings.requireReview,
    },
  });

  await prisma.integration.deleteMany({ where: { tenantId: context.tenantId } });
  await prisma.integration.createMany({
    data: store.integrations.map((integration, index) => ({
      ...integration,
      tenantId: context.tenantId,
      name: `[${context.orderPrefix}] ${integration.name}`,
      sortOrder: index,
    })),
  });
}

async function main() {
  assertDestructiveSeedAllowed();
  const store = await loadSeedStore();
  const passwordHash = await hash("AdminBloom@2026", 10);

  // 两个租户合计约 60 个树节点、22 个角色和百余条关联。60 秒 timeout
  // 为本地/CI 的 MySQL adapter 留出余量，同时把全局账号和两个租户定义为单一原子边界。
  await rootPrisma.$transaction(
    async (prisma) => {
      await preflightSeed(prisma, store);
      for (const context of tenantFixtures) {
        await seedTenantControlPlane(prisma, context);
        await seedDashboard(prisma, context, store);
        await seedOrdersAndCustomers(prisma, context, store);
        await seedRoles(prisma, context, store);
        await seedSystemResources(prisma, context);
        await seedUsers(prisma, context, passwordHash);
        await seedOrganizationTree(prisma, context);
        await seedAuditSettingsAndIntegrations(prisma, context, store);
      }
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}

main()
  .then(async () => {
    await rootPrisma.$disconnect();
    console.log("Admin Bloom and Northwind MySQL seed completed.");
  })
  .catch(async (error) => {
    await rootPrisma.$disconnect();
    console.error(error);
    process.exit(1);
  });
