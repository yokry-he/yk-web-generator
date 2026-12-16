import {
  assertTenantSeedRelationships,
  tenantSeedContracts,
  type TenantSeedRelationshipSnapshot,
} from "./tenant-seed-contract";
import type { CompleteTenantSeedSnapshot } from "./tenant-seed-snapshot";

type Row = Record<string, unknown>;
type SnapshotModel = keyof CompleteTenantSeedSnapshot;

const tenantDescriptors = [
  {
    tenantId: "tenant-admin-bloom",
    idPrefix: "ab",
    orderPrefix: "AB",
    tenantCode: "admin-bloom",
    organizationCode: "101",
  },
  {
    tenantId: "tenant-northwind",
    idPrefix: "nw",
    orderPrefix: "NW",
    tenantCode: "northwind",
    organizationCode: "201",
  },
] as const;

const userIds = [
  "user-admin",
  "user-system-admin",
  "user-operator",
  "user-auditor",
  "user-readonly",
  "user-nw-operator",
  "user-nw-auditor",
] as const;
const permissionNames = ["用户", "订单", "客户", "审核", "设置", "审计", "报表", "集成"] as const;
const rolePermissions: Record<string, readonly string[]> = {
  "system-admin": permissionNames,
  owner: permissionNames,
  operator: ["订单", "客户", "审核", "报表"],
  auditor: ["审计", "报表"],
  finance: ["订单", "报表", "审计"],
  support: ["客户", "订单", "报表"],
  risk: ["订单", "审核", "审计", "报表"],
  channel: ["客户", "订单", "报表"],
  content: ["审核", "客户"],
  integration: ["设置", "集成", "审计"],
  readonly: ["报表"],
};
const roleLocalIds = Object.keys(rolePermissions);

interface ResourceNode {
  id: string;
  parentId: string | null;
  code: string;
}

const resourceNodes: ResourceNode[] = [
  { id: "res-dashboard", parentId: null, code: "system:dashboard:view" },
  { id: "res-business", parentId: null, code: "system:business" },
  { id: "res-orders", parentId: "res-business", code: "system:order:view" },
  { id: "res-orders-actions", parentId: "res-orders", code: "system:order:actions" },
  { id: "res-orders-approve", parentId: "res-orders-actions", code: "system:order:approve" },
  { id: "res-customers", parentId: "res-business", code: "system:customer:view" },
  { id: "res-platform", parentId: null, code: "system:platform" },
  { id: "res-organization", parentId: "res-platform", code: "system:organization:view" },
  { id: "res-users", parentId: "res-platform", code: "system:user:view" },
  { id: "res-users-actions", parentId: "res-users", code: "system:user:actions" },
  { id: "res-users-create", parentId: "res-users-actions", code: "system:user:create" },
  { id: "res-users-update", parentId: "res-users-actions", code: "system:user:update" },
  { id: "res-users-grant", parentId: "res-users-actions", code: "system:user:grant" },
  {
    id: "res-users-reset-password",
    parentId: "res-users-actions",
    code: "system:user:reset-password",
  },
  { id: "res-roles", parentId: "res-platform", code: "system:role:view" },
  { id: "res-roles-actions", parentId: "res-roles", code: "system:role:actions" },
  { id: "res-roles-grant", parentId: "res-roles-actions", code: "system:role:grant" },
  { id: "res-resources", parentId: "res-platform", code: "system:resource:view" },
  {
    id: "res-resources-actions",
    parentId: "res-resources",
    code: "system:resource:actions",
  },
  {
    id: "res-resources-create",
    parentId: "res-resources-actions",
    code: "system:resource:create",
  },
  {
    id: "res-resources-update",
    parentId: "res-resources-actions",
    code: "system:resource:update",
  },
  {
    id: "res-resources-delete",
    parentId: "res-resources-actions",
    code: "system:resource:delete",
  },
  { id: "res-data-platform", parentId: null, code: "system:data-platform" },
  {
    id: "res-data-governance",
    parentId: "res-data-platform",
    code: "system:data-governance",
  },
  {
    id: "res-data-assets",
    parentId: "res-data-governance",
    code: "system:data-governance:assets",
  },
  {
    id: "res-data-assets-catalog",
    parentId: "res-data-assets",
    code: "system:data-governance:assets:catalog",
  },
  {
    id: "res-data-assets-lineage",
    parentId: "res-data-assets-catalog",
    code: "system:data-governance:assets:lineage",
  },
  { id: "res-settings", parentId: "res-platform", code: "system:setting:view" },
];
const allResourceLocalIds = resourceNodes.map(({ id }) => id);
const roleResources: Record<string, readonly string[]> = {
  owner: allResourceLocalIds,
  "system-admin": allResourceLocalIds,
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

const orderLocalIds = [
  "YK-2048",
  "YK-2049",
  "YK-2050",
  "YK-2051",
  "YK-2052",
  "YK-2053",
  "YK-2054",
  "YK-2055",
] as const;
const customerLocalIds = ["C-1024", "C-1025", "C-1026", "C-1027", "C-1028", "C-1029"] as const;
const auditLocalIds = [
  "A-1781622587979",
  "A-901",
  "A-902",
  "A-903",
  "A-904",
  "A-905",
  "A-906",
  "A-907",
  "A-908",
  "A-909",
  "A-910",
  "A-911",
  "A-912",
  "A-913",
  "A-914",
  "A-915",
] as const;
const dashboardMetricKeys = ["revenue", "customers", "tasks", "health"] as const;
const dashboardTrendLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const dashboardQueueLabels = ["订单异常审核", "客户回访", "内容待发布"] as const;
const integrationNames = ["支付网关", "消息通知", "数据仓库"] as const;

const organizationNodes = [
  { id: "org-root", parentId: null, codeSuffix: "", depth: 1 },
  { id: "org-east", parentId: "org-root", codeSuffix: "01", depth: 2 },
  { id: "org-south", parentId: "org-root", codeSuffix: "02", depth: 2 },
  { id: "org-shanghai", parentId: "org-east", codeSuffix: "0101", depth: 3 },
  { id: "org-hangzhou", parentId: "org-east", codeSuffix: "0102", depth: 3 },
] as const;
const departmentNodes = [
  { id: "dept-root-operations", organizationId: "org-root", parentId: null, codeSuffix: "D01", depth: 1 },
  { id: "dept-root-risk", organizationId: "org-root", parentId: null, codeSuffix: "D02", depth: 1 },
  { id: "dept-east-success", organizationId: "org-east", parentId: null, codeSuffix: "01D01", depth: 1 },
  { id: "dept-east-audit", organizationId: "org-east", parentId: null, codeSuffix: "01D02", depth: 1 },
  {
    id: "dept-east-success-key",
    organizationId: "org-east",
    parentId: "dept-east-success",
    codeSuffix: "01D0101",
    depth: 2,
  },
  {
    id: "dept-shanghai-sales",
    organizationId: "org-shanghai",
    parentId: null,
    codeSuffix: "0101D01",
    depth: 1,
  },
  {
    id: "dept-hangzhou-service",
    organizationId: "org-hangzhou",
    parentId: null,
    codeSuffix: "0102D01",
    depth: 1,
  },
] as const;

function rows(snapshot: CompleteTenantSeedSnapshot, model: SnapshotModel) {
  return snapshot[model] as Row[];
}

function text(row: Row, key: string) {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`${key} must be a string in seed snapshot`);
  return value;
}

function nullableText(row: Row, key: string) {
  const value = row[key];
  if (value !== null && typeof value !== "string") {
    throw new Error(`${key} must be a string or null in seed snapshot`);
  }
  return value as string | null;
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertExactIdentities(
  snapshot: CompleteTenantSeedSnapshot,
  model: SnapshotModel,
  expected: string[],
  identity: (row: Row) => string,
) {
  const actual = rows(snapshot, model).map(identity);
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  const missing = [...expectedSet].filter((id) => !actualSet.has(id));
  const unexpected = [...actualSet].filter((id) => !expectedSet.has(id));
  assertCondition(
    actual.length === expected.length && actualSet.size === actual.length && missing.length === 0 && unexpected.length === 0,
    `${model} oracle mismatch; expected=${expected.length}, actual=${actual.length}, missing=${missing.join(",") || "none"}, unexpected=${unexpected.join(",") || "none"}`,
  );
}

function assertAcyclicTree(model: string, records: Row[]) {
  const byId = new Map(records.map((record) => [text(record, "id"), record]));
  for (const record of records) {
    const originId = text(record, "id");
    const visited = new Set<string>([originId]);
    let parentId = nullableText(record, "parentId");
    while (parentId !== null) {
      assertCondition(!visited.has(parentId), `${model} cycle detected from ${originId} through ${parentId}`);
      visited.add(parentId);
      const parent = byId.get(parentId);
      assertCondition(parent, `${model} ${originId} parent ${parentId} is missing`);
      parentId = nullableText(parent, "parentId");
    }
  }
}

function assertTrees(snapshot: CompleteTenantSeedSnapshot) {
  const organizations = rows(snapshot, "organizations");
  const departments = rows(snapshot, "departments");
  const resources = rows(snapshot, "resources");
  const organizationById = new Map(organizations.map((record) => [text(record, "id"), record]));
  const departmentById = new Map(departments.map((record) => [text(record, "id"), record]));
  const resourceById = new Map(resources.map((record) => [text(record, "id"), record]));

  for (const tenant of tenantDescriptors) {
    for (const expected of organizationNodes) {
      const id = `${tenant.idPrefix}-${expected.id}`;
      const record = organizationById.get(id);
      assertCondition(record, `Organization ${id} is missing`);
      const code = `${tenant.organizationCode}${expected.codeSuffix}`;
      const parentId = expected.parentId ? `${tenant.idPrefix}-${expected.parentId}` : null;
      const pathParts: string[] = [code];
      let cursor = expected.parentId;
      while (cursor) {
        const parent = organizationNodes.find(({ id: nodeId }) => nodeId === cursor);
        assertCondition(parent, `Organization oracle parent ${cursor} is missing`);
        pathParts.unshift(`${tenant.organizationCode}${parent.codeSuffix}`);
        cursor = parent.parentId;
      }
      assertCondition(nullableText(record, "parentId") === parentId, `${id} parentId must be ${String(parentId)}`);
      assertCondition(text(record, "path") === `/${pathParts.join("/")}`, `${id} path is invalid`);
      assertCondition(record.depth === expected.depth, `${id} depth must be ${expected.depth}`);
    }

    for (const expected of departmentNodes) {
      const id = `${tenant.idPrefix}-${expected.id}`;
      const record = departmentById.get(id);
      assertCondition(record, `Department ${id} is missing`);
      const organizationId = `${tenant.idPrefix}-${expected.organizationId}`;
      const parentId = expected.parentId ? `${tenant.idPrefix}-${expected.parentId}` : null;
      const organization = organizationById.get(organizationId);
      assertCondition(organization, `Department ${id} organization ${organizationId} is missing`);
      const code = `${tenant.organizationCode}${expected.codeSuffix}`;
      const parentPath = parentId ? text(departmentById.get(parentId)!, "path") : text(organization, "path");
      assertCondition(text(record, "organizationId") === organizationId, `${id} organizationId is invalid`);
      assertCondition(nullableText(record, "parentId") === parentId, `${id} parentId must be ${String(parentId)}`);
      assertCondition(text(record, "path") === `${parentPath}/${code}`, `${id} path is invalid`);
      assertCondition(record.depth === expected.depth, `${id} depth must be ${expected.depth}`);
    }

    const resourceNodeById = new Map(resourceNodes.map((node) => [node.id, node]));
    for (const expected of resourceNodes) {
      const id = `${tenant.idPrefix}-${expected.id}`;
      const record = resourceById.get(id);
      assertCondition(record, `SystemResource ${id} is missing`);
      const parentId = expected.parentId ? `${tenant.idPrefix}-${expected.parentId}` : null;
      const codes: string[] = [expected.code];
      let cursor = expected.parentId;
      while (cursor) {
        const parent = resourceNodeById.get(cursor);
        assertCondition(parent, `SystemResource oracle parent ${cursor} is missing`);
        codes.unshift(parent.code);
        cursor = parent.parentId;
      }
      assertCondition(nullableText(record, "parentId") === parentId, `${id} parentId must be ${String(parentId)}`);
      assertCondition(
        text(record, "path") === `/${tenant.tenantCode}/${codes.join("/")}`,
        `${id} path is invalid`,
      );
      assertCondition(record.depth === codes.length, `${id} depth must be ${codes.length}`);
    }

    assertCondition(
      organizations.filter((record) => text(record, "tenantId") === tenant.tenantId && record.parentId === null).length === 1,
      `${tenant.tenantId} must contain exactly one organization root`,
    );
    assertCondition(
      resources.filter((record) => text(record, "tenantId") === tenant.tenantId && record.parentId === null).length === 4,
      `${tenant.tenantId} must contain exactly four resource roots`,
    );
  }

  assertAcyclicTree("Organization", organizations);
  assertAcyclicTree("Department", departments);
  assertAcyclicTree("SystemResource", resources);
}

export function assertExactTenantSeedOracle(snapshot: CompleteTenantSeedSnapshot) {
  const relationships: TenantSeedRelationshipSnapshot = {
    memberships: rows(snapshot, "memberships") as unknown as TenantSeedRelationshipSnapshot["memberships"],
    membershipRoles: rows(snapshot, "membershipRoles") as unknown as TenantSeedRelationshipSnapshot["membershipRoles"],
    employees: rows(snapshot, "employees") as unknown as TenantSeedRelationshipSnapshot["employees"],
    roles: rows(snapshot, "roles") as unknown as TenantSeedRelationshipSnapshot["roles"],
    organizations: rows(snapshot, "organizations") as unknown as TenantSeedRelationshipSnapshot["organizations"],
    departments: rows(snapshot, "departments") as unknown as TenantSeedRelationshipSnapshot["departments"],
    resources: rows(snapshot, "resources") as unknown as TenantSeedRelationshipSnapshot["resources"],
  };
  assertTenantSeedRelationships(relationships);

  const expectedMembershipIds = tenantSeedContracts.flatMap(({ memberships }) =>
    memberships.map(({ id }) => id),
  );
  const expectedMembershipRoles = tenantSeedContracts.flatMap((contract) =>
    contract.memberships.flatMap((membership) =>
      membership.roleIds.map((roleId) => `${contract.tenantId}:${membership.id}:${roleId}`),
    ),
  );
  const expectedEmployeeIds = tenantSeedContracts.flatMap(({ employees }) => employees.map(({ id }) => id));
  const expectedRoleIds = tenantDescriptors.flatMap(({ idPrefix }) =>
    roleLocalIds.map((localId) => `${idPrefix}-role-${localId}`),
  );
  const expectedResourceIds = tenantDescriptors.flatMap(({ idPrefix }) =>
    resourceNodes.map(({ id }) => `${idPrefix}-${id}`),
  );

  assertExactIdentities(snapshot, "tenants", tenantDescriptors.map(({ tenantId }) => tenantId), (row) => text(row, "id"));
  assertExactIdentities(snapshot, "users", [...userIds], (row) => text(row, "id"));
  assertExactIdentities(snapshot, "permissions", [...permissionNames], (row) => text(row, "name"));
  assertExactIdentities(snapshot, "memberships", expectedMembershipIds, (row) => text(row, "id"));
  assertExactIdentities(snapshot, "membershipRoles", expectedMembershipRoles, (row) =>
    `${text(row, "tenantId")}:${text(row, "membershipId")}:${text(row, "roleId")}`,
  );
  assertExactIdentities(
    snapshot,
    "workspaces",
    tenantDescriptors.flatMap(({ idPrefix }) => [
      `${idPrefix}-workspace-default`,
      `${idPrefix}-workspace-operations`,
    ]),
    (row) => text(row, "id"),
  );
  assertExactIdentities(
    snapshot,
    "environments",
    tenantDescriptors.flatMap(({ idPrefix }) =>
      ["development", "testing", "production"].map((code) => `${idPrefix}-environment-${code}`),
    ),
    (row) => text(row, "id"),
  );
  assertExactIdentities(
    snapshot,
    "dashboardMetrics",
    tenantDescriptors.flatMap(({ tenantId }) => dashboardMetricKeys.map((key) => `${tenantId}:${key}`)),
    (row) => `${text(row, "tenantId")}:${text(row, "key")}`,
  );
  assertExactIdentities(
    snapshot,
    "dashboardTrendPoints",
    tenantDescriptors.flatMap(({ tenantId }) =>
      dashboardTrendLabels.map((label, index) => `${tenantId}:${index}:${label}`),
    ),
    (row) => `${text(row, "tenantId")}:${String(row.sortOrder)}:${text(row, "label")}`,
  );
  assertExactIdentities(
    snapshot,
    "dashboardQueueItems",
    tenantDescriptors.flatMap(({ tenantId }) =>
      dashboardQueueLabels.map((label, index) => `${tenantId}:${index}:${label}`),
    ),
    (row) => `${text(row, "tenantId")}:${String(row.sortOrder)}:${text(row, "label")}`,
  );
  assertExactIdentities(
    snapshot,
    "orders",
    tenantDescriptors.flatMap(({ orderPrefix }) => orderLocalIds.map((id) => `${orderPrefix}-${id}`)),
    (row) => text(row, "id"),
  );
  assertExactIdentities(
    snapshot,
    "customers",
    tenantDescriptors.flatMap(({ orderPrefix }) => customerLocalIds.map((id) => `${orderPrefix}-${id}`)),
    (row) => text(row, "id"),
  );
  assertExactIdentities(snapshot, "roles", expectedRoleIds, (row) => text(row, "id"));
  assertExactIdentities(
    snapshot,
    "rolePermissions",
    tenantDescriptors.flatMap(({ idPrefix }) =>
      Object.entries(rolePermissions).flatMap(([roleId, permissions]) =>
        permissions.map((permission) => `${idPrefix}-role-${roleId}:${permission}`),
      ),
    ),
    (row) => `${text(row, "roleId")}:${text(row, "permissionName")}`,
  );
  assertExactIdentities(snapshot, "resources", expectedResourceIds, (row) => text(row, "id"));
  assertExactIdentities(
    snapshot,
    "roleResources",
    tenantDescriptors.flatMap(({ tenantId, idPrefix }) =>
      Object.entries(roleResources).flatMap(([roleId, resources]) =>
        resources.map(
          (resourceId) => `${tenantId}:${idPrefix}-role-${roleId}:${idPrefix}-${resourceId}`,
        ),
      ),
    ),
    (row) => `${text(row, "tenantId")}:${text(row, "roleId")}:${text(row, "resourceId")}`,
  );
  assertExactIdentities(
    snapshot,
    "organizations",
    tenantDescriptors.flatMap(({ idPrefix }) =>
      organizationNodes.map(({ id }) => `${idPrefix}-${id}`),
    ),
    (row) => text(row, "id"),
  );
  assertExactIdentities(
    snapshot,
    "departments",
    tenantDescriptors.flatMap(({ idPrefix }) => departmentNodes.map(({ id }) => `${idPrefix}-${id}`)),
    (row) => text(row, "id"),
  );
  assertExactIdentities(snapshot, "employees", expectedEmployeeIds, (row) => text(row, "id"));
  assertExactIdentities(
    snapshot,
    "auditLogs",
    tenantDescriptors.flatMap(({ idPrefix }) => auditLocalIds.map((id) => `${idPrefix}-${id}`)),
    (row) => text(row, "id"),
  );
  assertExactIdentities(
    snapshot,
    "adminSettings",
    tenantDescriptors.map(({ idPrefix }) => `${idPrefix}-setting-default`),
    (row) => text(row, "id"),
  );
  assertExactIdentities(
    snapshot,
    "integrations",
    tenantDescriptors.flatMap(({ tenantId, orderPrefix }) =>
      integrationNames.map((name, index) => `${tenantId}:${index}:[${orderPrefix}] ${name}`),
    ),
    (row) => `${text(row, "tenantId")}:${String(row.sortOrder)}:${text(row, "name")}`,
  );

  const tenantById = new Map(rows(snapshot, "tenants").map((row) => [text(row, "id"), row]));
  const workspaceById = new Map(rows(snapshot, "workspaces").map((row) => [text(row, "id"), row]));
  const environmentById = new Map(rows(snapshot, "environments").map((row) => [text(row, "id"), row]));
  const permissionByName = new Map(rows(snapshot, "permissions").map((row) => [text(row, "name"), row]));
  for (const tenant of tenantDescriptors) {
    assertCondition(
      text(tenantById.get(tenant.tenantId)!, "code") === tenant.tenantCode,
      `${tenant.tenantId} code must be ${tenant.tenantCode}`,
    );
    const defaultWorkspace = workspaceById.get(`${tenant.idPrefix}-workspace-default`)!;
    const operationsWorkspace = workspaceById.get(`${tenant.idPrefix}-workspace-operations`)!;
    assertCondition(
      defaultWorkspace.isDefault === true && defaultWorkspace.defaultTenantSlot === tenant.tenantId,
      `${tenant.tenantId} default workspace slot is invalid`,
    );
    assertCondition(
      operationsWorkspace.isDefault === false && operationsWorkspace.defaultTenantSlot === null,
      `${tenant.tenantId} operations workspace must be non-default with a null slot`,
    );
    for (const code of ["development", "testing", "production"] as const) {
      const environment = environmentById.get(`${tenant.idPrefix}-environment-${code}`)!;
      assertCondition(
        environment.code === code && environment.type === code && environment.status === "active",
        `${tenant.tenantId} ${code} environment contract is invalid`,
      );
    }
  }
  for (const name of permissionNames) {
    const permission = permissionByName.get(name)!;
    assertCondition(
      permission.code === `admin:${name}` && permission.group === name,
      `Permission ${name} dictionary contract is invalid`,
    );
  }

  assertTrees(snapshot);
}
