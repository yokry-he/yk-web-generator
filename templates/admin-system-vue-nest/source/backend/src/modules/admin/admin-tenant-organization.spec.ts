import { ForbiddenException, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { tsImport } from "tsx/esm/api";
import { beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "../../common/tenant/tenant-context";
import type { PrismaService } from "../../database/prisma.service";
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
  prisma?: PrismaService,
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

interface OrganizationRecord {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  shortName: string | null;
  parentId: string | null;
  path: string;
  depth: number;
  sortOrder: number;
  status: string;
}

interface DepartmentRecord {
  id: string;
  tenantId: string;
  organizationId: string;
  code: string;
  name: string;
  parentId: string | null;
  path: string;
  depth: number;
  sortOrder: number;
  status: string;
}

interface EmployeeRecord {
  id: string;
  tenantId: string;
  organizationId: string;
  departmentId: string | null;
  membershipId: string | null;
  employeeNo: string;
  name: string;
  title: string | null;
  phone: string;
  email: string | null;
  status: string;
}

interface MembershipRecord {
  id: string;
  tenantId: string;
  userId: string;
  primaryRole?: { name: string } | null;
  user?: { id: string; email: string } | null;
}

interface MembershipRoleRecord {
  tenantId: string;
  membershipId: string;
  roleId: string;
}

function createOrganizationFixture(tenant: TenantContext, suffix: "a" | "b") {
  return {
    id: `org-${suffix}-root`,
    tenantId: tenant.tenantId,
    code: "101",
    name: `租户 ${suffix.toUpperCase()} 总部`,
    shortName: `${suffix.toUpperCase()} 总部`,
    parentId: null,
    path: "/101",
    depth: 1,
    sortOrder: 10,
    status: "active",
  };
}

function applyNotFilter<T extends { id: string }>(records: T[], notId?: string) {
  return notId ? records.filter((item) => item.id !== notId) : records;
}

function assertNoTenantRelationWrite(model: string, data: Record<string, unknown>) {
  const relationFields = ["parent", "organization", "department", "membership"];
  const writtenRelation = relationFields.find((field) => Object.hasOwn(data, field));
  if (writtenRelation) {
    throw new Error(`租户模型 ${model} 禁止写入关系字段：${writtenRelation}`);
  }
}

function createService() {
  const organizations: OrganizationRecord[] = [
    createOrganizationFixture(tenantA, "a"),
    createOrganizationFixture(tenantB, "b"),
    {
      id: "org-a-sibling-prefix",
      tenantId: tenantA.tenantId,
      code: "1010",
      name: "相似前缀组织",
      shortName: "相似前缀",
      parentId: null,
      path: "/1010",
      depth: 1,
      sortOrder: 20,
      status: "active",
    },
  ];
  const departments: DepartmentRecord[] = [
    {
      id: "dept-b-root",
      tenantId: tenantB.tenantId,
      organizationId: "org-b-root",
      code: "OPS",
      name: "运营部",
      parentId: null,
      path: "/101/OPS",
      depth: 1,
      sortOrder: 10,
      status: "active",
    },
  ];
  const memberships: MembershipRecord[] = [
    {
      id: tenantA.membershipId,
      tenantId: tenantA.tenantId,
      userId: tenantA.userId,
      primaryRole: { name: "A 管理员" },
      user: { id: tenantA.userId, email: "a@example.com" },
    },
    {
      id: "membership-a-member",
      tenantId: tenantA.tenantId,
      userId: "user-a-member",
      primaryRole: { name: "A 成员" },
      user: { id: "user-a-member", email: "a.member@example.com" },
    },
    {
      id: tenantB.membershipId,
      tenantId: tenantB.tenantId,
      userId: tenantB.userId,
      primaryRole: { name: "B 管理员" },
      user: { id: tenantB.userId, email: "b@example.com" },
    },
  ];
  const employees: EmployeeRecord[] = [
    {
      id: "emp-a-admin",
      tenantId: tenantA.tenantId,
      organizationId: "org-a-root",
      departmentId: null,
      membershipId: tenantA.membershipId,
      employeeNo: "A001",
      name: "A 管理员",
      title: "负责人",
      phone: "13800000001",
      email: "a@example.com",
      status: "active",
    },
    {
      id: "emp-b-admin",
      tenantId: tenantB.tenantId,
      organizationId: "org-b-root",
      departmentId: null,
      membershipId: tenantB.membershipId,
      employeeNo: "B001",
      name: "B 管理员",
      title: "负责人",
      phone: "13800000002",
      email: "b@example.com",
      status: "active",
    },
    {
      id: "emp-a-sibling-prefix",
      tenantId: tenantA.tenantId,
      organizationId: "org-a-sibling-prefix",
      departmentId: null,
      membershipId: null,
      employeeNo: "A999",
      name: "相似前缀员工",
      title: "不应可见",
      phone: "13800000999",
      email: "prefix@example.com",
      status: "active",
    },
  ];
  const membershipRoles: MembershipRoleRecord[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];

  const tenantDb = {
    forTenant(tenant: TenantContext) {
      const ownOrganizations = () => organizations.filter((item) => item.tenantId === tenant.tenantId);
      const ownDepartments = () => departments.filter((item) => item.tenantId === tenant.tenantId);
      const ownEmployees = () => employees.filter((item) => item.tenantId === tenant.tenantId);
      const ownMemberships = () => memberships.filter((item) => item.tenantId === tenant.tenantId);

      return {
        organization: {
          findMany: async (args?: {
            where?: {
              id?: { in: string[] };
              path?: { startsWith: string };
              status?: string;
            };
          }) => {
            let result = ownOrganizations();
            if (args?.where?.id?.in) result = result.filter((item) => args.where?.id?.in.includes(item.id));
            if (args?.where?.path?.startsWith) {
              result = result.filter((item) => item.path.startsWith(args.where?.path?.startsWith ?? ""));
            }
            if (args?.where?.status) result = result.filter((item) => item.status === args.where?.status);
            return result;
          },
          findFirst: async (args?: {
            where?: {
              OR?: Array<{ id?: string; code?: string }>;
              parentId?: string | null;
              name?: string;
              code?: string;
              id?: { not?: string };
            };
            select?: { sortOrder?: boolean };
          }) => {
            let result = ownOrganizations();
            if (args?.where?.OR) {
              result = result.filter((item) =>
                args.where?.OR?.some(
                  (condition) =>
                    (!condition.id || item.id === condition.id) &&
                    (!condition.code || item.code === condition.code),
                ),
              );
            }
            if ("parentId" in (args?.where ?? {})) {
              result = result.filter((item) => item.parentId === args?.where?.parentId);
            }
            if (args?.where?.name) result = result.filter((item) => item.name === args.where?.name);
            if (args?.where?.code) result = result.filter((item) => item.code === args.where?.code);
            result = applyNotFilter(result, args?.where?.id?.not);
            const found = result.sort((left, right) => right.sortOrder - left.sortOrder)[0] ?? null;
            return args?.select?.sortOrder && found ? { sortOrder: found.sortOrder } : found;
          },
          findUnique: async ({ where }: { where: { id?: string; code?: string } }) =>
            ownOrganizations().find(
              (item) => (!where.id || item.id === where.id) && (!where.code || item.code === where.code),
            ) ?? null,
          create: async ({ data }: { data: Record<string, unknown> }) => {
            assertNoTenantRelationWrite("Organization", data);
            const created = { ...data, tenantId: tenant.tenantId } as OrganizationRecord;
            organizations.push(created);
            return created;
          },
          update: async ({ where, data }: { where: { id: string }; data: Partial<OrganizationRecord> }) => {
            const organization = ownOrganizations().find((item) => item.id === where.id);
            if (!organization) throw new Error("测试组织不存在");
            Object.assign(organization, data);
            return organization;
          },
        },
        department: {
          findMany: async (args?: {
            where?: {
              organizationId?: string | { in: string[] };
              status?: string;
            };
          }) => {
            let result = ownDepartments();
            const organizationId = args?.where?.organizationId;
            if (typeof organizationId === "string") {
              result = result.filter((item) => item.organizationId === organizationId);
            } else if (organizationId?.in) {
              result = result.filter((item) => organizationId.in.includes(item.organizationId));
            }
            if (args?.where?.status) result = result.filter((item) => item.status === args.where?.status);
            return result;
          },
          findFirst: async (args?: {
            where?: {
              organizationId?: string;
              parentId?: string | null;
              code?: string;
              name?: string;
              id?: { not?: string };
            };
            select?: { sortOrder?: boolean };
          }) => {
            let result = ownDepartments();
            if (args?.where?.organizationId) {
              result = result.filter((item) => item.organizationId === args.where?.organizationId);
            }
            if ("parentId" in (args?.where ?? {})) {
              result = result.filter((item) => item.parentId === args?.where?.parentId);
            }
            if (args?.where?.code) result = result.filter((item) => item.code === args.where?.code);
            if (args?.where?.name) result = result.filter((item) => item.name === args.where?.name);
            result = applyNotFilter(result, args?.where?.id?.not);
            const found = result.sort((left, right) => right.sortOrder - left.sortOrder)[0] ?? null;
            return args?.select?.sortOrder && found ? { sortOrder: found.sortOrder } : found;
          },
          findUnique: async ({ where }: { where: { id: string } }) => {
            const department = ownDepartments().find((item) => item.id === where.id);
            const organization = department
              ? ownOrganizations().find((item) => item.id === department.organizationId)
              : null;
            return department && organization ? { ...department, organization } : null;
          },
          create: async ({ data }: { data: Record<string, unknown> }) => {
            assertNoTenantRelationWrite("Department", data);
            const created = { ...data, tenantId: tenant.tenantId } as DepartmentRecord;
            departments.push(created);
            return created;
          },
          update: async ({ where, data }: { where: { id: string }; data: Partial<DepartmentRecord> }) => {
            const department = ownDepartments().find((item) => item.id === where.id);
            if (!department) throw new Error("测试部门不存在");
            Object.assign(department, data);
            return department;
          },
        },
        tenantMembership: {
          findUnique: async ({ where }: { where: { id: string } }) =>
            ownMemberships().find((item) => item.id === where.id) ?? null,
          findFirst: async ({ where }: { where: { id?: string; userId?: string } }) =>
            ownMemberships().find(
              (item) => (!where.id || item.id === where.id) && (!where.userId || item.userId === where.userId),
            ) ?? null,
        },
        membershipRole: {
          findMany: async () => membershipRoles.filter((item) => item.tenantId === tenant.tenantId),
        },
        role: {
          findMany: async () => [],
        },
        employee: {
          findMany: async (args?: {
            where?: {
              organizationId?: { in: string[] };
              status?: { not: string };
            };
          }) => {
            let result = ownEmployees();
            if (args?.where?.organizationId?.in) {
              result = result.filter((item) => args.where?.organizationId?.in.includes(item.organizationId));
            }
            if (args?.where?.status?.not) {
              result = result.filter((item) => item.status !== args.where?.status?.not);
            }
            return result.map((employee) => ({
              ...employee,
              membership: employee.membershipId
                ? (ownMemberships().find((membership) => membership.id === employee.membershipId) ?? null)
                : null,
            }));
          },
          findFirst: async (args?: {
            where?: {
              membershipId?: string;
              organizationId?: string;
              employeeNo?: string;
              phone?: string;
              email?: string;
              id?: { not?: string };
            };
          }) => {
            let result = ownEmployees();
            if (args?.where?.membershipId) result = result.filter((item) => item.membershipId === args.where?.membershipId);
            if (args?.where?.organizationId) result = result.filter((item) => item.organizationId === args.where?.organizationId);
            if (args?.where?.employeeNo) result = result.filter((item) => item.employeeNo === args.where?.employeeNo);
            if (args?.where?.phone) result = result.filter((item) => item.phone === args.where?.phone);
            if (args?.where?.email) result = result.filter((item) => item.email === args.where?.email);
            result = applyNotFilter(result, args?.where?.id?.not);
            const employee = result[0] ?? null;
            const organization = employee
              ? ownOrganizations().find((item) => item.id === employee.organizationId)
              : null;
            return employee && organization ? { ...employee, organization } : employee;
          },
          findUnique: async ({ where }: { where: { id: string } }) => {
            const employee = ownEmployees().find((item) => item.id === where.id);
            const organization = employee
              ? ownOrganizations().find((item) => item.id === employee.organizationId)
              : null;
            return employee && organization ? { ...employee, organization } : null;
          },
          create: async ({ data }: { data: Record<string, unknown> }) => {
            assertNoTenantRelationWrite("Employee", data);
            const created = {
              ...data,
              tenantId: tenant.tenantId,
            } as EmployeeRecord;
            employees.push(created);
            return created;
          },
          update: async ({ where, data }: { where: { id: string }; data: Partial<EmployeeRecord> }) => {
            const employee = ownEmployees().find((item) => item.id === where.id);
            if (!employee) throw new Error("测试员工不存在");
            Object.assign(employee, data);
            return employee;
          },
        },
        auditLog: {
          create: async ({ data }: { data: Record<string, unknown> }) => {
            const created = { ...data, tenantId: tenant.tenantId };
            auditLogs.push(created);
            return created;
          },
        },
      };
    },
  } as unknown as TenantPrismaService;

  const prisma = {
    organization: {
      create: async ({ data }: { data: OrganizationRecord }) => {
        const created = { ...data };
        organizations.push(created);
        return created;
      },
    },
    department: {
      create: async ({ data }: { data: DepartmentRecord }) => {
        const created = { ...data };
        departments.push(created);
        return created;
      },
    },
    employee: {
      create: async ({ data }: { data: EmployeeRecord }) => {
        const created = { ...data };
        employees.push(created);
        return created;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { tenantId: string; id: string };
        data: Partial<EmployeeRecord>;
      }) => {
        const employee = employees.find(
          (item) =>
            item.tenantId === where.tenantId &&
            item.id === where.id,
        );
        if (!employee) return { count: 0 };
        Object.assign(employee, data);
        return { count: 1 };
      },
      findFirst: async ({ where }: { where: { tenantId: string; id: string } }) =>
        employees.find((item) => item.tenantId === where.tenantId && item.id === where.id) ?? null,
    },
  } as unknown as PrismaService;

  const accounts = {
    listAccountsForTenant: async (tenant: TenantContext) =>
      memberships.filter((membership) => membership.tenantId === tenant.tenantId),
  } as AccountDirectoryService;
  const permissionCatalog = {} as AdminPermissionCatalogService;

  return {
    auditLogs,
    departments,
    employees,
    organizations,
    service: new AdminService(tenantDb, accounts, permissionCatalog, prisma),
  };
}

describe("AdminService tenant organization isolation", () => {
  beforeAll(async () => {
    ({ AdminService } = await tsImport("./admin.service.ts", {
      parentURL: import.meta.url,
      tsconfig: "./tsconfig.backend.json",
    }));
  });

  it("allows the same organization code in different tenants", async () => {
    const { organizations, service } = createService();

    await service.createOrganization(tenantA, {
      parentOrganizationId: "org-a-root",
      body: { name: "共享编码组织", code: "201", description: "共享" },
    });
    await service.createOrganization(tenantB, {
      parentOrganizationId: "org-b-root",
      body: { name: "共享编码组织", code: "201", description: "共享" },
    });

    expect(organizations.filter((item) => item.code === "201").map((item) => item.tenantId).sort()).toEqual([
      tenantA.tenantId,
      tenantB.tenantId,
    ]);
  });

  it("rejects duplicate organization code within the current tenant", async () => {
    const { service } = createService();

    await service.createOrganization(tenantA, {
      parentOrganizationId: "org-a-root",
      body: { name: "A 子组织", code: "201" },
    });

    await expect(
      service.createOrganization(tenantA, {
        parentOrganizationId: "org-a-root",
        body: { name: "A 子组织二", code: "201" },
      }),
    ).rejects.toMatchObject({
      response: { error: { message: "当前租户内组织编码已存在" } },
    });
  });

  it("does not let tenant A query tenant B organization tree", async () => {
    const { service } = createService();

    await expect(
      service.organizationTree(tenantA, {
        organizationId: "org-b-root",
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("does not treat same-prefix sibling organization paths as descendants", async () => {
    const { service } = createService();

    await expect(
      service.organizationTree(tenantA, {
        organizationId: "org-a-sibling-prefix",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("does not expose employee options from same-prefix sibling organization paths", async () => {
    const { service } = createService();

    const options = await service.userEmployeeOptions(tenantA, {});

    expect(options.map((item) => item.id)).toContain("emp-a-admin");
    expect(options.map((item) => item.id)).not.toContain("emp-a-sibling-prefix");
  });

  it("does not let tenant A create departments or employees under tenant B organization", async () => {
    const { service } = createService();

    await expect(
      service.createDepartment(tenantA, {
        parentType: "organization",
        parentId: "org-b-root",
        body: { name: "非法部门", code: "BAD" },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createEmployee(tenantA, {
        parentType: "organization",
        parentId: "org-b-root",
        body: {
          name: "非法员工",
          employeeNo: "BAD001",
          employee: { phone: "13800000003" },
        },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("only allows employees to bind memberships from the current tenant", async () => {
    const { service } = createService();

    await expect(
      service.createEmployee(tenantA, {
        parentType: "organization",
        parentId: "org-a-root",
        body: {
          name: "跨租户绑定员工",
          employeeNo: "A002",
          employee: { phone: "13800000004", membershipId: tenantB.membershipId },
        },
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it("writes organization activity in the current tenant audit log", async () => {
    const { auditLogs, service } = createService();

    await service.createDepartment(tenantA, {
      parentType: "organization",
      parentId: "org-a-root",
      body: { name: "审计部门", code: "AUD" },
    });

    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]).toMatchObject({
      tenantId: tenantA.tenantId,
      actor: tenantA.userId,
      action: "新增部门",
      target: "审计部门",
    });
  });
});
