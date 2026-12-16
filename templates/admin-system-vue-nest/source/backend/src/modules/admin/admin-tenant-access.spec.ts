import { NotFoundException } from "@nestjs/common";
import { tsImport } from "tsx/esm/api";
import { beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "../../common/tenant/tenant-context";
import type { TenantPrismaService } from "../../database/tenant-prisma.service";
import type { AccountDirectoryService } from "../accounts/account-directory.service";
import type {
  AdminPermissionCatalogService,
  AdminService as AdminServiceInstance,
} from "./admin.service";

let AdminService: new (
  tenantDb: TenantPrismaService,
  accounts: AccountDirectoryService,
  permissionCatalog: AdminPermissionCatalogService,
) => AdminServiceInstance;

const tenantA: TenantContext = {
  tenantId: "tenant-a",
  membershipId: "membership-a-admin",
  userId: "user-a-admin",
};

const tenantB: TenantContext = {
  tenantId: "tenant-b",
  membershipId: "membership-b-admin",
  userId: "user-b-admin",
};

function resource(tenantId: string, id: string, code: string, name = code) {
  return {
    id,
    tenantId,
    parentId: null,
    type: "MENU",
    name,
    code,
    routePath: `/${code.replaceAll(":", "-")}`,
    routeName: code,
    componentKey: `${code}.view`,
    redirect: null,
    icon: null,
    sortOrder: 10,
    visible: true,
    enabled: true,
    keepAlive: false,
    externalLink: null,
    path: `/${code}`,
    depth: 1,
    description: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

function createService() {
  const resources = [
    resource("tenant-a", "resource-a-view", "shared:dashboard:view", "A 工作台"),
    resource("tenant-b", "resource-b-view", "shared:dashboard:view", "B 工作台"),
  ];
  const roles = [
    {
      id: "role-a-admin",
      tenantId: "tenant-a",
      code: "admin",
      name: "A 管理员",
      members: 0,
      scope: "tenant-a",
      status: "active",
      permissions: [],
      resources: [],
    },
    {
      id: "role-a-auditor",
      tenantId: "tenant-a",
      code: "auditor",
      name: "A 审计员",
      members: 0,
      scope: "tenant-a",
      status: "active",
      permissions: [],
      resources: [],
    },
    {
      id: "role-b-admin",
      tenantId: "tenant-b",
      code: "admin",
      name: "B 管理员",
      members: 0,
      scope: "tenant-b",
      status: "active",
      permissions: [],
      resources: [],
    },
  ];
  const memberships = [
    {
      id: tenantA.membershipId,
      tenantId: tenantA.tenantId,
      userId: tenantA.userId,
      primaryRoleId: "role-a-admin",
      status: "active",
      expiresAt: null as Date | null,
      roleAssignments: [
        {
          tenantId: tenantA.tenantId,
          membershipId: tenantA.membershipId,
          roleId: "role-a-admin",
          role: {
            ...roles[0],
            resources: [
              {
                tenantId: tenantA.tenantId,
                resource: resources[0],
                resourceId: resources[0].id,
              },
            ],
          },
        },
      ],
    },
    {
      id: tenantB.membershipId,
      tenantId: tenantB.tenantId,
      userId: tenantB.userId,
      primaryRoleId: "role-b-admin",
      status: "active",
      expiresAt: null as Date | null,
      roleAssignments: [
        {
          tenantId: tenantB.tenantId,
          membershipId: tenantB.membershipId,
          roleId: "role-b-admin",
          role: {
            ...roles[2],
            resources: [
              {
                tenantId: tenantB.tenantId,
                resource: resources[1],
                resourceId: resources[1].id,
              },
            ],
          },
        },
      ],
    },
  ];
  const roleResources: Array<{ tenantId: string; roleId: string; resourceId: string }> = [
    {
      tenantId: tenantA.tenantId,
      roleId: "role-a-admin",
      resourceId: "resource-a-view",
    },
    {
      tenantId: tenantB.tenantId,
      roleId: "role-b-admin",
      resourceId: "resource-b-view",
    },
  ];
  const audits: Array<Record<string, unknown>> = [];
  const statusWrites: Array<{ tenantId: string; userId: string; status: string }> = [];

  const tenantDb = {
    forTenant(tenant: TenantContext) {
      const ownResources = () => resources.filter((item) => item.tenantId === tenant.tenantId);
      const ownRoles = () => roles.filter((item) => item.tenantId === tenant.tenantId);
      const ownMemberships = () =>
        memberships.filter((item) => item.tenantId === tenant.tenantId);

      return {
        systemResource: {
          findMany: async (args?: {
            where?: { id?: { in: string[] }; code?: string; enabled?: boolean };
          }) => {
            let result = ownResources();
            if (args?.where?.id?.in) {
              result = result.filter((item) => args.where?.id?.in.includes(item.id));
            }
            if (args?.where?.code) result = result.filter((item) => item.code === args.where?.code);
            if (args?.where?.enabled !== undefined) {
              result = result.filter((item) => item.enabled === args.where?.enabled);
            }
            return result;
          },
          findFirst: async ({ where }: { where: { code?: string; id?: string } }) =>
            ownResources().find(
              (item) => (!where.code || item.code === where.code) && (!where.id || item.id === where.id),
            ) ?? null,
          findUnique: async ({ where }: { where: { id: string } }) =>
            ownResources().find((item) => item.id === where.id) ?? null,
          create: async ({ data }: { data: ReturnType<typeof resource> }) => {
            const created = { ...data, tenantId: tenant.tenantId };
            resources.push(created);
            return created;
          },
          count: async ({ where }: { where: { parentId: string } }) =>
            ownResources().filter((item) => item.parentId === where.parentId).length,
        },
        role: {
          findUnique: async ({ where }: { where: { id: string } }) =>
            ownRoles().find((item) => item.id === where.id) ?? null,
          findMany: async ({ where }: { where?: { id?: { in: string[] } } } = {}) => {
            const ids = where?.id?.in;
            return ids ? ownRoles().filter((item) => ids.includes(item.id)) : ownRoles();
          },
        },
        roleResource: {
          findMany: async (args?: {
            where?: { roleId?: string | { in: string[] } };
          }) => {
            const roleId = args?.where?.roleId;
            return roleResources.filter((item) => {
              if (item.tenantId !== tenant.tenantId) return false;
              if (typeof roleId === "string") return item.roleId === roleId;
              if (roleId?.in) return roleId.in.includes(item.roleId);
              return true;
            });
          },
          deleteMany: async ({ where }: { where: { roleId: string } }) => {
            const kept = roleResources.filter(
              (item) => item.tenantId !== tenant.tenantId || item.roleId !== where.roleId,
            );
            const count = roleResources.length - kept.length;
            roleResources.splice(0, roleResources.length, ...kept);
            return { count };
          },
          createMany: async ({ data }: { data: Array<{ roleId: string; resourceId: string }> }) => {
            roleResources.push(
              ...data.map((item) => ({ ...item, tenantId: tenant.tenantId })),
            );
            return { count: data.length };
          },
        },
        tenantMembership: {
          findFirst: async ({ where }: { where: { userId?: string; id?: string } }) =>
            ownMemberships().find(
              (item) => (!where.userId || item.userId === where.userId) && (!where.id || item.id === where.id),
            ) ?? null,
          findUnique: async ({ where }: { where: { id: string } }) =>
            ownMemberships().find((item) => item.id === where.id) ?? null,
        },
        membershipRole: {
          findMany: async ({ where }: { where?: { membershipId?: string } } = {}) =>
            ownMemberships()
              .flatMap((membership) => membership.roleAssignments)
              .filter(
                (assignment) =>
                  !where?.membershipId || assignment.membershipId === where.membershipId,
              ),
        },
        employee: {
          findMany: async () => [],
        },
        organization: {
          findMany: async () => [],
        },
        department: {
          findMany: async () => [],
        },
        auditLog: {
          findMany: async () => [],
          create: async ({ data }: { data: Record<string, unknown> }) => {
            audits.push(data);
            return data;
          },
        },
      };
    },
  } as unknown as TenantPrismaService;

  const accounts = {
    listAccountsForTenant: async (tenant: TenantContext) =>
      memberships
        .filter((item) => item.tenantId === tenant.tenantId)
        .map((membership) => ({
          ...membership,
          user: {
            id: membership.userId,
            name: membership.userId,
            email: `${membership.userId}@example.com`,
            phone: "13800000000",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
          },
        })),
    getAccountForMembership: async (tenant: TenantContext, userId: string) => {
      const membership = memberships.find(
        (item) => item.tenantId === tenant.tenantId && item.userId === userId,
      );
      if (!membership) throw new NotFoundException("租户成员不存在");
      return {
        membership,
        account: { id: userId, name: userId, email: `${userId}@example.com`, phone: "13800000000" },
      };
    },
    replaceMembershipRoles: async (
      tenant: TenantContext,
      userId: string,
      roleIds: string[],
    ) => {
      const membership = memberships.find(
        (item) => item.tenantId === tenant.tenantId && item.userId === userId,
      );
      if (!membership) throw new NotFoundException("租户成员不存在");
      membership.primaryRoleId = roleIds[0];
      membership.roleAssignments = roleIds.map((roleId) => ({
        tenantId: tenant.tenantId,
        membershipId: membership.id,
        roleId,
        role: roles.find((role) => role.id === roleId)!,
      }));
      return membership;
    },
    updateMembershipStatus: async (
      tenant: TenantContext,
      userId: string,
      status: string,
    ) => {
      const membership = memberships.find(
        (item) => item.tenantId === tenant.tenantId && item.userId === userId,
      );
      if (!membership) throw new NotFoundException("租户成员不存在");
      membership.status = status;
      statusWrites.push({ tenantId: tenant.tenantId, userId, status });
      return membership;
    },
  } as unknown as AccountDirectoryService;

  const permissionCatalog = {
    listForTenantRoles: async () => [],
    replaceForTenantRole: async () => [],
    ensure: async () => [],
  } as unknown as AdminPermissionCatalogService;

  return {
    audits,
    memberships,
    resources,
    roleResources,
    roles,
    service: new AdminService(tenantDb, accounts, permissionCatalog),
    statusWrites,
  };
}

describe("AdminService tenant access control", () => {
  beforeAll(async () => {
    ({ AdminService } = await tsImport("./admin.service.ts", {
      parentURL: import.meta.url,
      tsconfig: "./tsconfig.backend.json",
    }));
  });

  it("rejects assigning a tenant B resource to a tenant A role", async () => {
    const { roleResources, service } = createService();

    await expect(
      service.updateRoleResources(tenantA, "role-a-admin", ["resource-b-view"]),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      roleResources.some(
        (item) => item.tenantId === tenantA.tenantId && item.resourceId === "resource-b-view",
      ),
    ).toBe(false);
  });

  it("does not let a tenant A administrator change a tenant B membership", async () => {
    const { service, statusWrites } = createService();

    await expect(
      service.updateUserStatus(tenantA, {
        id: tenantB.userId,
        status: "disabled",
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(statusWrites).toEqual([]);
  });

  it("allows the same resource code to exist independently in two tenants", async () => {
    const { resources, service } = createService();
    const body = {
      type: "MENU",
      name: "共享报表",
      code: "shared:report:view",
      routePath: "/shared-report",
      routeName: "shared-report",
      componentKey: "shared-report.view",
    };

    await service.createSystemResource(tenantA, body);
    await service.createSystemResource(tenantB, body);

    expect(
      resources.filter((item) => item.code === body.code).map((item) => item.tenantId).sort(),
    ).toEqual(["tenant-a", "tenant-b"]);
  });

  it("builds runtime resources only from the current tenant membership roles", async () => {
    const { service } = createService();

    const result = await service.runtimeResources(tenantA, {
      currentUserId: tenantB.userId,
    });

    expect(result.permissions).toContain("shared:dashboard:view");
    expect(result.permissions).not.toContain("resource-b-view");
    expect(result.routes.map((route) => route.id)).toEqual(["resource-a-view"]);
  });

  it("replaces multiple roles through the current tenant MembershipRole relation", async () => {
    const { memberships, service } = createService();

    await service.updateUserRoles(tenantA, tenantA.userId, [
      "role-a-admin",
      "role-a-auditor",
    ]);

    const membership = memberships.find((item) => item.id === tenantA.membershipId)!;
    expect(membership.primaryRoleId).toBe("role-a-admin");
    expect(membership.roleAssignments.map((item) => item.roleId)).toEqual([
      "role-a-admin",
      "role-a-auditor",
    ]);
  });

  it("rejects a role from another tenant before replacing membership roles", async () => {
    const { memberships, service } = createService();

    await expect(
      service.updateUserRoles(tenantA, tenantA.userId, ["role-a-admin", "role-b-admin"]),
    ).rejects.toBeInstanceOf(NotFoundException);
    const membership = memberships.find((item) => item.id === tenantA.membershipId)!;
    expect(membership.roleAssignments.map((item) => item.roleId)).toEqual(["role-a-admin"]);
  });

  it("does not count an active but expired membership in role members", async () => {
    const { memberships, service } = createService();
    const membership = memberships.find((item) => item.id === tenantA.membershipId)!;
    membership.expiresAt = new Date("2000-01-01T00:00:00.000Z");

    const result = await service.accessControl(tenantA);

    expect(result.roles.find((role) => role.id === "role-a-admin")?.members).toBe(0);
  });
});
