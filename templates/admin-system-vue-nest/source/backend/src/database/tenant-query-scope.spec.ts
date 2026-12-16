import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Prisma } from "../../generated/prisma/client";
import { TenantPrismaService, type TenantPrismaClient } from "./tenant-prisma.service";
import { GENERATED_TENANT_MODEL_METADATA } from "./generated/tenant-model-metadata";
import { assertRelationScalarAttackCoverage } from "./tenant-relation-scalar-test-support";
import {
  TENANT_MODELS,
  TENANT_OPERATIONS,
  scopeTenantOperation,
  tenantQueryScopeTestApi,
  type TenantModelMetadataMap,
  type TenantModelName,
} from "./tenant-query-scope";

const TENANT_ID = "tenant-a";
const TENANT_DELEGATE_KEYS = [
  "adminSetting",
  "auditLog",
  "customer",
  "dashboardMetric",
  "dashboardQueueItem",
  "dashboardTrendPoint",
  "department",
  "employee",
  "environment",
  "integration",
  "membershipRole",
  "order",
  "organization",
  "role",
  "roleResource",
  "systemResource",
  "tenantMembership",
  "tenantSecret",
  "workspace",
] as const;

const TEST_MODEL_METADATA_OVERRIDES: Partial<TenantModelMetadataMap> = {
  DashboardMetric: {
    scalarFields: new Set(["id", "tenantId", "series", "createdAt"]),
    relationFields: new Set(["tenant"]),
    relationScalarFields: new Set(["tenantId"]),
  },
  Order: {
    scalarFields: new Set(["id", "tenantId", "status", "amount", "createdOn"]),
    relationFields: new Set(["tenant"]),
    relationScalarFields: new Set(["tenantId"]),
  },
  Organization: {
    scalarFields: new Set(["id", "tenantId", "name", "parentId"]),
    relationFields: new Set(["tenant", "parent", "children", "departments", "employees"]),
    relationScalarFields: new Set(["tenantId", "parentId"]),
  },
  TenantMembership: {
    scalarFields: new Set(["id", "tenantId", "userId", "primaryRoleId", "status"]),
    relationFields: new Set([
      "tenant",
      "user",
      "primaryRole",
      "roleAssignments",
      "employee",
      "sessions",
      "loginAudits",
    ]),
    relationScalarFields: new Set(["tenantId", "userId", "primaryRoleId"]),
  },
  Employee: {
    scalarFields: new Set([
      "id",
      "tenantId",
      "organizationId",
      "departmentId",
      "membershipId",
    ]),
    relationFields: new Set(["tenant", "organization", "department", "membership"]),
    relationScalarFields: new Set([
      "tenantId",
      "organizationId",
      "departmentId",
      "membershipId",
    ]),
  },
  Department: {
    scalarFields: new Set(["id", "tenantId", "organizationId", "parentId"]),
    relationFields: new Set(["tenant", "organization", "parent", "children", "employees"]),
    relationScalarFields: new Set(["tenantId", "organizationId", "parentId"]),
  },
  SystemResource: {
    scalarFields: new Set(["id", "tenantId", "parentId"]),
    relationFields: new Set(["tenant", "parent", "children", "roles"]),
    relationScalarFields: new Set(["tenantId", "parentId"]),
  },
  RoleResource: {
    scalarFields: new Set(["tenantId", "roleId", "resourceId"]),
    relationFields: new Set(["tenant", "role", "resource"]),
    relationScalarFields: new Set(["tenantId", "roleId", "resourceId"]),
  },
  MembershipRole: {
    scalarFields: new Set(["tenantId", "membershipId", "roleId"]),
    relationFields: new Set(["tenant", "membership", "role"]),
    relationScalarFields: new Set(["tenantId", "membershipId", "roleId"]),
  },
  TenantSecret: {
    scalarFields: new Set(["id", "tenantId", "workspaceId", "environmentId"]),
    relationFields: new Set(["tenant", "workspace", "environment"]),
    relationScalarFields: new Set(["tenantId", "workspaceId", "environmentId"]),
  },
};

const TEST_MODEL_METADATA = Object.freeze(
  Object.fromEntries(
    [...TENANT_MODELS].map((model) => [
      model,
      TEST_MODEL_METADATA_OVERRIDES[model] ?? {
        scalarFields: new Set(["id", "tenantId"]),
        relationFields: new Set(["tenant"]),
        relationScalarFields: new Set(["tenantId"]),
      },
    ]),
  ),
) as TenantModelMetadataMap;

const RELATION_SCALAR_ATTACK_FIELDS = {
  Department: ["organizationId", "parentId"],
  Employee: ["departmentId", "membershipId", "organizationId"],
  MembershipRole: ["membershipId", "roleId"],
  Organization: ["parentId"],
  RoleResource: ["resourceId", "roleId"],
  SystemResource: ["parentId"],
  TenantMembership: ["primaryRoleId", "userId"],
  TenantSecret: ["environmentId", "workspaceId"],
} as const satisfies Partial<Record<TenantModelName, readonly string[]>>;

const RELATION_SCALAR_ATTACK_CASES = Object.entries(RELATION_SCALAR_ATTACK_FIELDS).flatMap(
  ([model, fields]) => fields.map((field) => [model as TenantModelName, field] as const),
);

function scopeForTest(
  model: TenantModelName,
  operation: string,
  args: Record<string, unknown> | null | undefined,
  tenantId = TENANT_ID,
) {
  return scopeTenantOperation(model, operation, args, tenantId, TEST_MODEL_METADATA);
}

describe("scopeTenantOperation", () => {
  it("exposes only audited tenant model names and requires metadata in its helper type", () => {
    expectTypeOf<Parameters<typeof scopeTenantOperation>[0]>().toEqualTypeOf<TenantModelName>();
    expectTypeOf<Parameters<typeof scopeTenantOperation>[4]>().toEqualTypeOf<TenantModelMetadataMap>();
  });

  it("rejects a tenant relation write when metadata is missing", () => {
    expect(() =>
      scopeTenantOperation(
        "Organization",
        "update",
        { where: { id: "org-1" }, data: { children: { deleteMany: {} } } },
        TENANT_ID,
        undefined as unknown as TenantModelMetadataMap,
      ),
    ).toThrow("租户模型 Organization 缺少 Prisma 字段元数据");
  });

  it("rejects an unknown model instead of passing its args through", () => {
    const args = { where: { id: "user-1" } };
    expect(() =>
      scopeTenantOperation(
        "User" as TenantModelName,
        "findUnique",
        args,
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toThrow("TenantPrismaClient 禁止访问非租户数据模型 User");
  });

  it("keeps the audited tenant model list aligned with the current tenant business models", () => {
    expect([...TENANT_MODELS].sort()).toEqual(
      [
        "AdminSetting",
        "AuditLog",
        "Customer",
        "DashboardMetric",
        "DashboardQueueItem",
        "DashboardTrendPoint",
        "Department",
        "Employee",
        "Environment",
        "Integration",
        "MembershipRole",
        "Order",
        "Organization",
        "Role",
        "RoleResource",
        "SystemResource",
        "TenantMembership",
        "TenantSecret",
        "Workspace",
      ].sort(),
    );
  });

  it("accounts for every schema model with tenantId and excludes only audited auth control-plane models", () => {
    const schema = readFileSync(new URL("../../../prisma/schema.prisma", import.meta.url), "utf8");
    const modelsWithTenantId = [...schema.matchAll(/model\s+(\w+)\s+\{([\s\S]*?)\n\}/g)]
      .filter(([, , body]) => /^\s+tenantId\s+/m.test(body))
      .map(([, model]) => model)
      .sort();

    expect(modelsWithTenantId).toEqual([...TENANT_MODELS, "LoginAudit", "Session"].sort());
  });

  it("keeps every operation policy and unique-selector model compile-time exhaustive", () => {
    expect(Object.keys(tenantQueryScopeTestApi.operationPolicies).sort()).toEqual(
      [...TENANT_OPERATIONS].sort(),
    );
    expect(Object.keys(tenantQueryScopeTestApi.uniqueSelectors).sort()).toEqual(
      [...TENANT_MODELS].sort(),
    );
  });

  it("keeps audited unique selectors aligned with the current Prisma schema", () => {
    const schema = readFileSync(new URL("../../../prisma/schema.prisma", import.meta.url), "utf8");

    for (const model of TENANT_MODELS) {
      const body = schema.match(new RegExp(`model\\s+${model}\\s+\\{([\\s\\S]*?)\\n\\}`))?.[1];
      expect(body, `${model} must exist in schema.prisma`).toBeDefined();
      const schemaSelectors = new Set<string>();
      for (const match of body!.matchAll(/^\s*(\w+)\s+[^\n]*@(id|unique)(?:\s|\(|$)/gm)) {
        schemaSelectors.add(match[1]);
      }
      for (const match of body!.matchAll(/@@(?:id|unique)\(\[([^\]]+)\]/g)) {
        schemaSelectors.add(
          match[1]
            .split(",")
            .map((field) => field.trim())
            .join("_"),
        );
      }

      expect([...tenantQueryScopeTestApi.uniqueSelectors[model]].sort()).toEqual(
        [...schemaSelectors].sort(),
      );
    }
  });

  it.each([
    "findMany",
    "findFirst",
    "findFirstOrThrow",
    "count",
    "aggregate",
    "groupBy",
  ])("forces tenantId into %s filters", (operation) => {
    expect(
      scopeForTest(
        "Order",
        operation,
        { where: { status: "pending", tenantId: "tenant-b" } },
        TENANT_ID,
      ),
    ).toEqual({ where: { status: "pending", tenantId: TENANT_ID } });
  });

  it.each(["findUnique", "findUniqueOrThrow", "update", "delete", "upsert"])(
    "uses Prisma extended unique filters for %s without replacing the unique selector",
    (operation) => {
      const args = {
        where: { id: "order-1" },
        ...(operation === "update" ? { data: { status: "done" } } : {}),
        ...(operation === "upsert"
          ? { create: { id: "order-1" }, update: { status: "done" } }
          : {}),
      };

      expect(scopeForTest("Order", operation, args, TENANT_ID)).toMatchObject({
        where: { id: "order-1", tenantId: TENANT_ID },
      });
    },
  );

  it("rewrites a forged tenantId inside a compound unique selector", () => {
    expect(
      scopeForTest(
        "TenantMembership",
        "findUnique",
        {
          where: {
            tenantId_userId: { tenantId: "tenant-b", userId: "user-1" },
          },
        },
        TENANT_ID,
      ),
    ).toEqual({
      where: {
        tenantId_userId: { tenantId: TENANT_ID, userId: "user-1" },
        tenantId: TENANT_ID,
      },
    });
  });

  it("completes a compound unique selector that omitted tenantId", () => {
    expect(
      scopeForTest(
        "TenantMembership",
        "findUnique",
        { where: { tenantId_userId: { userId: "user-1" } } },
        TENANT_ID,
      ),
    ).toEqual({
      where: {
        tenantId_userId: { tenantId: TENANT_ID, userId: "user-1" },
        tenantId: TENANT_ID,
      },
    });
  });

  it("rejects an incomplete compound unique selector", () => {
    expect(() =>
      scopeForTest(
        "TenantMembership",
        "findUnique",
        { where: { tenantId_userId: { tenantId: "tenant-b" } } },
        TENANT_ID,
      ),
    ).toThrow("租户模型 TenantMembership 的 findUnique 必须提供有效唯一条件");
  });

  it.each(["findUnique", "findUniqueOrThrow", "update", "delete", "upsert"])(
    "rejects %s when the caller did not provide a valid unique selector",
    (operation) => {
      const args = {
        where: { status: "pending" },
        ...(operation === "update" ? { data: { status: "done" } } : {}),
        ...(operation === "upsert" ? { create: { id: "order-1" }, update: {} } : {}),
      };

      expect(() => scopeForTest("Order", operation, args, TENANT_ID)).toThrow(
        `租户模型 Order 的 ${operation} 必须提供有效唯一条件`,
      );
    },
  );

  it.each(["updateMany", "deleteMany"])("forces tenantId into %s", (operation) => {
    expect(
      scopeForTest(
        "Order",
        operation,
        {
          where: { tenantId: "tenant-b" },
          ...(operation === "updateMany" ? { data: { status: "done" } } : {}),
        },
        TENANT_ID,
      ),
    ).toMatchObject({ where: { tenantId: TENANT_ID } });
  });

  it("overrides tenantId for create without mutating the caller args", () => {
    const original = { data: { id: "order-1", tenantId: "tenant-b" } };

    expect(scopeForTest("Order", "create", original, TENANT_ID)).toEqual({
      data: { id: "order-1", tenantId: TENANT_ID },
    });
    expect(original).toEqual({ data: { id: "order-1", tenantId: "tenant-b" } });
  });

  it.each([
    [
      [{ id: "1" }, { id: "2", tenantId: "tenant-b" }],
      [
        { id: "1", tenantId: TENANT_ID },
        { id: "2", tenantId: TENANT_ID },
      ],
    ],
    [{ id: "1", tenantId: "tenant-b" }, { id: "1", tenantId: TENANT_ID }],
  ])("scopes array and single-object createMany data", (data, expected) => {
    expect(scopeForTest("Order", "createMany", { data }, TENANT_ID)).toEqual({
      data: expected,
    });
  });

  it.each([{ data: undefined }, { data: null }, { data: [] }])(
    "rejects missing or empty createMany data: %j",
    (args) => {
      expect(() => scopeForTest("Order", "createMany", args, TENANT_ID)).toThrow(
        "createMany.data 不能为空",
      );
    },
  );

  it("rejects a non-object row inside createMany data", () => {
    expect(() =>
      scopeForTest("Order", "createMany", { data: [{ id: "1" }, null] }, TENANT_ID),
    ).toThrow("createMany.data[1] 必须是对象");
  });

  it.each(["update", "updateMany"])("removes tenantId from %s data", (operation) => {
    expect(
      scopeForTest(
        "Order",
        operation,
        { where: { id: "order-1" }, data: { tenantId: "tenant-b", status: "done" } },
        TENANT_ID,
      ),
    ).toMatchObject({
      data: { status: "done" },
      where: { id: "order-1", tenantId: TENANT_ID },
    });
  });

  it("scopes both upsert branches and prevents tenant reassignment", () => {
    expect(
      scopeForTest(
        "Order",
        "upsert",
        {
          where: { id: "order-1" },
          create: { id: "order-1", tenantId: "tenant-b" },
          update: { tenantId: "tenant-b", status: "done" },
        },
        TENANT_ID,
      ),
    ).toEqual({
      where: { id: "order-1", tenantId: TENANT_ID },
      create: { id: "order-1", tenantId: TENANT_ID },
      update: { status: "done" },
    });
  });

  it.each(["create", "createMany", "upsert", "connectOrCreate"])(
    "rejects relation writes using a nested %s envelope",
    (nestedOperation) => {
      const nestedWrite = { children: { [nestedOperation]: { data: { id: "child-1" } } } };
      const args =
        nestedOperation === "upsert"
          ? { where: { id: "org-1" }, create: nestedWrite, update: {} }
          : { data: nestedWrite };

      expect(() =>
        scopeTenantOperation(
          "Organization",
          nestedOperation === "upsert" ? "upsert" : "create",
          args,
          TENANT_ID,
          TEST_MODEL_METADATA,
        ),
      ).toThrow("租户模型 Organization 禁止写入关系字段：children");
    },
  );

  it.each([
    ["updates a global user", "TenantMembership", "update", { user: { update: { passwordHash: "after" } } }],
    ["connects a tenant", "TenantMembership", "update", { tenant: { connect: { id: "tenant-b" } } }],
    ["deletes sessions", "TenantMembership", "update", { sessions: { deleteMany: {} } }],
    ["updates organization children", "Organization", "update", { children: { updateMany: { where: {}, data: { status: "disabled" } } } }],
  ])("rejects any relation write when it %s", (_label, model, operation, data) => {
    expect(() =>
      scopeTenantOperation(
        model as TenantModelName,
        operation,
        { where: { id: "record-1" }, data },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toThrow(`租户模型 ${model} 禁止写入关系字段`);
  });

  it("keeps the unchecked FK attack matrix exhaustive against generated DMMF metadata", () => {
    const covered = RELATION_SCALAR_ATTACK_CASES.map(([model, field]) => `${model}.${field}`);

    expect(() => assertRelationScalarAttackCoverage(covered)).not.toThrow();
  });

  it.each(RELATION_SCALAR_ATTACK_CASES)(
    "rejects unchecked relation scalar write %s.%s",
    (model, field) => {
    expect(() =>
      scopeTenantOperation(
        model,
        "create",
        { data: { [field]: "foreign-id" } },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toThrow(`租户模型 ${model} 禁止写入关系标量字段：${field}`);
    },
  );

  it("does not reject tenantId as an unchecked relation scalar because scoping owns it", () => {
    expect(
      scopeForTest(
        "TenantMembership",
        "update",
        { where: { id: "membership-1" }, data: { tenantId: "forged" } },
        TENANT_ID,
      ),
    ).toEqual({ where: { id: "membership-1", tenantId: TENANT_ID }, data: {} });
  });

  it.each([
    { user: { passwordHash: "exact-hash" } },
    { user: { passwordHash: { startsWith: "hash-prefix" } } },
    { AND: [{ status: "active" }, { user: { passwordHash: "hash" } }] },
    { OR: [{ user: { passwordHash: "hash" } }, { status: "active" }] },
    { NOT: { user: { passwordHash: "hash" } } },
  ])("rejects relation filters in the where logical tree: %j", (where) => {
    expect(() =>
      scopeTenantOperation(
        "TenantMembership",
        "findMany",
        { where },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toThrow("租户模型 TenantMembership 禁止使用关系字段过滤：user");
  });

  it.each([
    { user: { name: "asc" } },
    [{ status: "asc" }, { user: { name: "desc" } }],
  ])("rejects relation fields in orderBy: %j", (orderBy) => {
    expect(() =>
      scopeTenantOperation(
        "TenantMembership",
        "findMany",
        { orderBy },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toThrow("租户模型 TenantMembership 禁止使用关系字段排序：user");
  });

  it("allows scalar filters and sorting without traversing scalar values", () => {
    const date = new Date("2026-07-13T00:00:00.000Z");
    const dashboardArgs = {
      where: {
        AND: [
          { series: { path: "$.user", equals: { user: { passwordHash: "json-leaf" } } } },
          { createdAt: { gte: date } },
        ],
      },
      orderBy: [{ createdAt: "desc" }],
    };

    const dashboardScoped = scopeTenantOperation(
      "DashboardMetric",
      "findMany",
      dashboardArgs,
      TENANT_ID,
      TEST_MODEL_METADATA,
    );
    expect(dashboardScoped).toEqual({
      ...dashboardArgs,
      where: { ...dashboardArgs.where, tenantId: TENANT_ID },
    });
    expect(((dashboardScoped.where as any).AND[1].createdAt.gte)).toBe(date);

    const decimal = new Prisma.Decimal("10.50");
    const orderArgs = {
      where: { AND: [{ status: { startsWith: "active" } }, { amount: { gte: decimal } }] },
      orderBy: [{ status: "asc" }, { createdOn: "desc" }],
    };
    const orderScoped = scopeTenantOperation(
      "Order",
      "findMany",
      orderArgs,
      TENANT_ID,
      TEST_MODEL_METADATA,
    );

    expect(orderScoped).toEqual({ ...orderArgs, where: { ...orderArgs.where, tenantId: TENANT_ID } });
    expect(((orderScoped.where as any).AND[1].amount.gte)).toBe(decimal);
  });

  it("rejects a cyclic where logical tree with a clear error", () => {
    const where: Record<string, unknown> = {};
    where.AND = [where];

    expect(() =>
      scopeTenantOperation(
        "TenantMembership",
        "findMany",
        { where },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toThrow("租户模型 TenantMembership 的 where 包含循环引用");
  });

  it("rejects a where logical tree deeper than 64 levels", () => {
    let where: Record<string, unknown> = { status: "active" };
    for (let depth = 0; depth < 65; depth += 1) {
      where = { NOT: where };
    }

    expect(() =>
      scopeTenantOperation(
        "TenantMembership",
        "findMany",
        { where },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toThrow("租户模型 TenantMembership 的 where 超过最大深度 64");
  });

  it("rejects a where logical tree exceeding 1000 filter nodes", () => {
    const where = { OR: Array.from({ length: 1001 }, () => ({ status: "active" })) };

    expect(() =>
      scopeTenantOperation(
        "TenantMembership",
        "findMany",
        { where },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toThrow("租户模型 TenantMembership 的 where 超过最大节点数 1000");
  });

  it("treats Json create/upsert keys as scalar content instead of nested relation writes", () => {
    const series = { create: { label: "legal-json" }, upsert: { value: 1 } };

    expect(
      scopeTenantOperation(
        "DashboardMetric",
        "create",
        { data: { key: "metric-1", series } },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toEqual({ data: { key: "metric-1", series, tenantId: TENANT_ID } });
  });

  it("treats a Json atomic set payload as a scalar leaf", () => {
    const data = { series: { set: { create: { label: "legal-json" } } } };

    expect(
      scopeTenantOperation(
        "DashboardMetric",
        "updateMany",
        { where: {}, data },
        TENANT_ID,
        TEST_MODEL_METADATA,
      ),
    ).toEqual({ where: { tenantId: TENANT_ID }, data });
  });

  it("does not mistake legal top-level create and upsert envelopes for nested writes", () => {
    expect(
      scopeForTest("Order", "create", { data: { id: "order-1" } }, TENANT_ID),
    ).toEqual({ data: { id: "order-1", tenantId: TENANT_ID } });
    expect(
      scopeForTest(
        "Order",
        "upsert",
        { where: { id: "order-1" }, create: { id: "order-1" }, update: {} },
        TENANT_ID,
      ),
    ).toEqual({
      where: { id: "order-1", tenantId: TENANT_ID },
      create: { id: "order-1", tenantId: TENANT_ID },
      update: {},
    });
  });

  it("preserves Date and Decimal values and never mutates the original args", () => {
    const date = new Date("2026-07-13T00:00:00.000Z");
    const decimal = new Prisma.Decimal("123.45");
    const original = {
      where: { createdOn: { gte: date } },
      data: { amount: decimal, tenantId: "tenant-b" },
    };

    const scoped = scopeForTest("Order", "updateMany", original, TENANT_ID);

    expect(scoped).toEqual({
      where: { createdOn: { gte: date }, tenantId: TENANT_ID },
      data: { amount: decimal },
    });
    expect((scoped.data as { amount: Prisma.Decimal }).amount).toBe(decimal);
    expect((scoped.where as { createdOn: { gte: Date } }).createdOn.gte).toBe(date);
    expect(original.data).toEqual({ amount: decimal, tenantId: "tenant-b" });
  });

  it("fails closed for an unaudited tenant operation", () => {
    expect(() => scopeForTest("Order", "findRaw", {}, TENANT_ID)).toThrow(
      "租户模型 Order 不支持未审计操作 findRaw",
    );
  });
});

describe("TenantPrismaService", () => {
  const operations = [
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

  function createExtendedClient() {
    return Object.fromEntries(
      TENANT_DELEGATE_KEYS.map((key) => [
        key,
        {
          ...Object.fromEntries(operations.map((operation) => [operation, vi.fn(async (args) => args)])),
          $parent: { $queryRaw: vi.fn(), tenant: {} },
          fields: {},
        },
      ]),
    ) as Record<string, Record<string, unknown>>;
  }

  function createServiceHarness(
    omittedModel?: TenantModelName,
    fieldOverrides: Partial<
      Record<
        TenantModelName,
        Array<{ name: string; kind: string }>
      >
    > = {},
  ) {
    let extension: Record<string, any> | undefined;
    const extendedClient = Object.assign(createExtendedClient(), {
      $parent: { $queryRaw: vi.fn() },
      _request: vi.fn(),
      _executeRequest: vi.fn(),
      _runtimeDataModel: {},
      $queryRaw: vi.fn(),
      $transaction: vi.fn(),
      tenant: {},
      user: {},
      session: {},
      loginAudit: {},
      permission: {},
    });
    const prisma = {
      _runtimeDataModel: {
        models: Object.fromEntries(
          [...TENANT_MODELS].filter((model) => model !== omittedModel).map((model) => {
            const metadata = GENERATED_TENANT_MODEL_METADATA[model];
            return [
              model,
              {
                fields: fieldOverrides[model] ?? [
                  ...metadata.scalarFields.map((name) => ({ name, kind: "scalar" })),
                  ...metadata.relationFields.map((name) => ({ name, kind: "object" })),
                ],
              },
            ];
          }),
        ),
      },
      $extends: vi.fn((value: Record<string, any>) => {
        extension = value;
        return extendedClient;
      }),
    };

    return {
      extendedClient,
      getExtension: () => extension,
      service: new TenantPrismaService(prisma as never),
    };
  }

  it("exposes only tenant delegates and audited delegate operations in its public type", () => {
    expectTypeOf<TenantPrismaClient>().toHaveProperty("order");
    expectTypeOf<TenantPrismaClient>().not.toHaveProperty("user");
    expectTypeOf<TenantPrismaClient>().not.toHaveProperty("$queryRaw");
    expectTypeOf<TenantPrismaClient["order"]>().toHaveProperty("findMany");
    expectTypeOf<TenantPrismaClient["order"]>().not.toHaveProperty("findRaw");
    expectTypeOf<TenantPrismaClient["order"]>().not.toHaveProperty("createManyAndReturn");
    expectTypeOf<TenantPrismaClient["order"]>().not.toHaveProperty("fields");

    if (false) {
      const client = null as unknown as TenantPrismaClient;
      // @ts-expect-error 控制面 delegate 不属于租户客户端 API。
      void client.user;
      // @ts-expect-error 未审计 raw model 操作不属于租户 delegate API。
      void client.order.findRaw;
      // @ts-expect-error Prisma 新增操作必须经过审计后才能加入租户 delegate API。
      void client.order.createManyAndReturn;
      // @ts-expect-error 字段引用对象不属于租户 delegate API。
      void client.order.fields;
    }
  });

  it("validates tenantId and runs model operations through the Prisma 7 query hook", async () => {
    const { extendedClient, getExtension, service } = createServiceHarness();

    expect(() =>
      service.forTenant({ tenantId: "   ", membershipId: "m-1", userId: "u-1" }),
    ).toThrow("tenantId 不能为空");

    const client = service.forTenant({
      tenantId: TENANT_ID,
      membershipId: "m-1",
      userId: "u-1",
    });
    const query = vi.fn(async (args) => args);
    const hook = getExtension()?.query.$allModels.$allOperations;

    await expect(
      hook({
        model: "Order",
        operation: "findMany",
        args: { where: { tenantId: "tenant-b" } },
        query,
      }),
    ).resolves.toEqual({ where: { tenantId: TENANT_ID } });
    await expect(client.order.findMany({ where: {} })).resolves.toEqual({ where: {} });
    expect(extendedClient.order.findMany).toHaveBeenCalledWith({ where: {} });
  });

  it("returns a frozen, null-prototype facade containing only tenant data delegates", () => {
    const { service } = createServiceHarness();
    const client = service.forTenant({
      tenantId: TENANT_ID,
      membershipId: "m-1",
      userId: "u-1",
    });

    expect(Object.getPrototypeOf(client)).toBeNull();
    expect(Object.isFrozen(client)).toBe(true);
    expect(Reflect.ownKeys(client).sort()).toEqual([...TENANT_DELEGATE_KEYS].sort());
    expect(TENANT_DELEGATE_KEYS.length * operations.length).toBe(285);
    for (const key of TENANT_DELEGATE_KEYS) {
      expect(Object.getPrototypeOf(client[key])).toBeNull();
      expect(Object.isFrozen(client[key])).toBe(true);
      expect(Reflect.ownKeys(client[key]).sort()).toEqual([...operations].sort());
    }
  });

  it.each([
    "$parent",
    "_request",
    "_executeRequest",
    "_runtimeDataModel",
    "$queryRaw",
    "$executeRaw",
    "$queryRawUnsafe",
    "$executeRawUnsafe",
    "$transaction",
    "$extends",
    "tenant",
    "user",
    "session",
    "loginAudit",
    "permission",
    "rolePermission",
    "loginVerificationCode",
  ])("does not expose client escape or control-plane property %s", (property) => {
    const { service } = createServiceHarness();
    const client = service.forTenant({
      tenantId: TENANT_ID,
      membershipId: "m-1",
      userId: "u-1",
    }) as unknown as Record<string, unknown>;

    expect(property in client).toBe(false);
    expect(client[property]).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(client, property)).toBeUndefined();
  });

  it("does not expose $parent or extension context escape paths on model delegates", () => {
    const { service } = createServiceHarness();
    const client = service.forTenant({
      tenantId: TENANT_ID,
      membershipId: "m-1",
      userId: "u-1",
    });
    const delegate = client.order as unknown as Record<string, unknown>;

    expect(delegate.$parent).toBeUndefined();
    expect(Prisma.getExtensionContext(delegate).$parent).toBeUndefined();
    expect(delegate.fields).toBeUndefined();
  });

  it("fails closed if an extension hook ever receives a control-plane model", async () => {
    const { getExtension, service } = createServiceHarness();
    service.forTenant({ tenantId: TENANT_ID, membershipId: "m-1", userId: "u-1" });
    const hook = getExtension()?.query.$allModels.$allOperations;

    await expect(
      hook({ model: "User", operation: "findMany", args: {}, query: vi.fn() }),
    ).rejects.toThrow("TenantPrismaClient 禁止访问非租户数据模型 User");
  });

  it("fails service construction when any tenant runtime model metadata is missing", () => {
    expect(() => createServiceHarness("Organization")).toThrow(
      "TenantPrismaService 缺少租户模型 Organization 的 runtime metadata",
    );
  });

  it.each([
    [
      "unknown field kind",
      [
        { name: "id", kind: "scalar" },
        { name: "tenantId", kind: "scalar" },
        { name: "mystery", kind: "unsupported" },
      ],
      "租户模型 Organization 的字段 mystery 使用未知 runtime kind unsupported",
    ],
    ["empty fields", [], "租户模型 Organization 的 runtime fields 不能为空"],
    [
      "missing tenantId",
      [{ name: "id", kind: "scalar" }],
      "租户模型 Organization 的 runtime metadata 缺少 scalar tenantId",
    ],
    [
      "tenantId relation",
      [
        { name: "id", kind: "scalar" },
        { name: "tenantId", kind: "object" },
      ],
      "租户模型 Organization 的 runtime metadata 缺少 scalar tenantId",
    ],
  ])("fails service construction for %s metadata", (_caseName, fields, message) => {
    expect(() => createServiceHarness(undefined, { Organization: fields })).toThrow(message);
  });

  it("treats enum runtime fields as readable scalar fields", async () => {
    const organizationMetadata = GENERATED_TENANT_MODEL_METADATA.Organization;
    const { getExtension, service } = createServiceHarness(undefined, {
      Organization: [
        ...organizationMetadata.scalarFields.map((name) => ({
          name,
          kind: name === "status" ? "enum" : "scalar",
        })),
        ...organizationMetadata.relationFields.map((name) => ({ name, kind: "object" })),
      ],
    });
    service.forTenant({ tenantId: TENANT_ID, membershipId: "m-1", userId: "u-1" });
    const hook = getExtension()?.query.$allModels.$allOperations;

    await expect(
      hook({
        model: "Organization",
        operation: "findMany",
        args: { select: { id: true, status: true } },
        query: vi.fn(async (args) => args),
      }),
    ).resolves.toEqual({
      select: { id: true, status: true },
      where: { tenantId: TENANT_ID },
    });
  });

  it.each([
    ["include", { user: true }],
    ["select", { id: true, user: true }],
    ["select", { id: true, user: false }],
  ])("rejects TenantMembership relation reads through %s", async (key, value) => {
    const { getExtension, service } = createServiceHarness();
    service.forTenant({ tenantId: TENANT_ID, membershipId: "m-1", userId: "u-1" });
    const hook = getExtension()?.query.$allModels.$allOperations;

    await expect(
      hook({
        model: "TenantMembership",
        operation: "findMany",
        args: { [key]: value },
        query: vi.fn(),
      }),
    ).rejects.toThrow("租户客户端禁止读取关系字段");
  });

  it("allows a scalar-only select", async () => {
    const { getExtension, service } = createServiceHarness();
    service.forTenant({ tenantId: TENANT_ID, membershipId: "m-1", userId: "u-1" });
    const hook = getExtension()?.query.$allModels.$allOperations;
    const query = vi.fn(async (args) => args);

    await expect(
      hook({
        model: "TenantMembership",
        operation: "findMany",
        args: { select: { id: true, userId: true, status: true } },
        query,
      }),
    ).resolves.toEqual({
      select: { id: true, userId: true, status: true },
      where: { tenantId: TENANT_ID },
    });
  });

});
