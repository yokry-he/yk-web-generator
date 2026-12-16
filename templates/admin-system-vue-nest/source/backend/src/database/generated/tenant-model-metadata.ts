/*
 * 此文件由 scripts/generate-tenant-model-metadata.ts 使用 Prisma 7.8 getDMMF 生成。
 * 来源：prisma/schema.prisma
 * Schema SHA-256：7746487814bdbcfdee883db346953965701a4ea15153c0ceb73d419e63c52fdf
 * 禁止手工修改；请运行 npm run db:metadata:generate，并提交生成结果。
 */
import type { TenantModelName } from "../tenant-query-scope";

export interface GeneratedTenantModelFieldMetadata {
  readonly relationFields: readonly string[];
  readonly relationScalarFields: readonly string[];
  readonly scalarFields: readonly string[];
}

export const TENANT_MODEL_SCHEMA_SHA256 = "7746487814bdbcfdee883db346953965701a4ea15153c0ceb73d419e63c52fdf";

export const GENERATED_TENANT_MODEL_METADATA = {
  "AdminSetting": {
    "relationFields": [
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "auditRetention",
      "autoSync",
      "id",
      "key",
      "notifyEmail",
      "pageSize",
      "requireReview",
      "riskMode",
      "tenantId",
      "updatedAt"
    ]
  },
  "AuditLog": {
    "relationFields": [
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "action",
      "actor",
      "createdAt",
      "id",
      "target",
      "tenantId",
      "time"
    ]
  },
  "Customer": {
    "relationFields": [
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "contact",
      "contractValue",
      "createdAt",
      "health",
      "id",
      "lastTouch",
      "name",
      "nextAction",
      "owner",
      "tenantId",
      "tier",
      "updatedAt"
    ]
  },
  "DashboardMetric": {
    "relationFields": [
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "chartType",
      "chartValue",
      "createdAt",
      "delta",
      "id",
      "key",
      "label",
      "series",
      "sortOrder",
      "tenantId",
      "tone",
      "updatedAt",
      "value"
    ]
  },
  "DashboardQueueItem": {
    "relationFields": [
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "count",
      "createdAt",
      "id",
      "label",
      "sortOrder",
      "tenantId",
      "tone",
      "updatedAt"
    ]
  },
  "DashboardTrendPoint": {
    "relationFields": [
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "createdAt",
      "exceptionRate",
      "id",
      "label",
      "orders",
      "revenue",
      "sortOrder",
      "tenantId",
      "updatedAt"
    ]
  },
  "Department": {
    "relationFields": [
      "children",
      "employees",
      "organization",
      "parent",
      "tenant"
    ],
    "relationScalarFields": [
      "organizationId",
      "parentId",
      "tenantId"
    ],
    "scalarFields": [
      "code",
      "createdAt",
      "depth",
      "id",
      "name",
      "organizationId",
      "parentId",
      "path",
      "sortOrder",
      "status",
      "tenantId",
      "updatedAt"
    ]
  },
  "Employee": {
    "relationFields": [
      "department",
      "membership",
      "organization",
      "tenant"
    ],
    "relationScalarFields": [
      "departmentId",
      "membershipId",
      "organizationId",
      "tenantId"
    ],
    "scalarFields": [
      "createdAt",
      "departmentId",
      "email",
      "employeeNo",
      "id",
      "membershipId",
      "name",
      "organizationId",
      "phone",
      "status",
      "tenantId",
      "title",
      "updatedAt"
    ]
  },
  "Environment": {
    "relationFields": [
      "secrets",
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "code",
      "createdAt",
      "id",
      "name",
      "status",
      "tenantId",
      "type",
      "updatedAt"
    ]
  },
  "Integration": {
    "relationFields": [
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "detail",
      "id",
      "name",
      "sortOrder",
      "status",
      "tenantId",
      "tone",
      "updatedAt"
    ]
  },
  "MembershipRole": {
    "relationFields": [
      "membership",
      "role",
      "tenant"
    ],
    "relationScalarFields": [
      "membershipId",
      "roleId",
      "tenantId"
    ],
    "scalarFields": [
      "assignedAt",
      "membershipId",
      "roleId",
      "tenantId"
    ]
  },
  "Order": {
    "relationFields": [
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "amount",
      "channel",
      "createdAt",
      "createdOn",
      "customer",
      "id",
      "note",
      "owner",
      "priority",
      "status",
      "tenantId",
      "updatedOn"
    ]
  },
  "Organization": {
    "relationFields": [
      "children",
      "departments",
      "employees",
      "parent",
      "tenant"
    ],
    "relationScalarFields": [
      "parentId",
      "tenantId"
    ],
    "scalarFields": [
      "code",
      "createdAt",
      "depth",
      "id",
      "name",
      "parentId",
      "path",
      "shortName",
      "sortOrder",
      "status",
      "tenantId",
      "updatedAt"
    ]
  },
  "Role": {
    "relationFields": [
      "membershipAssignments",
      "permissions",
      "primaryMemberships",
      "resources",
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "code",
      "createdAt",
      "id",
      "members",
      "name",
      "scope",
      "status",
      "tenantId",
      "updatedAt"
    ]
  },
  "RoleResource": {
    "relationFields": [
      "resource",
      "role",
      "tenant"
    ],
    "relationScalarFields": [
      "resourceId",
      "roleId",
      "tenantId"
    ],
    "scalarFields": [
      "grantedAt",
      "resourceId",
      "roleId",
      "tenantId"
    ]
  },
  "SystemResource": {
    "relationFields": [
      "children",
      "parent",
      "roles",
      "tenant"
    ],
    "relationScalarFields": [
      "parentId",
      "tenantId"
    ],
    "scalarFields": [
      "code",
      "componentKey",
      "createdAt",
      "depth",
      "description",
      "enabled",
      "externalLink",
      "icon",
      "id",
      "keepAlive",
      "name",
      "parentId",
      "path",
      "redirect",
      "routeName",
      "routePath",
      "sortOrder",
      "tenantId",
      "type",
      "updatedAt",
      "visible"
    ]
  },
  "TenantMembership": {
    "relationFields": [
      "employee",
      "loginAudits",
      "primaryRole",
      "roleAssignments",
      "sessions",
      "tenant",
      "user"
    ],
    "relationScalarFields": [
      "primaryRoleId",
      "tenantId",
      "userId"
    ],
    "scalarFields": [
      "createdAt",
      "defaultUserSlot",
      "expiresAt",
      "id",
      "isDefault",
      "primaryRoleId",
      "status",
      "tenantId",
      "updatedAt",
      "userId"
    ]
  },
  "TenantSecret": {
    "relationFields": [
      "environment",
      "tenant",
      "workspace"
    ],
    "relationScalarFields": [
      "environmentId",
      "tenantId",
      "workspaceId"
    ],
    "scalarFields": [
      "authTag",
      "cipherText",
      "createdAt",
      "environmentId",
      "id",
      "iv",
      "key",
      "keyVersion",
      "scopeKey",
      "tenantId",
      "updatedAt",
      "workspaceId"
    ]
  },
  "Workspace": {
    "relationFields": [
      "secrets",
      "tenant"
    ],
    "relationScalarFields": [
      "tenantId"
    ],
    "scalarFields": [
      "code",
      "createdAt",
      "defaultTenantSlot",
      "id",
      "isDefault",
      "name",
      "status",
      "tenantId",
      "updatedAt"
    ]
  }
} as const satisfies Readonly<
  Record<TenantModelName, GeneratedTenantModelFieldMetadata>
>;
