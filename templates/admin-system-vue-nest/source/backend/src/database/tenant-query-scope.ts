type QueryArgs = Record<string, unknown>;

export const TENANT_MODEL_DELEGATES = Object.freeze({
  AdminSetting: "adminSetting",
  AuditLog: "auditLog",
  Customer: "customer",
  DashboardMetric: "dashboardMetric",
  DashboardQueueItem: "dashboardQueueItem",
  DashboardTrendPoint: "dashboardTrendPoint",
  Department: "department",
  Employee: "employee",
  Environment: "environment",
  Integration: "integration",
  MembershipRole: "membershipRole",
  Order: "order",
  Organization: "organization",
  Role: "role",
  RoleResource: "roleResource",
  SystemResource: "systemResource",
  TenantMembership: "tenantMembership",
  TenantSecret: "tenantSecret",
  Workspace: "workspace",
} as const);

export type TenantModelName = keyof typeof TENANT_MODEL_DELEGATES;
export type TenantDelegateKey = (typeof TENANT_MODEL_DELEGATES)[TenantModelName];

export const TENANT_MODELS: ReadonlySet<TenantModelName> = new Set(
  Object.keys(TENANT_MODEL_DELEGATES) as TenantModelName[],
);
export const TENANT_DELEGATE_KEYS = Object.freeze(
  Object.values(TENANT_MODEL_DELEGATES),
) as readonly TenantDelegateKey[];

const TENANT_OPERATION_NAMES = [
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "create",
  "createMany",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
  "count",
  "aggregate",
  "groupBy",
] as const;

export type TenantOperation = (typeof TENANT_OPERATION_NAMES)[number];

type TenantWriteMode = "none" | "create" | "createMany" | "update" | "upsert";

interface OperationPolicy {
  readonly requiresWhere: boolean;
  readonly unique: boolean;
  readonly writeMode: TenantWriteMode;
}

// 单一策略表是操作审计的唯一行为来源。新增 Prisma 操作时，必须先在 TenantOperation
// 名单和此 Record 中同时明确 where、唯一条件及写入模式，TypeScript 会阻止漏配。
const OPERATION_POLICIES: Readonly<Record<TenantOperation, OperationPolicy>> = Object.freeze({
  findMany: { requiresWhere: true, unique: false, writeMode: "none" },
  findFirst: { requiresWhere: true, unique: false, writeMode: "none" },
  findFirstOrThrow: { requiresWhere: true, unique: false, writeMode: "none" },
  findUnique: { requiresWhere: true, unique: true, writeMode: "none" },
  findUniqueOrThrow: { requiresWhere: true, unique: true, writeMode: "none" },
  create: { requiresWhere: false, unique: false, writeMode: "create" },
  createMany: { requiresWhere: false, unique: false, writeMode: "createMany" },
  update: { requiresWhere: true, unique: true, writeMode: "update" },
  updateMany: { requiresWhere: true, unique: false, writeMode: "update" },
  upsert: { requiresWhere: true, unique: true, writeMode: "upsert" },
  delete: { requiresWhere: true, unique: true, writeMode: "none" },
  deleteMany: { requiresWhere: true, unique: false, writeMode: "none" },
  count: { requiresWhere: true, unique: false, writeMode: "none" },
  aggregate: { requiresWhere: true, unique: false, writeMode: "none" },
  groupBy: { requiresWhere: true, unique: false, writeMode: "none" },
});

export const TENANT_OPERATIONS = Object.freeze([...TENANT_OPERATION_NAMES]);

// Prisma 的复合选择器名称由 schema 字段名生成，而不是数据库 map 名称。
// 这里显式审计每个租户模型的唯一入口，避免把只有 tenantId 的非法 where 交给运行时。
const UNIQUE_SELECTORS: Readonly<Record<TenantModelName, ReadonlySet<string>>> = {
  AdminSetting: new Set(["id", "tenantId_key"]),
  AuditLog: new Set(["id"]),
  Customer: new Set(["id"]),
  DashboardMetric: new Set(["id", "tenantId_key"]),
  DashboardQueueItem: new Set(["id"]),
  DashboardTrendPoint: new Set(["id"]),
  Department: new Set(["id", "tenantId_id", "tenantId_organizationId_code"]),
  Employee: new Set([
    "id",
    "membershipId",
    "tenantId_organizationId_employeeNo",
    "tenantId_membershipId",
  ]),
  Environment: new Set(["id", "tenantId_code", "tenantId_id"]),
  Integration: new Set(["id"]),
  MembershipRole: new Set(["tenantId_membershipId_roleId"]),
  Order: new Set(["id"]),
  Organization: new Set(["id", "tenantId_id", "tenantId_code"]),
  Role: new Set(["id", "tenantId_id", "tenantId_code", "tenantId_name"]),
  RoleResource: new Set(["tenantId_roleId_resourceId"]),
  SystemResource: new Set(["id", "tenantId_id", "tenantId_code", "tenantId_path"]),
  TenantMembership: new Set([
    "id",
    "defaultUserSlot",
    "tenantId_userId",
    "tenantId_id",
    "tenantId_id_userId",
  ]),
  TenantSecret: new Set(["id", "tenantId_scopeKey_key"]),
  Workspace: new Set(["id", "defaultTenantSlot", "tenantId_code", "tenantId_id"]),
};

export interface TenantModelFieldMetadata {
  readonly relationFields: ReadonlySet<string>;
  readonly relationScalarFields: ReadonlySet<string>;
  readonly scalarFields: ReadonlySet<string>;
}

export type TenantModelMetadataMap = Readonly<Record<TenantModelName, TenantModelFieldMetadata>>;

/** 仅供同目录契约测试核对编译期穷尽表，业务模块不得依赖。 */
export const tenantQueryScopeTestApi = Object.freeze({
  operationPolicies: OPERATION_POLICIES,
  uniqueSelectors: UNIQUE_SELECTORS,
});

function isRecord(value: unknown): value is QueryArgs {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertNoTenantRelationWrites(
  model: string,
  value: unknown,
  metadata: TenantModelFieldMetadata | undefined,
): void {
  if (!metadata || value == null) {
    return;
  }

  const rows = Array.isArray(value) ? value : [value];
  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }
    for (const relationField of metadata.relationFields) {
      if (Object.hasOwn(row, relationField)) {
        // 租户 facade 不承担跨模型写入。只要当前模型的 relation 字段出现在写入根对象，
        // 无论 envelope 是 connect、update、deleteMany 还是 Prisma 后续新增操作，都直接拒绝。
        throw new Error(`租户模型 ${model} 禁止写入关系字段：${relationField}`);
      }
    }
    for (const relationScalarField of metadata.relationScalarFields) {
      // tenantId 是唯一例外：它本身参与 tenant 关系，但由本函数后续强制覆盖或删除。
      // 其他 relation scalar 都可走 Prisma unchecked input 改写外键，通用 facade 必须拒绝。
      if (relationScalarField !== "tenantId" && Object.hasOwn(row, relationScalarField)) {
        throw new Error(`租户模型 ${model} 禁止写入关系标量字段：${relationScalarField}`);
      }
    }
  }
}

function assertNoTenantRelationFilters(
  model: TenantModelName,
  value: unknown,
  metadata: TenantModelFieldMetadata,
): void {
  if (!isRecord(value)) {
    return;
  }

  const stack: Array<{ readonly depth: number; readonly exit: boolean; readonly filter: QueryArgs }> = [
    { depth: 0, exit: false, filter: value },
  ];
  const activePath = new WeakSet<object>();
  let visitedNodes = 0;

  while (stack.length > 0) {
    const frame = stack.pop()!;
    if (frame.exit) {
      activePath.delete(frame.filter);
      continue;
    }
    if (frame.depth > 64) {
      throw new Error(`租户模型 ${model} 的 where 超过最大深度 64`);
    }
    visitedNodes += 1;
    if (visitedNodes > 1000) {
      throw new Error(`租户模型 ${model} 的 where 超过最大节点数 1000`);
    }
    if (activePath.has(frame.filter)) {
      throw new Error(`租户模型 ${model} 的 where 包含循环引用`);
    }
    activePath.add(frame.filter);
    stack.push({ ...frame, exit: true });

    for (const relationField of metadata.relationFields) {
      if (Object.hasOwn(frame.filter, relationField)) {
        throw new Error(`租户模型 ${model} 禁止使用关系字段过滤：${relationField}`);
      }
    }

    // 只沿 Prisma 逻辑节点推进；scalar filter、Json、Date、Decimal、Bytes 一律是叶子。
    for (const logicalField of ["AND", "OR", "NOT"] as const) {
      const nested = frame.filter[logicalField];
      const filters = Array.isArray(nested) ? nested : [nested];
      for (let index = filters.length - 1; index >= 0; index -= 1) {
        if (isRecord(filters[index])) {
          stack.push({ depth: frame.depth + 1, exit: false, filter: filters[index] });
        }
      }
    }
  }
}

function assertNoTenantRelationOrderBy(
  model: string,
  value: unknown,
  metadata: TenantModelFieldMetadata | undefined,
): void {
  if (!metadata || value == null) {
    return;
  }

  const orderings = Array.isArray(value) ? value : [value];
  for (const ordering of orderings) {
    if (!isRecord(ordering)) {
      continue;
    }
    for (const relationField of metadata.relationFields) {
      if (Object.hasOwn(ordering, relationField)) {
        throw new Error(`租户模型 ${model} 禁止使用关系字段排序：${relationField}`);
      }
    }
  }
}

export function assertTenantScalarRead(
  model: TenantModelName,
  args: QueryArgs,
  metadata: TenantModelFieldMetadata | undefined,
): void {
  if (!metadata) {
    throw new Error(`租户模型 ${model} 缺少 Prisma 字段元数据`);
  }
  if (args.include != null) {
    throw new Error(`租户客户端禁止读取关系字段：${model}.include`);
  }
  if (args.select == null) {
    return;
  }
  if (!isRecord(args.select)) {
    throw new Error(`租户模型 ${model} 的 select 必须是对象`);
  }

  for (const field of Object.keys(args.select)) {
    if (!metadata.scalarFields.has(field)) {
      throw new Error(`租户客户端禁止读取关系字段：${model}.${field}`);
    }
  }
}

function copyWithoutTenantId(value: unknown): QueryArgs {
  if (!isRecord(value)) {
    return {};
  }
  const copy = { ...value };
  delete copy.tenantId;
  return copy;
}

function scopeWhere(
  model: TenantModelName,
  operation: string,
  value: unknown,
  tenantId: string,
  unique: boolean,
): QueryArgs {
  const where = isRecord(value) ? { ...value } : {};

  if (unique) {
    const selectors = UNIQUE_SELECTORS[model];
    let hasValidSelector = false;

    for (const selector of selectors ?? []) {
      const selectorValue = where[selector];
      if (selectorValue == null) {
        continue;
      }

      if (!selector.includes("_")) {
        hasValidSelector = true;
        continue;
      }

      if (!isRecord(selectorValue)) {
        throw new Error(`租户模型 ${model} 的 ${operation} 必须提供有效唯一条件`);
      }

      const scopedSelector: QueryArgs = selector.startsWith("tenantId_")
        ? { ...selectorValue, tenantId }
        : { ...selectorValue };
      const requiredFields = selector.split("_");
      if (!requiredFields.every((field) => scopedSelector[field] != null)) {
        throw new Error(`租户模型 ${model} 的 ${operation} 必须提供有效唯一条件`);
      }
      where[selector] = scopedSelector;
      hasValidSelector = true;
    }

    if (!hasValidSelector) {
      throw new Error(`租户模型 ${model} 的 ${operation} 必须提供有效唯一条件`);
    }

    // Prisma 7 的 WhereUniqueInput 允许在唯一选择器旁追加非唯一过滤条件。
    // 上方先补齐并验证复合选择器，避免把不完整或伪造的复合键交给 Prisma 运行时。
  }

  where.tenantId = tenantId;
  return where;
}

/**
 * 为 Prisma 模型操作生成不可变的租户作用域参数。
 *
 * 仅复制会被修改的参数层级，Date、Decimal、Bytes 等 Prisma 值对象保持原型与引用，
 * 避免 structuredClone 对 Decimal 等自定义实例不兼容，同时不修改调用方传入对象。
 */
export function scopeTenantOperation(
  model: TenantModelName,
  operation: string,
  originalArgs: QueryArgs | null | undefined,
  tenantId: string,
  modelMetadata: TenantModelMetadataMap,
): QueryArgs {
  if (!TENANT_MODELS.has(model)) {
    throw new Error(`TenantPrismaClient 禁止访问非租户数据模型 ${String(model)}`);
  }
  const policy = OPERATION_POLICIES[operation as TenantOperation];
  if (!policy) {
    throw new Error(`租户模型 ${model} 不支持未审计操作 ${operation}`);
  }

  const args = { ...(originalArgs ?? {}) };
  const writeRoots = [args.data, args.create, args.update];
  const metadata = modelMetadata?.[model];
  if (!metadata) {
    throw new Error(`租户模型 ${model} 缺少 Prisma 字段元数据`);
  }
  writeRoots.forEach((value) => assertNoTenantRelationWrites(model, value, metadata));
  assertNoTenantRelationFilters(model, args.where, metadata);
  assertNoTenantRelationOrderBy(model, args.orderBy, metadata);

  if (policy.writeMode === "create") {
    args.data = { ...(isRecord(args.data) ? args.data : {}), tenantId };
  } else if (policy.writeMode === "createMany") {
    if (args.data == null || (Array.isArray(args.data) && args.data.length === 0)) {
      throw new Error(`租户模型 ${model} 的 createMany.data 不能为空`);
    }
    if (Array.isArray(args.data)) {
      args.data = args.data.map((row, index) => {
        if (!isRecord(row)) {
          throw new Error(`租户模型 ${model} 的 createMany.data[${index}] 必须是对象`);
        }
        return { ...row, tenantId };
      });
    } else if (isRecord(args.data)) {
      args.data = { ...args.data, tenantId };
    } else {
      throw new Error(`租户模型 ${model} 的 createMany.data 必须是对象或对象数组`);
    }
  } else if (policy.writeMode === "upsert") {
    args.create = { ...(isRecord(args.create) ? args.create : {}), tenantId };
    args.update = copyWithoutTenantId(args.update);
  } else if (policy.writeMode === "update") {
    args.data = copyWithoutTenantId(args.data);
  }

  if (policy.requiresWhere) {
    args.where = scopeWhere(model, operation, args.where, tenantId, policy.unique);
  }

  return args;
}
