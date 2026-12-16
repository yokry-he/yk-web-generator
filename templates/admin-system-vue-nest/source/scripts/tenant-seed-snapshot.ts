import { createHash } from "node:crypto";
import type { PrismaClient } from "../backend/generated/prisma/client";

const tenantIds = ["tenant-admin-bloom", "tenant-northwind"] as const;
const demoUserIds = [
  "user-admin",
  "user-system-admin",
  "user-operator",
  "user-auditor",
  "user-readonly",
  "user-nw-operator",
  "user-nw-auditor",
] as const;
const permissionNames = ["用户", "订单", "客户", "审核", "设置", "审计", "报表", "集成"] as const;

export interface CompleteTenantSeedSnapshot {
  tenants: unknown[];
  users: unknown[];
  permissions: unknown[];
  memberships: unknown[];
  membershipRoles: unknown[];
  workspaces: unknown[];
  environments: unknown[];
  dashboardMetrics: unknown[];
  dashboardTrendPoints: unknown[];
  dashboardQueueItems: unknown[];
  orders: unknown[];
  customers: unknown[];
  roles: unknown[];
  rolePermissions: unknown[];
  resources: unknown[];
  roleResources: unknown[];
  organizations: unknown[];
  departments: unknown[];
  employees: unknown[];
  auditLogs: unknown[];
  adminSettings: unknown[];
  integrations: unknown[];
}

function omit(record: object, keys: string[]) {
  const excluded = new Set(keys);
  return Object.fromEntries(Object.entries(record).filter(([key]) => !excluded.has(key)));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map(canonicalize)
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  }
  return value;
}

export function serializeCompleteTenantSeedSnapshot(snapshot: CompleteTenantSeedSnapshot) {
  return JSON.stringify(canonicalize(snapshot));
}

export function hashCompleteTenantSeedSnapshot(snapshot: CompleteTenantSeedSnapshot) {
  return createHash("sha256").update(serializeCompleteTenantSeedSnapshot(snapshot)).digest("hex");
}

/**
 * 加载 seed 的完整稳定状态。时间戳、自增主键和 bcrypt hash 每次执行都会变化，
 * 因此从幂等快照中排除；其余展示值、业务键、父子关系、授权和默认槽全部保留。
 */
export async function loadCompleteTenantSeedSnapshot(
  prisma: PrismaClient,
): Promise<CompleteTenantSeedSnapshot> {
  const tenantWhere = { tenantId: { in: [...tenantIds] } };
  const [
    tenants,
    users,
    permissions,
    memberships,
    membershipRoles,
    workspaces,
    environments,
    dashboardMetrics,
    dashboardTrendPoints,
    dashboardQueueItems,
    orders,
    customers,
    roles,
    rolePermissions,
    resources,
    roleResources,
    organizations,
    departments,
    employees,
    auditLogs,
    adminSettings,
    integrations,
  ] = await Promise.all([
    prisma.tenant.findMany({ where: { id: { in: [...tenantIds] } } }),
    prisma.user.findMany({ where: { id: { in: [...demoUserIds] } } }),
    prisma.permission.findMany({ where: { name: { in: [...permissionNames] } } }),
    prisma.tenantMembership.findMany({ where: tenantWhere }),
    prisma.membershipRole.findMany({ where: tenantWhere }),
    prisma.workspace.findMany({ where: tenantWhere }),
    prisma.environment.findMany({ where: tenantWhere }),
    prisma.dashboardMetric.findMany({ where: tenantWhere }),
    prisma.dashboardTrendPoint.findMany({ where: tenantWhere }),
    prisma.dashboardQueueItem.findMany({ where: tenantWhere }),
    prisma.order.findMany({ where: tenantWhere }),
    prisma.customer.findMany({ where: tenantWhere }),
    prisma.role.findMany({ where: tenantWhere }),
    prisma.rolePermission.findMany({
      where: { role: tenantWhere },
      select: { roleId: true, permission: { select: { name: true } } },
    }),
    prisma.systemResource.findMany({ where: tenantWhere }),
    prisma.roleResource.findMany({ where: tenantWhere }),
    prisma.organization.findMany({ where: tenantWhere }),
    prisma.department.findMany({ where: tenantWhere }),
    prisma.employee.findMany({ where: tenantWhere }),
    prisma.auditLog.findMany({ where: tenantWhere }),
    prisma.adminSetting.findMany({ where: tenantWhere }),
    prisma.integration.findMany({ where: tenantWhere }),
  ]);

  return {
    tenants: tenants.map((record) => omit(record, ["createdAt", "updatedAt"])),
    users: users.map((record) => omit(record, ["passwordHash", "createdAt", "updatedAt"])),
    permissions: permissions.map((record) => omit(record, ["id", "createdAt"])),
    memberships: memberships.map((record) => omit(record, ["createdAt", "updatedAt"])),
    membershipRoles: membershipRoles.map((record) => omit(record, ["assignedAt"])),
    workspaces: workspaces.map((record) => omit(record, ["createdAt", "updatedAt"])),
    environments: environments.map((record) => omit(record, ["createdAt", "updatedAt"])),
    dashboardMetrics: dashboardMetrics.map((record) => omit(record, ["id", "createdAt", "updatedAt"])),
    dashboardTrendPoints: dashboardTrendPoints.map((record) =>
      omit(record, ["id", "createdAt", "updatedAt"]),
    ),
    dashboardQueueItems: dashboardQueueItems.map((record) =>
      omit(record, ["id", "createdAt", "updatedAt"]),
    ),
    orders: orders.map((record) => omit(record, ["createdOn", "updatedOn"])),
    customers: customers.map((record) => omit(record, ["createdAt", "updatedAt"])),
    roles: roles.map((record) => omit(record, ["createdAt", "updatedAt"])),
    rolePermissions: rolePermissions.map(({ roleId, permission }) => ({
      roleId,
      permissionName: permission.name,
    })),
    resources: resources.map((record) => omit(record, ["createdAt", "updatedAt"])),
    roleResources: roleResources.map((record) => omit(record, ["grantedAt"])),
    organizations: organizations.map((record) => omit(record, ["createdAt", "updatedAt"])),
    departments: departments.map((record) => omit(record, ["createdAt", "updatedAt"])),
    employees: employees.map((record) => omit(record, ["createdAt", "updatedAt"])),
    auditLogs: auditLogs.map((record) => omit(record, ["createdAt"])),
    adminSettings: adminSettings.map((record) => omit(record, ["updatedAt"])),
    integrations: integrations.map((record) => omit(record, ["id", "updatedAt"])),
  };
}
