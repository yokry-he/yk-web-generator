import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from "@nestjs/common";
import { hash } from "bcryptjs";
import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/prisma/client";
import {
  resolveTenantAuthPermissions,
  resolveTenantAuthRoles,
} from "../../common/tenant-auth-permissions";
import type { TenantContext } from "../../common/tenant/tenant-context";
import { PrismaService } from "../../database/prisma.service";
import {
  TenantPrismaService,
  type TenantPrismaClient,
} from "../../database/tenant-prisma.service";
import {
  normalizeDepartmentInput,
  normalizeEmployeeInput,
  normalizeOrderInput,
  normalizeOrganizationInput,
  normalizeRoleInput,
  normalizeSettingsInput,
  normalizeSystemResourceInput,
  normalizeUserInput,
  normalizeUserPasswordInput,
  orderStatuses,
  roleStatuses,
  systemResourceTypes,
  userStatuses,
} from "../../domain/admin-policy";
import { AccountDirectoryService } from "../accounts/account-directory.service";

type DefaultSettingsData = Omit<
  Prisma.AdminSettingUncheckedCreateInput,
  "id" | "tenantId" | "key"
>;

/**
 * 平台级 Permission 字典没有 tenantId，只能由一个显式控制面边界访问。
 * 角色先通过 tenant-scoped client 验证或创建，随后本服务再次按 tenantId 校验角色，
 * 才能读取或改写 RolePermission，避免平台级关联表成为跨租户旁路。
 */
@Injectable()
export class AdminPermissionCatalogService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async ensure(names: string[]) {
    return Promise.all(
      names.map((name) =>
        this.prisma.permission.upsert({
          where: { name },
          update: {
            code: `admin:${name}`,
            group: name,
          },
          create: {
            name,
            code: `admin:${name}`,
            group: name,
          },
          select: { id: true, name: true },
        }),
      ),
    );
  }

  /**
   * RolePermission 本身没有 tenantId，无法进入 TenantPrismaService 白名单。
   * 每次访问前都以 tenantId + roleIds 重新验证角色集合，禁止调用方用其他租户角色 ID
   * 读取或改写平台权限关系。
   */
  async listForTenantRoles(tenant: TenantContext, roleIds: string[]) {
    if (!roleIds.length) return [];
    const scopedRoles = await this.prisma.role.findMany({
      where: { tenantId: tenant.tenantId, id: { in: roleIds } },
      select: { id: true },
    });
    if (scopedRoles.length !== roleIds.length) throw new NotFoundException("角色不存在");
    return this.prisma.rolePermission.findMany({
      where: { roleId: { in: roleIds } },
      include: { permission: true },
      orderBy: [{ roleId: "asc" }, { permissionId: "asc" }],
    });
  }

  async replaceForTenantRole(
    tenant: TenantContext,
    roleId: string,
    names: string[],
  ) {
    const permissions = await this.ensure(names);
    await this.prisma.$transaction(async (tx) => {
      const role = await tx.role.findUnique({
        where: { tenantId_id: { tenantId: tenant.tenantId, id: roleId } },
        select: { id: true },
      });
      if (!role) throw new NotFoundException("角色不存在");
      await tx.rolePermission.deleteMany({ where: { roleId } });
      if (permissions.length) {
        await tx.rolePermission.createMany({
          data: permissions.map((permission) => ({
            roleId,
            permissionId: permission.id,
          })),
        });
      }
    });
    return permissions;
  }
}

@Injectable()
export class AdminService {
  constructor(
    @Inject(TenantPrismaService) private readonly tenantDb: TenantPrismaService,
    @Inject(AccountDirectoryService) private readonly accounts: AccountDirectoryService,
    @Inject(AdminPermissionCatalogService)
    private readonly permissionCatalog: AdminPermissionCatalogService,
    @Optional() @Inject(PrismaService) private readonly prisma?: PrismaService,
  ) {}

  async dashboardOverview(tenant: TenantContext) {
    const db = this.tenantDb.forTenant(tenant);
    const [metrics, trendPoints, queues] = await Promise.all([
      db.dashboardMetric.findMany({ orderBy: { sortOrder: "asc" } }),
      db.dashboardTrendPoint.findMany({ orderBy: { sortOrder: "asc" } }),
      db.dashboardQueueItem.findMany({ orderBy: { sortOrder: "asc" } }),
    ]);

    return {
      metrics: metrics.map((metric) => ({
        key: metric.key,
        label: metric.label,
        value: metric.value,
        delta: metric.delta,
        tone: metric.tone,
        chartType: metric.chartType,
        chartValue: metric.chartValue ?? undefined,
        series: Array.isArray(metric.series) ? metric.series : [],
      })),
      trendPoints: trendPoints.map(({ label, orders, revenue, exceptionRate }) => ({
        label,
        orders,
        revenue,
        exceptionRate,
      })),
      queues: queues.map(({ label, count, tone }) => ({
        label,
        count,
        tone,
      })),
    };
  }

  orders(tenant: TenantContext) {
    const db = this.tenantDb.forTenant(tenant);
    return db.order.findMany({ orderBy: { createdOn: "desc" } });
  }

  customers(tenant: TenantContext) {
    const db = this.tenantDb.forTenant(tenant);
    return db.customer.findMany({ orderBy: { updatedAt: "desc" } });
  }

  async accessControl(tenant: TenantContext) {
    const db = this.tenantDb.forTenant(tenant);
    const [memberships, roles, assignments, employees, roleResources, resources, auditLogs] =
      await Promise.all([
      this.accounts.listAccountsForTenant(tenant),
      db.role.findMany({
        orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      }),
      db.membershipRole.findMany({
        orderBy: [{ assignedAt: "asc" }, { roleId: "asc" }],
      }),
      db.employee.findMany({
        orderBy: [{ organizationId: "asc" }, { departmentId: "asc" }, { employeeNo: "asc" }],
      }),
      db.roleResource.findMany({ orderBy: [{ roleId: "asc" }, { resourceId: "asc" }] }),
      db.systemResource.findMany({ orderBy: [{ depth: "asc" }, { sortOrder: "asc" }] }),
      db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 80 }),
    ]);

    const roleIds = roles.map((role) => role.id);
    const [rolePermissions, organizations, departments] = await Promise.all([
      this.permissionCatalog.listForTenantRoles(tenant, roleIds),
      db.organization.findMany({
        where: { id: { in: Array.from(new Set(employees.map((employee) => employee.organizationId))) } },
      }),
      db.department.findMany({
        where: {
          id: {
            in: Array.from(
              new Set(employees.flatMap((employee) => (employee.departmentId ? [employee.departmentId] : []))),
            ),
          },
        },
      }),
    ]);

    const roleById = new Map(roles.map((role) => [role.id, role]));
    const assignmentDetails = assignments.flatMap((assignment) => {
      const role = roleById.get(assignment.roleId);
      return role ? [{ ...assignment, role }] : [];
    });
    const organizationById = new Map(organizations.map((organization) => [organization.id, organization]));
    const departmentById = new Map(departments.map((department) => [department.id, department]));
    const resourceById = new Map(resources.map((resource) => [resource.id, resource]));
    const permissionsByRole = new Map<string, string[]>();
    for (const item of rolePermissions) {
      const names = permissionsByRole.get(item.roleId) ?? [];
      names.push(item.permission.name);
      permissionsByRole.set(item.roleId, names);
    }
    const resourcesByRole = new Map<string, typeof resources>();
    for (const item of roleResources) {
      const resource = resourceById.get(item.resourceId);
      if (!resource) continue;
      const current = resourcesByRole.get(item.roleId) ?? [];
      current.push(resource);
      resourcesByRole.set(item.roleId, current);
    }

    const assignmentsByMembership = new Map<string, typeof assignmentDetails>();
    for (const assignment of assignmentDetails) {
      const current = assignmentsByMembership.get(assignment.membershipId) ?? [];
      current.push(assignment);
      assignmentsByMembership.set(assignment.membershipId, current);
    }
    const employeeByMembership = new Map(
      employees
        .filter((employee) => employee.membershipId)
        .map((employee) => [employee.membershipId as string, employee]),
    );
    const now = new Date();
    const activeMembershipIds = new Set(
      memberships
        .filter(
          (membership) =>
            membership.status === "active" &&
            (membership.expiresAt === null || membership.expiresAt > now),
        )
        .map((membership) => membership.id),
    );

    return {
      users: memberships.map((membership) => {
        const assignedRoles = this.orderMembershipRoles(
          membership.primaryRoleId,
          assignmentsByMembership.get(membership.id) ?? [],
        );
        const employee = employeeByMembership.get(membership.id);
        return {
          id: membership.user.id,
          name: membership.user.name,
          email: membership.user.email,
          phone: membership.user.phone,
          status: membership.status,
          roleId: assignedRoles[0]?.id ?? null,
          roleIds: assignedRoles.map((role) => role.id),
          roleName: assignedRoles.map((role) => role.name).join("、"),
          roleNames: assignedRoles.map((role) => role.name),
          employeeId: employee?.id ?? null,
          employeeName: employee?.name ?? "未绑定员工",
          employeeNo: employee?.employeeNo ?? "-",
          employeeTitle: employee?.title ?? "-",
          employeePhone: employee?.phone ?? "-",
          employeeEmail: employee?.email ?? "-",
          employeeStatus: employee?.status ?? "-",
          organizationName: employee
            ? (organizationById.get(employee.organizationId)?.name ?? "-")
            : "-",
          departmentName: employee?.departmentId
            ? (departmentById.get(employee.departmentId)?.name ?? "-")
            : "直属组织",
          createdAt: membership.user.createdAt.toISOString().slice(0, 10),
        };
      }),
      roles: roles.map((role) => ({
        id: role.id,
        name: role.name,
        // 角色人数只统计当前租户内仍有效的成员授权，并按 membership 去重。
        members: new Set(
          assignmentDetails
            .filter(
              (assignment) =>
                assignment.roleId === role.id &&
                assignment.role.status === "active" &&
                activeMembershipIds.has(assignment.membershipId),
            )
            .map((assignment) => assignment.membershipId),
        ).size,
        scope: role.scope,
        status: role.status,
        permissions: permissionsByRole.get(role.id) ?? [],
        resourceIds: (resourcesByRole.get(role.id) ?? []).map((resource) => resource.id),
        resourceCodes: (resourcesByRole.get(role.id) ?? []).map((resource) => resource.code),
        resourceNames: (resourcesByRole.get(role.id) ?? []).map((resource) => resource.name),
      })),
      auditLogs: auditLogs.map(({ id, actor, action, target, time }) => ({
        id,
        actor,
        action,
        target,
        time,
      })),
    };
  }

  async systemResources(tenant: TenantContext) {
    const db = this.tenantDb.forTenant(tenant);
    const resources = await db.systemResource.findMany({
      orderBy: [{ depth: "asc" }, { sortOrder: "asc" }, { code: "asc" }],
    });
    const flat = resources.map((resource) => this.serializeSystemResource(resource));
    return {
      resources: this.composeSystemResourceTree(flat),
      flat,
      types: Array.from(systemResourceTypes),
    };
  }

  async runtimeResources(tenant: TenantContext, _input: { currentUserId?: string } = {}) {
    const db = this.tenantDb.forTenant(tenant);
    const membership = await db.tenantMembership.findFirst({
      where: {
        id: tenant.membershipId,
        userId: tenant.userId,
        status: "active",
      },
    });
    if (!membership) throw new NotFoundException("租户成员不存在");

    const assignments = await db.membershipRole.findMany({
      where: { membershipId: membership.id },
      orderBy: [{ assignedAt: "asc" }, { roleId: "asc" }],
    });
    const assignedRoleIds = Array.from(new Set(assignments.map((assignment) => assignment.roleId)));
    const scopedRoles = await db.role.findMany({ where: { id: { in: assignedRoleIds } } });
    const activeRoleIds = scopedRoles
      .filter((role) => role.status === "active")
      .map((role) => role.id);
    const [roleResources, rolePermissions] = await Promise.all([
      db.roleResource.findMany({ where: { roleId: { in: activeRoleIds } } }),
      this.permissionCatalog.listForTenantRoles(tenant, activeRoleIds),
    ]);
    const resourceIds = Array.from(new Set(roleResources.map((item) => item.resourceId)));
    const scopedResources = await db.systemResource.findMany({
      where: { id: { in: resourceIds }, enabled: true },
    });
    const resourceById = new Map(scopedResources.map((resource) => [resource.id, resource]));
    const permissionsByRole = new Map<string, typeof rolePermissions>();
    for (const item of rolePermissions) {
      const current = permissionsByRole.get(item.roleId) ?? [];
      current.push(item);
      permissionsByRole.set(item.roleId, current);
    }
    const resourcesByRole = new Map<string, typeof roleResources>();
    for (const item of roleResources) {
      if (!resourceById.has(item.resourceId)) continue;
      const current = resourcesByRole.get(item.roleId) ?? [];
      current.push(item);
      resourcesByRole.set(item.roleId, current);
    }
    const roleById = new Map(
      scopedRoles.map((role) => [
        role.id,
        {
          ...role,
          permissions: (permissionsByRole.get(role.id) ?? []).map((item) => ({
            permission: { name: item.permission.name },
          })),
          resources: (resourcesByRole.get(role.id) ?? []).flatMap((item) => {
            const resource = resourceById.get(item.resourceId);
            return resource ? [{ tenantId: item.tenantId, resource }] : [];
          }),
        },
      ]),
    );
    const roles = resolveTenantAuthRoles({
      tenantId: tenant.tenantId,
      primaryRoleId: membership.primaryRoleId,
      roleAssignments: assignments.flatMap((assignment) => {
        const role = roleById.get(assignment.roleId);
        return role ? [{ ...assignment, role }] : [];
      }),
    });
    const resourcesById = new Map(
      roles
        .flatMap((role) => role.resources.map((item) => item.resource))
        .filter((resource) => resource.tenantId === tenant.tenantId && resource.enabled)
        .map((resource) => [resource.id, this.serializeSystemResource(resource)]),
    );
    const resources = Array.from(resourcesById.values()).sort(
      (left, right) =>
        left.depth - right.depth ||
        left.sortOrder - right.sortOrder ||
        left.code.localeCompare(right.code),
    );

    return {
      menus: this.composeSystemResourceTree(
        resources.filter(
          (resource) =>
            resource.visible &&
            (resource.type === "DIRECTORY" || resource.type === "MENU"),
        ),
      ),
      routes: resources.filter((resource) => resource.type === "MENU"),
      permissions: resolveTenantAuthPermissions(roles, tenant.tenantId),
    };
  }

  async createSystemResource(tenant: TenantContext, input: unknown) {
    const { errors, value } = normalizeSystemResourceInput(input as Record<string, unknown>);
    if (errors.length) this.throwValidation("资源数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    await this.ensureSystemResourceCodeAvailable(db, value.code);
    const parent = value.parentId ? await this.getSystemResource(db, value.parentId) : null;
    this.ensureResourceParentAllowed(parent?.type ?? null, value.type);
    const created = await db.systemResource.create({
      data: {
        id: `resource-${Date.now()}-${randomUUID().slice(0, 8)}`,
        tenantId: tenant.tenantId,
        ...value,
        path: parent ? `${parent.path}/${value.code}` : `/${value.code}`,
        depth: parent ? parent.depth + 1 : 1,
      },
    });
    await this.appendActivity(tenant, "新增系统资源", `${created.name}: ${created.code}`);
    return this.systemResources(tenant);
  }

  async updateSystemResource(tenant: TenantContext, id: string, input: unknown) {
    const { errors, value } = normalizeSystemResourceInput(input as Record<string, unknown>);
    if (errors.length) this.throwValidation("资源数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    const resource = await this.getSystemResource(db, id);
    if (value.code !== resource.code) {
      this.throwValidation("资源编码暂不支持在编辑中修改", [
        "编码变更会影响下级资源 path、角色授权、按钮权限和后端 API 校验，请通过专门的编码迁移流程处理",
      ]);
    }
    if (value.parentId !== resource.parentId) {
      this.throwValidation("父级资源暂不支持在编辑中修改", [
        "移动节点会影响整棵子树 path 和路由层级，请通过专门的移动节点功能处理",
      ]);
    }
    const childrenCount = await db.systemResource.count({ where: { parentId: id } });
    if (childrenCount > 0 && value.type === "ACTION") {
      this.throwValidation("已有下级资源的节点不能改为功能类型");
    }
    const parent = value.parentId ? await this.getSystemResource(db, value.parentId) : null;
    this.ensureResourceParentAllowed(parent?.type ?? null, value.type);
    await db.systemResource.update({
      where: { id },
      data: {
        type: value.type,
        name: value.name,
        routePath: value.routePath,
        routeName: value.routeName,
        componentKey: value.componentKey,
        redirect: value.redirect,
        icon: value.icon,
        sortOrder: value.sortOrder,
        visible: value.visible,
        enabled: value.enabled,
        keepAlive: value.keepAlive,
        externalLink: value.externalLink,
        description: value.description,
      },
    });
    await this.appendActivity(tenant, "编辑系统资源", `${value.name}: ${value.code}`);
    return this.systemResources(tenant);
  }

  async deleteSystemResource(tenant: TenantContext, id: string) {
    const db = this.tenantDb.forTenant(tenant);
    const resource = await this.getSystemResource(db, id);
    const childrenCount = await db.systemResource.count({ where: { parentId: id } });
    if (childrenCount > 0) {
      this.throwValidation("请先删除或移动下级资源", ["当前资源存在下级目录、菜单、功能组或功能"]);
    }
    await db.systemResource.delete({ where: { id } });
    await this.appendActivity(tenant, "删除系统资源", `${resource.name}: ${resource.code}`);
    return this.systemResources(tenant);
  }

  async updateRoleResources(tenant: TenantContext, id: string, resourceIdsInput: unknown) {
    if (!Array.isArray(resourceIdsInput)) this.throwValidation("resourceIds 必须是数组");
    const resourceIds = Array.from(
      new Set(resourceIdsInput.map((resourceId) => String(resourceId).trim()).filter(Boolean)),
    );
    const db = this.tenantDb.forTenant(tenant);
    const [role, previousAssignments] = await Promise.all([
      db.role.findUnique({ where: { id } }),
      db.roleResource.findMany({ where: { roleId: id } }),
    ]);
    if (!role) throw new NotFoundException("角色不存在");
    const previousResourceIds = previousAssignments.map((item) => item.resourceId);
    const allResourceIds = Array.from(new Set([...resourceIds, ...previousResourceIds]));
    const allResources = await db.systemResource.findMany({ where: { id: { in: allResourceIds } } });
    const resourceById = new Map(allResources.map((resource) => [resource.id, resource]));
    const resources = resourceIds.flatMap((resourceId) => {
      const resource = resourceById.get(resourceId);
      return resource ? [resource] : [];
    });
    // 数量不一致也按 404 处理，避免通过其他租户 ID 探测资源是否存在。
    if (resources.length !== resourceIds.length) throw new NotFoundException("系统资源不存在");
    if (resources.some((resource) => !resource.enabled)) this.throwValidation("不能授予已停用资源");

    const previousIds = new Set(previousAssignments.map((item) => item.resourceId));
    const nextIds = new Set(resourceIds);
    const added = resources.filter((resource) => !previousIds.has(resource.id));
    const removed = previousAssignments.flatMap((item) => {
      const resource = resourceById.get(item.resourceId);
      return resource && !nextIds.has(resource.id) ? [resource] : [];
    });

    await db.roleResource.deleteMany({ where: { roleId: id } });
    if (resourceIds.length) {
      await db.roleResource.createMany({
        data: resourceIds.map((resourceId) => ({
          tenantId: tenant.tenantId,
          roleId: id,
          resourceId,
        })),
      });
    }
    await this.appendActivity(tenant, "更新角色资源", `${role.name}: +${added.length} / -${removed.length}`);
    return {
      ...(await this.systemResources(tenant)),
      changes: {
        added: added.map((resource) => this.serializeSystemResource(resource)),
        removed: removed.map((resource) => this.serializeSystemResource(resource)),
      },
    };
  }

  async userEmployeeOptions(tenant: TenantContext, input: { userId?: string }) {
    const db = this.tenantDb.forTenant(tenant);
    const currentEmployee = await db.employee.findFirst({
      where: { membershipId: tenant.membershipId },
    });
    if (!currentEmployee) throw new NotFoundException("当前登录人尚未绑定员工档案");
    const currentOrganization = await db.organization.findUnique({
      where: { id: currentEmployee.organizationId },
    });
    if (!currentOrganization) throw new NotFoundException("当前组织不存在");

    const organizations = (
      await db.organization.findMany({
        where: { path: { startsWith: currentOrganization.path } },
        orderBy: [{ depth: "asc" }, { sortOrder: "asc" }],
      })
    ).filter((organization) =>
      this.isSameOrDescendantPath(currentOrganization.path, organization.path),
    );
    const organizationIds = organizations.map((organization) => organization.id);

    const [employees, memberships, assignments] = await Promise.all([
      db.employee.findMany({
        where: { organizationId: { in: organizationIds } },
        orderBy: [{ organizationId: "asc" }, { departmentId: "asc" }, { employeeNo: "asc" }],
      }),
      this.accounts.listAccountsForTenant(tenant),
      db.membershipRole.findMany({
        orderBy: [{ assignedAt: "asc" }, { roleId: "asc" }],
      }),
    ]);
    const [departments, roles] = await Promise.all([
      db.department.findMany({
        where: {
          id: {
            in: Array.from(
              new Set(employees.flatMap((employee) => (employee.departmentId ? [employee.departmentId] : []))),
            ),
          },
        },
      }),
      db.role.findMany({
        where: { id: { in: Array.from(new Set(assignments.map((assignment) => assignment.roleId))) } },
      }),
    ]);
    const organizationById = new Map(organizations.map((organization) => [organization.id, organization]));
    const departmentById = new Map(departments.map((department) => [department.id, department]));
    const roleById = new Map(roles.map((role) => [role.id, role]));
    const membershipById = new Map(memberships.map((membership) => [membership.id, membership]));
    const targetMembership = input.userId
      ? memberships.find((membership) => membership.userId === input.userId)
      : undefined;
    const roleNamesByMembership = new Map<string, string[]>();
    for (const assignment of assignments) {
      const role = roleById.get(assignment.roleId);
      if (!role) continue;
      const names = roleNamesByMembership.get(assignment.membershipId) ?? [];
      names.push(role.name);
      roleNamesByMembership.set(assignment.membershipId, names);
    }

    return employees.map((employee) => {
      const boundMembership = employee.membershipId
        ? membershipById.get(employee.membershipId)
        : undefined;
      const boundToCurrentUser = employee.membershipId === targetMembership?.id;
      const boundToOtherUser = Boolean(employee.membershipId && !boundToCurrentUser);
      return {
        id: employee.id,
        name: employee.name,
        employeeNo: employee.employeeNo,
        title: employee.title ?? "-",
        phone: employee.phone ?? "-",
        email: employee.email ?? "-",
        status: employee.status,
        organizationName: organizationById.get(employee.organizationId)?.name ?? "-",
        departmentName: employee.departmentId
          ? (departmentById.get(employee.departmentId)?.name ?? "-")
          : "直属组织",
        boundUserId: boundMembership?.userId ?? null,
        boundUserName: boundMembership?.user.name ?? "",
        boundUserEmail: boundMembership?.user.email ?? "",
        boundRoleName: employee.membershipId
          ? (roleNamesByMembership.get(employee.membershipId) ?? []).join("、")
          : "",
        selectable: !boundToOtherUser,
        selectedByCurrentUser: boundToCurrentUser,
      };
    });
  }

  async createUser(tenant: TenantContext, input: { body: unknown }) {
    const { errors, value } = normalizeUserInput(input.body as Record<string, unknown>, "create");
    if (errors.length) this.throwValidation("用户信息不完整", errors);
    const db = this.tenantDb.forTenant(tenant);
    const roles = await this.getAssignableRoles(db, value.roleIds);
    if (value.employeeId) {
      await this.getEmployeeReadyForMembershipBinding(tenant, value.employeeId);
    }
    await this.accounts.createAccountWithTenantMembership(tenant, {
      email: value.email,
      phone: value.phone,
      name: value.name,
      passwordHash: await hash(value.password ?? "AdminBloom@2026", 10),
      roleIds: value.roleIds,
      status: value.status,
      employeeId: value.employeeId,
    });
    await this.appendActivity(tenant, "新增用户", `${value.name}: ${roles.map((role) => role.name).join("、")}`);
    return this.accessControl(tenant);
  }

  async updateUser(tenant: TenantContext, input: { id: string; body: unknown }) {
    const { errors, value } = normalizeUserInput(input.body as Record<string, unknown>, "update");
    if (errors.length) this.throwValidation("用户信息不完整", errors);
    if (input.id === tenant.userId && value.status === "disabled") {
      throw new ForbiddenException("不能停用当前登录账号");
    }
    const db = this.tenantDb.forTenant(tenant);
    const [{ membership }, roles] = await Promise.all([
      this.accounts.getAccountForMembership(tenant, input.id),
      this.getAssignableRoles(db, value.roleIds),
    ]);
    if (value.employeeId) {
      await this.getEmployeeReadyForMembershipBinding(
        tenant,
        value.employeeId,
        membership.id,
      );
    }
    await this.accounts.updateAccountAndTenantMembership(tenant, input.id, {
      email: value.email,
      phone: value.phone,
      name: value.name,
      roleIds: value.roleIds,
      status: value.status,
      employeeId: value.employeeId,
    });
    await this.appendActivity(tenant, "编辑用户", `${value.name}: ${roles.map((role) => role.name).join("、")}`);
    return this.accessControl(tenant);
  }

  async resetUserPassword(tenant: TenantContext, input: { id: string; body: unknown }) {
    const { errors, value } = normalizeUserPasswordInput(input.body as Record<string, unknown>);
    if (errors.length) this.throwValidation("密码重置数据校验失败", errors);
    const { account } = await this.accounts.getAccountForMembership(tenant, input.id);
    await this.accounts.resetPasswordForMembership(tenant, input.id, await hash(value.password, 10));
    await this.appendActivity(tenant, "重置用户密码", account.name);
    return this.accessControl(tenant);
  }

  async deleteUser(tenant: TenantContext, input: { id: string }) {
    if (input.id === tenant.userId) throw new ForbiddenException("不能删除当前登录账号");
    const account = await this.accounts.removeMembershipFromTenant(tenant, input.id);
    await this.appendActivity(tenant, "移除租户成员", account.name);
    return this.accessControl(tenant);
  }

  async updateUserRoles(tenant: TenantContext, id: string, roleIdsInput: unknown) {
    const roleIds = Array.isArray(roleIdsInput)
      ? Array.from(new Set(roleIdsInput.map(String).map((roleId) => roleId.trim()).filter(Boolean)))
      : [];
    if (!roleIds.length) this.throwValidation("用户至少需要授权一个角色");
    const db = this.tenantDb.forTenant(tenant);
    const [{ account, membership }, roles] = await Promise.all([
      this.accounts.getAccountForMembership(tenant, id),
      this.getAssignableRoles(db, roleIds),
    ]);
    const previousAssignments = await db.membershipRole.findMany({
      where: { membershipId: membership.id },
      orderBy: [{ assignedAt: "asc" }, { roleId: "asc" }],
    });
    const previousRoleIds = Array.from(
      new Set(previousAssignments.map((assignment) => assignment.roleId)),
    );
    const previousRoles = await db.role.findMany({
      where: { id: { in: previousRoleIds } },
    });
    const previousRoleById = new Map(previousRoles.map((role) => [role.id, role]));
    await this.accounts.replaceMembershipRoles(tenant, id, roleIds);
    await this.appendActivity(
      tenant,
      "用户授权角色",
      `${account.name}: ${previousAssignments
        .flatMap((assignment) => {
          const role = previousRoleById.get(assignment.roleId);
          return role ? [role.name] : [];
        })
        .join("、") || "无"} -> ${roles.map((role) => role.name).join("、")}`,
    );
    return this.accessControl(tenant);
  }

  async updateUserStatus(
    tenant: TenantContext,
    input: { id: string; status: unknown },
  ) {
    const status = String(input.status);
    if (!userStatuses.has(status)) this.throwValidation("用户状态必须是 active 或 disabled");
    if (input.id === tenant.userId && status === "disabled") {
      throw new ForbiddenException("不能停用当前登录账号");
    }
    const { account } = await this.accounts.getAccountForMembership(tenant, input.id);
    await this.accounts.updateMembershipStatus(tenant, input.id, status);
    await this.appendActivity(tenant, status === "active" ? "启用用户" : "停用用户", account.name);
    return this.accessControl(tenant);
  }

  async organizationTree(tenant: TenantContext, input: {
    organizationId?: string;
    organizationCode?: string;
  }) {
    const db = this.tenantDb.forTenant(tenant);
    const currentEmployee = await this.getCurrentEmployee(tenant);

    const requestedOrganization = await this.resolveOrganizationRoot(db, {
      organizationId: input.organizationId,
      organizationCode: input.organizationCode,
      fallbackOrganizationId: currentEmployee.organizationId,
    });

    if (!this.isSameOrDescendantPath(currentEmployee.organization.path, requestedOrganization.path)) {
      throw new ForbiddenException("只能查看当前登录人所在组织及其下级机构");
    }

    const organizations = (await db.organization.findMany({
      where: {
        path: { startsWith: requestedOrganization.path },
        status: "active",
      },
      orderBy: [{ depth: "asc" }, { sortOrder: "asc" }, { code: "asc" }],
    })).filter((organization) =>
      this.isSameOrDescendantPath(requestedOrganization.path, organization.path),
    );
    const organizationIds = organizations.map((organization) => organization.id);
    const [departments, employees, memberships, roles] = await Promise.all([
      db.department.findMany({
        where: {
          organizationId: { in: organizationIds },
          status: "active",
        },
        orderBy: [{ depth: "asc" }, { sortOrder: "asc" }, { code: "asc" }],
      }),
      db.employee.findMany({
        where: {
          organizationId: { in: organizationIds },
          status: { not: "resigned" },
        },
        orderBy: [{ employeeNo: "asc" }],
      }),
      db.tenantMembership.findMany({
        orderBy: [{ createdAt: "asc" }],
      }),
      db.role.findMany({
        orderBy: [{ code: "asc" }],
      }),
    ]);

    const nodes = this.composeOrganizationTree({
      rootOrganizationId: requestedOrganization.id,
      organizations,
      departments,
      employees,
      memberships,
      roles,
    });

    return {
      rootOrganizationId: requestedOrganization.id,
      rootOrganizationCode: requestedOrganization.code,
      scopeOrganizationId: currentEmployee.organizationId,
      scopeOrganizationCode: currentEmployee.organization.code,
      codeRule: "根组织为三位编码，例如 101；子组织在父级 code 后追加两位序号，例如 10101、10102。",
      nodes,
    };
  }

  async createOrganization(
    tenant: TenantContext,
    input: { parentOrganizationId: string; body: unknown },
  ) {
    const { errors, value } = normalizeOrganizationInput(input.body as Record<string, unknown>);
    if (errors.length) this.throwValidation("组织数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    const parent = await this.getOrganizationInCurrentScope(tenant, input.parentOrganizationId);
    await this.ensureOrganizationCodeAvailable(db, value.code);
    await this.ensureOrganizationNameAvailable(db, parent.id, value.name);

    const created = await this.requireControlPrisma().organization.create({
      data: {
        id: `org-${Date.now()}-${randomUUID().slice(0, 8)}`,
        tenantId: tenant.tenantId,
        code: value.code,
        name: value.name,
        shortName: value.shortName,
        parentId: parent.id,
        path: `${parent.path}/${value.code}`,
        depth: parent.depth + 1,
        sortOrder: await this.nextOrganizationSortOrder(db, parent.id),
        status: value.status,
      } satisfies Prisma.OrganizationUncheckedCreateInput,
    });
    await this.appendActivity(tenant, "新增组织", created.name);
    return created;
  }

  async updateOrganization(tenant: TenantContext, input: { id: string; body: unknown }) {
    const { errors, value } = normalizeOrganizationInput(input.body as Record<string, unknown>);
    if (errors.length) this.throwValidation("组织数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    const organization = await this.getOrganizationInCurrentScope(tenant, input.id);
    if (value.code !== organization.code) {
      this.throwValidation("组织编码暂不支持在编辑中修改", ["编码变更会影响下级组织、部门和历史数据，请通过专门的编码迁移流程处理"]);
    }
    await this.ensureOrganizationNameAvailable(db, organization.parentId, value.name, organization.id);

    const updated = await db.organization.update({
      where: { id: organization.id },
      data: {
        name: value.name,
        shortName: value.shortName,
        status: value.status,
      },
    });
    await this.appendActivity(tenant, "编辑组织", updated.name);
    return updated;
  }

  async createDepartment(tenant: TenantContext, input: {
    parentType: "organization" | "department";
    parentId: string;
    body: unknown;
  }) {
    const { errors, value } = normalizeDepartmentInput(input.body as Record<string, unknown>);
    if (errors.length) this.throwValidation("部门数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    const parent = await this.resolveDepartmentParent(tenant, input);
    await this.ensureDepartmentCodeAvailable(db, parent.organizationId, value.code);
    await this.ensureDepartmentNameAvailable(db, parent.organizationId, parent.departmentId, value.name);

    const data: Prisma.DepartmentUncheckedCreateInput = {
      id: `dept-${Date.now()}-${randomUUID().slice(0, 8)}`,
      tenantId: tenant.tenantId,
      organizationId: parent.organizationId,
      code: value.code,
      name: value.name,
      path: `${parent.path}/${value.code}`,
      depth: parent.depth,
      sortOrder: await this.nextDepartmentSortOrder(db, parent.organizationId, parent.departmentId),
      status: value.status,
    };
    if (parent.departmentId) {
      data.parentId = parent.departmentId;
    }
    const created = await this.requireControlPrisma().department.create({ data });
    await this.appendActivity(tenant, "新增部门", created.name);
    return created;
  }

  async updateDepartment(tenant: TenantContext, input: { id: string; body: unknown }) {
    const { errors, value } = normalizeDepartmentInput(input.body as Record<string, unknown>);
    if (errors.length) this.throwValidation("部门数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    const department = await this.getDepartmentInCurrentScope(tenant, input.id);
    if (value.code !== department.code) {
      this.throwValidation("部门编码暂不支持在编辑中修改", ["编码变更会影响下级部门、员工归属和历史数据，请通过专门的编码迁移流程处理"]);
    }
    await this.ensureDepartmentNameAvailable(
      db,
      department.organizationId,
      department.parentId,
      value.name,
      department.id,
    );

    const updated = await db.department.update({
      where: { id: department.id },
      data: {
        name: value.name,
        status: value.status,
      },
    });
    await this.appendActivity(tenant, "编辑部门", updated.name);
    return updated;
  }

  async createEmployee(tenant: TenantContext, input: {
    parentType: "organization" | "department";
    parentId: string;
    body: unknown;
  }) {
    const { errors, value } = normalizeEmployeeInput(input.body as Record<string, unknown>);
    if (errors.length) this.throwValidation("员工数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    const parent = await this.resolveEmployeeParent(tenant, input);
    const membershipId = await this.resolveEmployeeMembership(db, value.membershipId);
    await this.ensureEmployeeNoAvailable(db, parent.organizationId, value.employeeNo);
    await this.ensureEmployeePhoneAvailable(db, value.phone);
    await this.ensureEmployeeEmailAvailable(db, value.email);
    await this.ensureEmployeeMembershipAvailable(db, membershipId);

    const data: Prisma.EmployeeUncheckedCreateInput = {
      id: `emp-${Date.now()}-${randomUUID().slice(0, 8)}`,
      tenantId: tenant.tenantId,
      organizationId: parent.organizationId,
      employeeNo: value.employeeNo,
      name: value.name,
      title: value.title,
      phone: value.phone,
      email: value.email,
      status: value.status,
    };
    if (parent.departmentId) {
      data.departmentId = parent.departmentId;
    }
    if (membershipId) {
      data.membershipId = membershipId;
    }
    const created = await this.requireControlPrisma().employee.create({ data });
    await this.appendActivity(tenant, "新增员工", created.name);
    return created;
  }

  async updateEmployee(tenant: TenantContext, input: { id: string; body: unknown }) {
    const { errors, value } = normalizeEmployeeInput(input.body as Record<string, unknown>);
    if (errors.length) this.throwValidation("员工数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    const employee = await this.getEmployeeInCurrentScope(tenant, input.id);
    const membershipId = await this.resolveEmployeeMembership(db, value.membershipId);
    await this.ensureEmployeeNoAvailable(db, employee.organizationId, value.employeeNo, employee.id);
    await this.ensureEmployeePhoneAvailable(db, value.phone, employee.id);
    await this.ensureEmployeeEmailAvailable(db, value.email, employee.id);
    await this.ensureEmployeeMembershipAvailable(db, membershipId, employee.id);

    const updateData: Prisma.EmployeeUncheckedUpdateInput = {
      employeeNo: value.employeeNo,
      name: value.name,
      title: value.title,
      phone: value.phone,
      email: value.email,
      status: value.status,
    };
    if (membershipId !== undefined) {
      updateData.membershipId = membershipId;
    }

    const prisma = this.requireControlPrisma();
    const result = await prisma.employee.updateMany({
      where: { tenantId: tenant.tenantId, id: employee.id },
      data: updateData,
    });
    if (result.count !== 1) throw new NotFoundException("员工不存在");
    const updated = await prisma.employee.findFirst({
      where: { tenantId: tenant.tenantId, id: employee.id },
    });
    if (!updated) throw new NotFoundException("员工不存在");
    await this.appendActivity(tenant, "编辑员工", updated.name);
    return updated;
  }

  async settings(tenant: TenantContext) {
    const db = this.tenantDb.forTenant(tenant);
    const [settings, integrations] = await Promise.all([
      db.adminSetting.findFirst({ where: { key: "default" } }),
      db.integration.findMany({ orderBy: { sortOrder: "asc" } }),
    ]);

    if (!settings) throw new NotFoundException("系统设置不存在，请先执行种子数据");

    return {
      settings: {
        pageSize: settings.pageSize,
        auditRetention: settings.auditRetention,
        notifyEmail: settings.notifyEmail,
        riskMode: settings.riskMode,
        autoSync: settings.autoSync,
        requireReview: settings.requireReview,
      },
      integrations: integrations.map(({ name, status, tone, detail }) => ({
        name,
        status,
        tone,
        detail,
      })),
    };
  }

  async createOrder(tenant: TenantContext, input: unknown) {
    const db = this.tenantDb.forTenant(tenant);
    // Order.id 是跨租户全局主键，使用 116-bit UUID 片段避免租户扫描与并发分配碰撞。
    const id = `YK-${randomUUID().replaceAll("-", "").slice(0, 29)}`;
    const { errors, value } = normalizeOrderInput(input as Record<string, unknown>, id);
    if (errors.length) this.throwValidation("订单数据校验失败", errors);

    const order = await db.order.create({ data: { ...value, tenantId: tenant.tenantId } });
    await this.appendActivity(tenant, "新增订单", order.id);
    return order;
  }

  async updateOrderStatus(tenant: TenantContext, id: string, status: unknown) {
    if (!orderStatuses.has(String(status))) this.throwValidation("订单状态不合法");

    const db = this.tenantDb.forTenant(tenant);
    const order = await db.order.findUnique({ where: { id } });
    if (!order) throw new NotFoundException("订单不存在");

    const updatedOrder = await db.order.update({
      where: { id },
      data: { status: String(status) },
    });
    await this.appendActivity(tenant, "更新订单状态", id);
    return updatedOrder;
  }

  async approveOrders(tenant: TenantContext, ids: unknown) {
    const db = this.tenantDb.forTenant(tenant);
    const orderIds = Array.isArray(ids) ? Array.from(new Set(ids.map(String))) : [];
    const scopedOrders = await db.order.findMany({
      where: { id: { in: orderIds } },
      select: { id: true },
    });
    if (scopedOrders.length !== orderIds.length) throw new NotFoundException("订单不存在");

    const validOrderIds = scopedOrders.map((order) => order.id);
    const updated = await db.order.updateMany({
      where: {
        id: { in: validOrderIds },
        status: "review",
      },
      data: { status: "processing" },
    });
    await this.appendActivity(tenant, "批量审核订单", `${updated.count} 个订单`);
    return db.order.findMany({ orderBy: { createdOn: "desc" } });
  }

  async createRole(tenant: TenantContext, input: unknown) {
    const id = `role-${Date.now()}`;
    const { errors, value } = normalizeRoleInput(input as Record<string, unknown>, id);
    if (errors.length) this.throwValidation("角色数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    // 先建立平台权限字典，再以纯标量方式创建租户角色；TenantPrismaService 禁止关系嵌套写入。
    await this.permissionCatalog.ensure(value.permissions);
    await db.role.create({
      data: {
        id: value.id,
        tenantId: tenant.tenantId,
        code: `custom-${randomUUID().slice(0, 8)}`,
        name: value.name,
        // members 仅作为旧字段保留，返回值始终由当前租户 MembershipRole 实时统计。
        members: 0,
        scope: value.scope,
        status: value.status,
      },
    });
    await this.permissionCatalog.replaceForTenantRole(
      tenant,
      value.id,
      value.permissions,
    );
    await this.appendActivity(tenant, "新增角色", value.name);
    const payload = await this.accessControl(tenant);
    return { ...payload, role: payload.roles.find((role) => role.id === value.id) };
  }

  async updateRolePermissions(tenant: TenantContext, id: string, permissions: unknown) {
    if (!Array.isArray(permissions)) this.throwValidation("permissions 必须是数组");

    const db = this.tenantDb.forTenant(tenant);
    const role = await db.role.findUnique({ where: { id } });
    if (!role) throw new NotFoundException("角色不存在");

    const names = Array.from(new Set(permissions.map(String).filter(Boolean)));
    await this.permissionCatalog.replaceForTenantRole(tenant, id, names);
    await this.appendActivity(tenant, "更新权限", role.name);
    const payload = await this.accessControl(tenant);
    return { ...payload, role: payload.roles.find((item) => item.id === id) };
  }

  async copyRole(tenant: TenantContext, id: string) {
    const db = this.tenantDb.forTenant(tenant);
    const sourceRole = await db.role.findUnique({ where: { id } });
    if (!sourceRole) throw new NotFoundException("角色不存在");
    const [sourcePermissions, sourceResources] = await Promise.all([
      this.permissionCatalog.listForTenantRoles(tenant, [sourceRole.id]),
      db.roleResource.findMany({ where: { roleId: sourceRole.id } }),
    ]);

    const copiedId = `${sourceRole.id}-copy-${Date.now()}`;
    await db.role.create({
      data: {
        id: copiedId,
        tenantId: tenant.tenantId,
        code: `${sourceRole.code.slice(0, 43)}-copy-${randomUUID().slice(0, 8)}`,
        name: `${sourceRole.name} 副本`,
        members: 0,
        scope: sourceRole.scope,
        status: "active",
      },
    });
    await this.permissionCatalog.replaceForTenantRole(
      tenant,
      copiedId,
      sourcePermissions.map((item) => item.permission.name),
    );
    if (sourceResources.length) {
      await db.roleResource.createMany({
        data: sourceResources.map((item) => ({
          tenantId: tenant.tenantId,
          roleId: copiedId,
          resourceId: item.resourceId,
        })),
      });
    }
    await this.appendActivity(tenant, "复制角色", `${sourceRole.name} 副本`);
    const payload = await this.accessControl(tenant);
    return { ...payload, role: payload.roles.find((role) => role.id === copiedId) };
  }

  async updateRoleStatus(tenant: TenantContext, id: string, status: unknown) {
    if (!roleStatuses.has(String(status))) this.throwValidation("角色状态不合法");

    const db = this.tenantDb.forTenant(tenant);
    const role = await db.role.findUnique({ where: { id } });
    if (!role) throw new NotFoundException("角色不存在");

    const updatedRole = await db.role.update({
      where: { id },
      data: { status: String(status) },
    });
    await this.appendActivity(
      tenant,
      String(status) === "active" ? "启用角色" : "停用角色",
      role.name,
    );
    const payload = await this.accessControl(tenant);
    return { ...payload, role: payload.roles.find((item) => item.id === updatedRole.id) };
  }

  async disableRoles(tenant: TenantContext, ids: unknown) {
    const roleIds = Array.isArray(ids)
      ? Array.from(new Set(ids.map(String).map((id) => id.trim()).filter(Boolean)))
      : [];
    const db = this.tenantDb.forTenant(tenant);
    const scopedRoles = await db.role.findMany({
      where: { id: { in: roleIds } },
      select: { id: true },
    });
    if (scopedRoles.length !== roleIds.length) throw new NotFoundException("角色不存在");
    await db.role.updateMany({
      where: { id: { in: roleIds } },
      data: { status: "disabled" },
    });
    await this.appendActivity(tenant, "批量停用角色", `${roleIds.length} 个角色`);
    return this.accessControl(tenant);
  }

  async saveSettings(tenant: TenantContext, input: unknown) {
    const { errors, value } = normalizeSettingsInput(input as Record<string, unknown>);
    if (errors.length) this.throwValidation("设置数据校验失败", errors);

    const db = this.tenantDb.forTenant(tenant);
    await this.persistDefaultSettings(db, tenant, value);
    await this.appendActivity(tenant, "保存设置", "系统偏好");
    return this.settings(tenant);
  }

  async resetSettings(tenant: TenantContext) {
    const db = this.tenantDb.forTenant(tenant);
    const defaults = this.defaultSettings();
    await this.persistDefaultSettings(db, tenant, defaults);
    await this.appendActivity(tenant, "恢复默认", "系统偏好");
    return this.settings(tenant);
  }

  private async persistDefaultSettings(
    db: TenantPrismaClient,
    tenant: TenantContext,
    value: DefaultSettingsData,
  ) {
    const existing = await db.adminSetting.findFirst({
      where: { key: "default" },
      select: { id: true },
    });
    if (existing) {
      await db.adminSetting.update({ where: { id: existing.id }, data: value });
      return;
    }

    try {
      await db.adminSetting.create({
        data: {
          id: `setting-${randomUUID()}`,
          tenantId: tenant.tenantId,
          key: "default",
          ...value,
        },
      });
    } catch (error) {
      if (!this.isDefaultSettingsUniqueConflict(error)) throw error;

      const racedSetting = await db.adminSetting.findFirst({
        where: { key: "default" },
        select: { id: true },
      });
      if (!racedSetting) throw error;
      await db.adminSetting.update({ where: { id: racedSetting.id }, data: value });
    }
  }

  private isDefaultSettingsUniqueConflict(error: unknown) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      return false;
    }

    const target = error.meta?.target;
    if (Array.isArray(target)) {
      const fields = target.map(String);
      return (
        fields.some((field) => field === "tenantId" || field === "tenant_id") &&
        fields.includes("key")
      );
    }
    return target === "uk_admin_settings_tenant_key";
  }

  private requireControlPrisma() {
    if (!this.prisma) {
      throw new Error("AdminService 缺少控制面 PrismaService，无法执行受控租户写入");
    }
    return this.prisma;
  }

  private isSameOrDescendantPath(scopePath: string, targetPath: string) {
    return targetPath === scopePath || targetPath.startsWith(`${scopePath}/`);
  }

  private async resolveOrganizationRoot(db: TenantPrismaClient, input: {
    organizationId?: string;
    organizationCode?: string;
    fallbackOrganizationId: string;
  }) {
    if (input.organizationId || input.organizationCode) {
      const organization = await db.organization.findFirst({
        where: {
          OR: [
            ...(input.organizationId ? [{ id: input.organizationId }] : []),
            ...(input.organizationCode ? [{ code: input.organizationCode }] : []),
          ],
        },
      });
      if (!organization) throw new NotFoundException("指定组织不存在");
      return organization;
    }

    const organization = await db.organization.findUnique({
      where: { id: input.fallbackOrganizationId },
    });
    if (!organization) throw new NotFoundException("当前登录人所属组织不存在");
    return organization;
  }

  private async getCurrentEmployee(tenant: TenantContext) {
    const db = this.tenantDb.forTenant(tenant);
    const employee = await db.employee.findFirst({
      where: { membershipId: tenant.membershipId },
    });

    if (!employee) throw new NotFoundException("当前登录人尚未绑定员工档案");
    const organization = await db.organization.findUnique({
      where: { id: employee.organizationId },
    });
    if (!organization) throw new NotFoundException("当前登录人所属组织不存在");
    return { ...employee, organization };
  }

  private async getOrganizationInCurrentScope(tenant: TenantContext, organizationId: string) {
    const db = this.tenantDb.forTenant(tenant);
    const [currentEmployee, organization] = await Promise.all([
      this.getCurrentEmployee(tenant),
      db.organization.findUnique({ where: { id: organizationId } }),
    ]);

    if (!organization) throw new NotFoundException("组织不存在");
    if (!this.isSameOrDescendantPath(currentEmployee.organization.path, organization.path)) {
      throw new ForbiddenException("只能维护当前登录人所在组织及其下级组织");
    }
    return organization;
  }

  private async getDepartmentInCurrentScope(tenant: TenantContext, departmentId: string) {
    const db = this.tenantDb.forTenant(tenant);
    const [currentEmployee, department] = await Promise.all([
      this.getCurrentEmployee(tenant),
      db.department.findUnique({
        where: { id: departmentId },
      }),
    ]);

    if (!department) throw new NotFoundException("部门不存在");
    const organization = await db.organization.findUnique({
      where: { id: department.organizationId },
    });
    if (!organization || !this.isSameOrDescendantPath(currentEmployee.organization.path, organization.path)) {
      throw new ForbiddenException("只能维护当前登录人所在组织范围内的部门");
    }
    return { ...department, organization };
  }

  private async getEmployeeInCurrentScope(tenant: TenantContext, employeeId: string) {
    const db = this.tenantDb.forTenant(tenant);
    const [currentEmployee, employee] = await Promise.all([
      this.getCurrentEmployee(tenant),
      db.employee.findUnique({
        where: { id: employeeId },
      }),
    ]);

    if (!employee) throw new NotFoundException("员工不存在");
    const organization = await db.organization.findUnique({
      where: { id: employee.organizationId },
    });
    if (!organization || !this.isSameOrDescendantPath(currentEmployee.organization.path, organization.path)) {
      throw new ForbiddenException("只能维护当前登录人所在组织范围内的员工");
    }
    return { ...employee, organization };
  }

  private async resolveDepartmentParent(tenant: TenantContext, input: {
    parentType: "organization" | "department";
    parentId: string;
  }) {
    if (input.parentType === "organization") {
      const organization = await this.getOrganizationInCurrentScope(tenant, input.parentId);
      return {
        organizationId: organization.id,
        departmentId: null,
        path: organization.path,
        depth: 1,
      };
    }

    const department = await this.getDepartmentInCurrentScope(tenant, input.parentId);
    return {
      organizationId: department.organizationId,
      departmentId: department.id,
      path: department.path,
      depth: department.depth + 1,
    };
  }

  private async resolveEmployeeParent(tenant: TenantContext, input: {
    parentType: "organization" | "department";
    parentId: string;
  }) {
    if (input.parentType === "organization") {
      const organization = await this.getOrganizationInCurrentScope(tenant, input.parentId);
      return { organizationId: organization.id, departmentId: null };
    }

    const department = await this.getDepartmentInCurrentScope(tenant, input.parentId);
    return { organizationId: department.organizationId, departmentId: department.id };
  }

  private async ensureOrganizationCodeAvailable(db: TenantPrismaClient, code: string, excludeId?: string) {
    const existing = await db.organization.findFirst({
      where: {
        code,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) this.throwValidation("当前租户内组织编码已存在");
  }

  private async ensureOrganizationNameAvailable(
    db: TenantPrismaClient,
    parentId: string | null,
    name: string,
    excludeId?: string,
  ) {
    const existing = await db.organization.findFirst({
      where: {
        parentId,
        name,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) this.throwValidation("同级组织名称已存在");
  }

  private async ensureDepartmentCodeAvailable(
    db: TenantPrismaClient,
    organizationId: string,
    code: string,
    excludeId?: string,
  ) {
    const existing = await db.department.findFirst({
      where: {
        organizationId,
        code,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) this.throwValidation("当前组织下部门编码已存在");
  }

  private async ensureDepartmentNameAvailable(
    db: TenantPrismaClient,
    organizationId: string,
    parentId: string | null,
    name: string,
    excludeId?: string,
  ) {
    const existing = await db.department.findFirst({
      where: {
        organizationId,
        parentId,
        name,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) this.throwValidation("同级部门名称已存在");
  }

  private async ensureEmployeeNoAvailable(
    db: TenantPrismaClient,
    organizationId: string,
    employeeNo: string,
    excludeId?: string,
  ) {
    const existing = await db.employee.findFirst({
      where: {
        organizationId,
        employeeNo,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) this.throwValidation("当前组织下员工工号已存在");
  }

  private async ensureEmployeePhoneAvailable(db: TenantPrismaClient, phone: string, excludeId?: string) {
    const existing = await db.employee.findFirst({
      where: {
        phone,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) this.throwValidation("手机号已绑定其他员工档案");
  }

  private async ensureEmployeeEmailAvailable(db: TenantPrismaClient, email: string | undefined, excludeId?: string) {
    if (!email) return;

    const existing = await db.employee.findFirst({
      where: {
        email,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) this.throwValidation("邮箱已绑定其他员工档案");
  }

  private async resolveEmployeeMembership(db: TenantPrismaClient, membershipId: string | null | undefined) {
    if (membershipId === undefined || membershipId === null) return membershipId;
    const membership = await db.tenantMembership.findUnique({
      where: { id: membershipId },
    });
    if (!membership) this.throwValidation("员工只能绑定当前租户的成员");
    return membership.id;
  }

  private async ensureEmployeeMembershipAvailable(
    db: TenantPrismaClient,
    membershipId: string | null | undefined,
    excludeId?: string,
  ) {
    if (!membershipId) return;
    const existing = await db.employee.findFirst({
      where: {
        membershipId,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    if (existing) this.throwValidation("该成员已绑定其他员工档案");
  }

  private async nextOrganizationSortOrder(db: TenantPrismaClient, parentId: string) {
    const sibling = await db.organization.findFirst({
      where: { parentId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    return (sibling?.sortOrder ?? 0) + 10;
  }

  private async nextDepartmentSortOrder(
    db: TenantPrismaClient,
    organizationId: string,
    parentId: string | null,
  ) {
    const sibling = await db.department.findFirst({
      where: { organizationId, parentId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    return (sibling?.sortOrder ?? 0) + 10;
  }

  private composeOrganizationTree(input: {
    rootOrganizationId: string;
    organizations: Array<{
      id: string;
      code: string;
      name: string;
      shortName: string | null;
      parentId: string | null;
      status: string;
    }>;
    departments: Array<{
      id: string;
      code: string;
      name: string;
      organizationId: string;
      parentId: string | null;
      status: string;
    }>;
    employees: Array<{
      id: string;
      membershipId: string | null;
      employeeNo: string;
      name: string;
      title: string | null;
      email: string | null;
      phone: string | null;
      organizationId: string;
      departmentId: string | null;
      status: string;
    }>;
    memberships: Array<{
      id: string;
      userId: string;
      primaryRoleId: string | null;
    }>;
    roles: Array<{
      id: string;
      name: string;
    }>;
  }) {
    type OrganizationTreeNode = {
      id: string;
      rawId: string;
      type: "organization" | "department" | "employee";
      label: string;
      subtitle?: string;
      code?: string;
      status?: string;
      icon: "organization" | "department" | "employee";
      employeeNo?: string;
      userBound?: boolean;
      userRole?: string;
      employee?: {
        title?: string;
        phone?: string;
        email?: string;
        status?: string;
        userBound?: boolean;
        userRole?: string;
      };
      children?: OrganizationTreeNode[];
    };

    const organizationNodeById = new Map<string, OrganizationTreeNode>();
    const departmentNodeById = new Map<string, OrganizationTreeNode>();
    const membershipById = new Map(input.memberships.map((membership) => [membership.id, membership]));
    const roleById = new Map(input.roles.map((role) => [role.id, role]));

    for (const organization of input.organizations) {
      organizationNodeById.set(organization.id, {
        id: `organization:${organization.id}`,
        rawId: organization.id,
        type: "organization",
        label: organization.name,
        subtitle: organization.shortName ? `${organization.shortName} · ${organization.code}` : organization.code,
        code: organization.code,
        status: organization.status,
        icon: "organization",
        children: [],
      });
    }

    for (const department of input.departments) {
      departmentNodeById.set(department.id, {
        id: `department:${department.id}`,
        rawId: department.id,
        type: "department",
        label: department.name,
        subtitle: department.code,
        code: department.code,
        status: department.status,
        icon: "department",
        children: [],
      });
    }

    for (const department of input.departments) {
      const departmentNode = departmentNodeById.get(department.id);
      if (!departmentNode) continue;
      if (department.parentId) {
        departmentNodeById.get(department.parentId)?.children?.push(departmentNode);
      } else {
        organizationNodeById.get(department.organizationId)?.children?.push(departmentNode);
      }
    }

    for (const employee of input.employees) {
      const membership = employee.membershipId ? membershipById.get(employee.membershipId) : undefined;
      const role = membership?.primaryRoleId ? roleById.get(membership.primaryRoleId) : undefined;
      const employeeNode: OrganizationTreeNode = {
        id: `employee:${employee.id}`,
        rawId: employee.id,
        type: "employee",
        label: employee.name,
        subtitle: employee.title || employee.employeeNo,
        employeeNo: employee.employeeNo,
        status: employee.status,
        icon: "employee",
        userBound: Boolean(membership),
        userRole: role?.name,
        employee: {
          title: employee.title ?? undefined,
          phone: employee.phone ?? undefined,
          email: employee.email ?? undefined,
          status: employee.status,
          userBound: Boolean(membership),
          userRole: role?.name,
        },
      };

      if (employee.departmentId) {
        departmentNodeById.get(employee.departmentId)?.children?.push(employeeNode);
      } else {
        organizationNodeById.get(employee.organizationId)?.children?.push(employeeNode);
      }
    }

    for (const organization of input.organizations) {
      if (!organization.parentId) continue;
      const organizationNode = organizationNodeById.get(organization.id);
      if (!organizationNode) continue;
      organizationNodeById.get(organization.parentId)?.children?.push(organizationNode);
    }

    const rootNode = organizationNodeById.get(input.rootOrganizationId);
    return rootNode ? [rootNode] : [];
  }

  private serializeSystemResource(resource: {
    id: string;
    parentId: string | null;
    type: string;
    name: string;
    code: string;
    routePath: string | null;
    routeName: string | null;
    componentKey: string | null;
    redirect: string | null;
    icon: string | null;
    sortOrder: number;
    visible: boolean;
    enabled: boolean;
    keepAlive: boolean;
    externalLink: string | null;
    path: string;
    depth: number;
    description: string | null;
  }) {
    return {
      id: resource.id,
      parentId: resource.parentId,
      type: resource.type,
      name: resource.name,
      code: resource.code,
      routePath: resource.routePath,
      routeName: resource.routeName,
      componentKey: resource.componentKey,
      redirect: resource.redirect,
      icon: resource.icon,
      sortOrder: resource.sortOrder,
      visible: resource.visible,
      enabled: resource.enabled,
      keepAlive: resource.keepAlive,
      externalLink: resource.externalLink,
      path: resource.path,
      depth: resource.depth,
      description: resource.description ?? "",
    };
  }

  private composeSystemResourceTree<T extends { id: string; parentId: string | null }>(
    resources: T[],
  ) {
    type TreeNode = T & { children?: TreeNode[] };
    const nodeById = new Map<string, TreeNode>(
      resources.map((resource) => [resource.id, { ...resource, children: [] }]),
    );
    const roots: TreeNode[] = [];

    for (const resource of resources) {
      const node = nodeById.get(resource.id);
      if (!node) continue;
      if (resource.parentId && nodeById.has(resource.parentId)) {
        nodeById.get(resource.parentId)?.children?.push(node);
      } else {
        roots.push(node);
      }
    }

    return roots;
  }

  private async getSystemResource(db: TenantPrismaClient, id: string) {
    const resource = await db.systemResource.findUnique({ where: { id } });
    if (!resource) throw new NotFoundException("系统资源不存在");
    return resource;
  }

  private async ensureSystemResourceCodeAvailable(
    db: TenantPrismaClient,
    code: string,
    excludeId?: string,
  ) {
    const existing = await db.systemResource.findFirst({ where: { code } });
    if (existing && existing.id !== excludeId) this.throwValidation("资源编码已存在");
  }

  private ensureResourceParentAllowed(
    parentType: string | null,
    childType: string,
  ) {
    if (!parentType) {
      if (childType !== "DIRECTORY" && childType !== "MENU") {
        this.throwValidation("根节点只能是目录或菜单");
      }
      return;
    }

    const allowedChildren: Record<string, string[]> = {
      DIRECTORY: ["DIRECTORY", "MENU"],
      MENU: ["MENU", "ACTION_GROUP", "ACTION"],
      ACTION_GROUP: ["ACTION"],
      ACTION: [],
    };
    const allowed = allowedChildren[parentType] ?? [];
    if (!allowed.includes(childType)) {
      this.throwValidation("资源父子关系不合法", [
        "目录下只能放目录或菜单；菜单下可以继续放菜单以支持多级路由，也可以放功能组或功能；功能组下只能放功能；功能不能有下级节点",
      ]);
    }
  }

  private orderMembershipRoles<T extends { roleId: string; role: { id: string; name: string } }>(
    primaryRoleId: string | null,
    assignments: T[],
  ) {
    const ordered = [...assignments].sort((left, right) => {
      if (left.roleId === primaryRoleId) return -1;
      if (right.roleId === primaryRoleId) return 1;
      return left.role.name.localeCompare(right.role.name, "zh-CN");
    });
    return Array.from(new Map(ordered.map((assignment) => [assignment.role.id, assignment.role])).values());
  }

  private async getAssignableRoles(db: TenantPrismaClient, roleIds: string[]) {
    const roles = await db.role.findMany({ where: { id: { in: roleIds } } });
    // 数量不一致按 404 处理，避免借助授权接口枚举其他租户角色 ID。
    if (roles.length !== roleIds.length) throw new NotFoundException("角色不存在");
    if (roles.some((role) => role.status !== "active")) {
      this.throwValidation("不能授予已停用角色");
    }

    const roleById = new Map(roles.map((role) => [role.id, role]));
    return roleIds.map((roleId) => roleById.get(roleId)!);
  }

  private async getEmployeeReadyForMembershipBinding(
    tenant: TenantContext,
    employeeId: string,
    targetMembershipId?: string,
  ) {
    const db = this.tenantDb.forTenant(tenant);
    const currentEmployee = await db.employee.findFirst({
      where: { membershipId: tenant.membershipId },
    });
    if (!currentEmployee) throw new NotFoundException("当前登录人尚未绑定员工档案");
    const currentOrganization = await db.organization.findUnique({
      where: { id: currentEmployee.organizationId },
    });
    if (!currentOrganization) throw new NotFoundException("当前登录人所属组织不存在");

    const employee = await db.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException("员工不存在");
    const organization = await db.organization.findUnique({
      where: { id: employee.organizationId },
    });
    if (!organization || !this.isSameOrDescendantPath(currentOrganization.path, organization.path)) {
      throw new NotFoundException("员工不存在");
    }
    if (employee.membershipId && employee.membershipId !== targetMembershipId) {
      this.throwValidation("该员工已绑定其他用户");
    }

    return employee;
  }

  private async appendActivity(tenant: TenantContext, action: string, target: string) {
    const db = this.tenantDb.forTenant(tenant);
    await db.auditLog.create({
      data: {
        id: `audit-${Date.now()}-${randomUUID().slice(0, 8)}`,
        tenantId: tenant.tenantId,
        actor: tenant.userId,
        action,
        target,
        time: new Date().toISOString(),
      },
    });
  }

  private throwValidation(message: string, details?: string[]): never {
    throw new UnprocessableEntityException({
      error: {
        message,
        details,
      },
    });
  }

  private defaultSettings(): DefaultSettingsData {
    return {
      pageSize: 20,
      auditRetention: 180,
      notifyEmail: "ops@example.com",
      riskMode: "balanced",
      autoSync: true,
      requireReview: true,
    };
  }
}
