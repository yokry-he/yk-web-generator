export interface SeedMembershipRecord {
  id: string;
  tenantId: string;
  userId: string;
  status: string;
  isDefault: boolean;
  defaultUserSlot: string | null;
  primaryRoleId: string | null;
}

export interface SeedMembershipRoleRecord {
  tenantId: string;
  membershipId: string;
  roleId: string;
}

export interface SeedEmployeeRecord {
  id: string;
  tenantId: string;
  membershipId: string | null;
}

export interface SeedRoleRecord {
  id: string;
  tenantId: string;
}

export interface SeedOrganizationRecord {
  id: string;
  tenantId: string;
  parentId: string | null;
}

export interface SeedDepartmentRecord {
  id: string;
  tenantId: string;
  organizationId: string;
  parentId: string | null;
}

export interface SeedResourceRecord {
  id: string;
  tenantId: string;
  parentId: string | null;
}

export interface TenantSeedRelationshipSnapshot {
  memberships: SeedMembershipRecord[];
  membershipRoles: SeedMembershipRoleRecord[];
  employees: SeedEmployeeRecord[];
  roles: SeedRoleRecord[];
  organizations: SeedOrganizationRecord[];
  departments: SeedDepartmentRecord[];
  resources: SeedResourceRecord[];
}

interface MembershipExpectation
  extends Omit<SeedMembershipRecord, "tenantId"> {
  roleIds: string[];
  employeeId: string;
}

interface EmployeeExpectation extends Omit<SeedEmployeeRecord, "tenantId"> {}

export interface TenantSeedContract {
  tenantId: "tenant-admin-bloom" | "tenant-northwind";
  idPrefix: "ab" | "nw";
  memberships: MembershipExpectation[];
  employees: EmployeeExpectation[];
}

export const tenantSeedContracts: TenantSeedContract[] = [
  {
    tenantId: "tenant-admin-bloom",
    idPrefix: "ab",
    memberships: [
      {
        id: "membership-admin-ab",
        userId: "user-admin",
        status: "active",
        isDefault: true,
        defaultUserSlot: "user-admin",
        primaryRoleId: "ab-role-owner",
        roleIds: ["ab-role-owner"],
        employeeId: "ab-emp-admin",
      },
      {
        id: "membership-ab-system-admin",
        userId: "user-system-admin",
        status: "active",
        isDefault: false,
        defaultUserSlot: null,
        primaryRoleId: "ab-role-system-admin",
        roleIds: ["ab-role-system-admin"],
        employeeId: "ab-emp-system-admin",
      },
      {
        id: "membership-ab-operator",
        userId: "user-operator",
        status: "active",
        isDefault: false,
        defaultUserSlot: null,
        primaryRoleId: "ab-role-operator",
        roleIds: ["ab-role-operator"],
        employeeId: "ab-emp-operator",
      },
      {
        id: "membership-ab-auditor",
        userId: "user-auditor",
        status: "active",
        isDefault: false,
        defaultUserSlot: null,
        primaryRoleId: "ab-role-auditor",
        roleIds: ["ab-role-auditor"],
        employeeId: "ab-emp-auditor",
      },
      {
        id: "membership-ab-readonly",
        userId: "user-readonly",
        status: "active",
        isDefault: false,
        defaultUserSlot: null,
        primaryRoleId: "ab-role-readonly",
        roleIds: ["ab-role-readonly"],
        employeeId: "ab-emp-readonly",
      },
    ],
    employees: [
      { id: "ab-emp-admin", membershipId: "membership-admin-ab" },
      { id: "ab-emp-system-admin", membershipId: "membership-ab-system-admin" },
      { id: "ab-emp-operator", membershipId: "membership-ab-operator" },
      { id: "ab-emp-auditor", membershipId: "membership-ab-auditor" },
      { id: "ab-emp-readonly", membershipId: "membership-ab-readonly" },
      { id: "ab-emp-cs-key", membershipId: null },
      { id: "ab-emp-hz-service", membershipId: null },
    ],
  },
  {
    tenantId: "tenant-northwind",
    idPrefix: "nw",
    memberships: [
      {
        id: "membership-admin-nw",
        userId: "user-admin",
        status: "active",
        isDefault: false,
        defaultUserSlot: null,
        primaryRoleId: "nw-role-owner",
        roleIds: ["nw-role-owner"],
        employeeId: "nw-emp-admin",
      },
      {
        id: "membership-nw-nw-operator",
        userId: "user-nw-operator",
        status: "active",
        isDefault: false,
        defaultUserSlot: null,
        primaryRoleId: "nw-role-operator",
        roleIds: ["nw-role-operator"],
        employeeId: "nw-emp-operator",
      },
      {
        id: "membership-nw-nw-auditor",
        userId: "user-nw-auditor",
        status: "active",
        isDefault: false,
        defaultUserSlot: null,
        primaryRoleId: "nw-role-auditor",
        roleIds: ["nw-role-auditor"],
        employeeId: "nw-emp-auditor",
      },
    ],
    employees: [
      { id: "nw-emp-admin", membershipId: "membership-admin-nw" },
      { id: "nw-emp-system-admin", membershipId: null },
      { id: "nw-emp-operator", membershipId: "membership-nw-nw-operator" },
      { id: "nw-emp-auditor", membershipId: "membership-nw-nw-auditor" },
      { id: "nw-emp-readonly", membershipId: null },
      { id: "nw-emp-cs-key", membershipId: null },
      { id: "nw-emp-hz-service", membershipId: null },
    ],
  },
];

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertUniqueIds(records: Array<{ id: string }>, model: string) {
  const ids = records.map(({ id }) => id);
  assertCondition(new Set(ids).size === ids.length, `${model} contains duplicate ids`);
}

function groupBy<T>(records: T[], key: (record: T) => string) {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const groupKey = key(record);
    const group = groups.get(groupKey);
    if (group) group.push(record);
    else groups.set(groupKey, [record]);
  }
  return groups;
}

function assertExactStrings(actual: string[], expected: string[], message: string) {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  const missing = [...expectedSet].filter((value) => !actualSet.has(value));
  const unexpected = [...actualSet].filter((value) => !expectedSet.has(value));
  assertCondition(
    actual.length === expected.length && actualSet.size === actual.length && missing.length === 0 && unexpected.length === 0,
    `${message}; missing=${missing.join(",") || "none"}; unexpected=${unexpected.join(",") || "none"}`,
  );
}

/**
 * 验证固定演示身份和树关系。该函数只读取内存快照并抛出错误，不连接数据库、
 * 不打印日志也不修改进程退出码，因此故障注入单元测试可以精确覆盖每条契约。
 */
export function assertTenantSeedRelationships(snapshot: TenantSeedRelationshipSnapshot) {
  assertUniqueIds(snapshot.memberships, "TenantMembership");
  assertUniqueIds(snapshot.employees, "Employee");
  assertUniqueIds(snapshot.roles, "Role");
  assertUniqueIds(snapshot.organizations, "Organization");
  assertUniqueIds(snapshot.departments, "Department");
  assertUniqueIds(snapshot.resources, "SystemResource");

  const roleById = new Map(snapshot.roles.map((role) => [role.id, role]));
  const membershipById = new Map(snapshot.memberships.map((membership) => [membership.id, membership]));
  const membershipsByTenant = groupBy(snapshot.memberships, ({ tenantId }) => tenantId);
  const assignmentsByTenant = groupBy(snapshot.membershipRoles, ({ tenantId }) => tenantId);
  const assignmentsByMembership = groupBy(snapshot.membershipRoles, ({ membershipId }) => membershipId);
  const employeesByTenant = groupBy(snapshot.employees, ({ tenantId }) => tenantId);

  for (const contract of tenantSeedContracts) {
    const memberships = membershipsByTenant.get(contract.tenantId) ?? [];
    const membershipByUserId = new Map(memberships.map((membership) => [membership.userId, membership]));
    const expectedUserIds = contract.memberships.map(({ userId }) => userId);
    const actualUserIds = memberships.map(({ userId }) => userId);
    const expectedUserIdSet = new Set(expectedUserIds);
    const actualUserIdSet = new Set(actualUserIds);
    const missingUserIds = expectedUserIds.filter((userId) => !actualUserIdSet.has(userId));
    const unexpectedUserIds = actualUserIds.filter((userId) => !expectedUserIdSet.has(userId));
    assertCondition(
      missingUserIds.length === 0 && unexpectedUserIds.length === 0,
      `${contract.tenantId} membership users mismatch; missing=${missingUserIds.join(",") || "none"}; unexpected=${unexpectedUserIds.join(",") || "none"}`,
    );
    assertCondition(
      memberships.length === contract.memberships.length,
      `${contract.tenantId} expected ${contract.memberships.length} memberships, found ${memberships.length}`,
    );

    assertExactStrings(
      actualUserIds,
      expectedUserIds,
      `${contract.tenantId} membership user set does not match the expected contract`,
    );

    const expectedAssignmentCount = contract.memberships.reduce(
      (count, membership) => count + membership.roleIds.length,
      0,
    );
    const tenantAssignments = assignmentsByTenant.get(contract.tenantId) ?? [];
    assertCondition(
      tenantAssignments.length === expectedAssignmentCount,
      `${contract.tenantId} expected ${expectedAssignmentCount} MembershipRole records, found ${tenantAssignments.length}`,
    );

    for (const expected of contract.memberships) {
      const membership = membershipByUserId.get(expected.userId);
      assertCondition(membership, `${contract.tenantId} missing membership for ${expected.userId}`);
      assertCondition(membership.id === expected.id, `${expected.userId} membership id must be ${expected.id}`);
      assertCondition(membership.status === expected.status, `${expected.userId} membership status must be active`);
      assertCondition(
        membership.isDefault === expected.isDefault,
        `${expected.userId} membership isDefault must be ${expected.isDefault}`,
      );
      assertCondition(
        membership.defaultUserSlot === expected.defaultUserSlot,
        `${expected.userId} membership defaultUserSlot must be ${String(expected.defaultUserSlot)}`,
      );
      assertCondition(
        membership.primaryRoleId === expected.primaryRoleId,
        `${expected.userId} primaryRoleId must be ${String(expected.primaryRoleId)}`,
      );

      const assignedRoleIds = (assignmentsByMembership.get(membership.id) ?? []).map(
        ({ roleId }) => roleId,
      );
      const assignedRoleIdSet = new Set(assignedRoleIds);
      assertExactStrings(
        assignedRoleIds,
        expected.roleIds,
        `${expected.userId} MembershipRole set must be ${expected.roleIds.join(",")}`,
      );
      assertCondition(
        membership.primaryRoleId !== null && assignedRoleIdSet.has(membership.primaryRoleId),
        `${expected.userId} primaryRoleId must be included in its MembershipRole set`,
      );
      for (const assignedRoleId of assignedRoleIds) {
        const role = roleById.get(assignedRoleId);
        assertCondition(role, `${expected.userId} assigned role ${assignedRoleId} does not exist`);
        assertCondition(
          role.tenantId === contract.tenantId,
          `${expected.userId} assigned role ${assignedRoleId} belongs to another tenant`,
        );
      }
    }

    const employees = employeesByTenant.get(contract.tenantId) ?? [];
    const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
    const membershipExpectationById = new Map(
      contract.memberships.map((membership) => [membership.id, membership]),
    );
    assertCondition(
      employees.length === contract.employees.length,
      `${contract.tenantId} expected ${contract.employees.length} employees, found ${employees.length}`,
    );
    assertExactStrings(
      employees.map(({ id }) => id),
      contract.employees.map(({ id }) => id),
      `${contract.tenantId} employee set does not match the expected contract`,
    );

    for (const expected of contract.employees) {
      const employee = employeeById.get(expected.id);
      assertCondition(employee, `${contract.tenantId} missing employee ${expected.id}`);
      assertCondition(
        employee.membershipId === expected.membershipId,
        `${expected.id} membershipId must be ${String(expected.membershipId)}`,
      );
      if (expected.membershipId !== null) {
        const membership = membershipById.get(expected.membershipId);
        assertCondition(membership, `${expected.id} membership ${expected.membershipId} does not exist`);
        assertCondition(
          membership.tenantId === contract.tenantId,
          `${expected.id} membership ${expected.membershipId} belongs to another tenant`,
        );
        const membershipExpectation = membershipExpectationById.get(expected.membershipId);
        assertCondition(
          membershipExpectation?.employeeId === employee.id,
          `${expected.id} is not the expected employee for ${expected.membershipId}`,
        );
      }
    }
  }

  const organizationById = new Map(snapshot.organizations.map((organization) => [organization.id, organization]));
  for (const organization of snapshot.organizations) {
    if (organization.parentId === null) continue;
    const parent = organizationById.get(organization.parentId);
    assertCondition(parent, `${organization.id} organization parent ${organization.parentId} does not exist`);
    assertCondition(
      parent.tenantId === organization.tenantId,
      `${organization.id} organization parent belongs to another tenant`,
    );
  }

  const departmentById = new Map(snapshot.departments.map((department) => [department.id, department]));
  for (const department of snapshot.departments) {
    if (department.parentId === null) continue;
    const parent = departmentById.get(department.parentId);
    assertCondition(parent, `${department.id} department parent ${department.parentId} does not exist`);
    assertCondition(
      parent.tenantId === department.tenantId,
      `${department.id} department parent belongs to another tenant`,
    );
    assertCondition(
      parent.organizationId === department.organizationId,
      `${department.id} parent organizationId must match child organizationId`,
    );
  }

  const resourceById = new Map(snapshot.resources.map((resource) => [resource.id, resource]));
  for (const resource of snapshot.resources) {
    if (resource.parentId === null) continue;
    const parent = resourceById.get(resource.parentId);
    assertCondition(parent, `${resource.id} resource parent ${resource.parentId} does not exist`);
    assertCondition(
      parent.tenantId === resource.tenantId,
      `${resource.id} resource parent belongs to another tenant`,
    );
  }
}
