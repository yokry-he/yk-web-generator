import { NotFoundException } from "@nestjs/common";
import { tsImport } from "tsx/esm/api";
import { beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "../../../generated/prisma/client";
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
  membershipId: "membership-a",
  userId: "user-a",
};

const tenantB: TenantContext = {
  tenantId: "tenant-b",
  membershipId: "membership-b",
  userId: "user-b",
};

const tenantData = {
  [tenantA.tenantId]: {
    metrics: [
      {
        key: "metric-a",
        label: "租户 A 指标",
        value: "10",
        delta: "+1",
        tone: "success",
        chartType: "area",
        chartValue: 10,
        series: [8, 10],
      },
    ],
    trendPoints: [{ label: "A-周一", orders: 2, revenue: 100, exceptionRate: 0 }],
    queues: [{ label: "A-待处理", count: 1, tone: "warning" }],
    orders: [
      {
        id: "A-ORDER-1",
        customer: "客户 A",
        owner: "负责人 A",
        status: "review",
        amount: "100",
        priority: "high",
        channel: "A 渠道",
        createdAt: "今天",
        note: "A",
      },
    ],
    customers: [
      {
        id: "A-CUSTOMER-1",
        name: "客户 A",
        tier: "核心",
        contact: "联系人 A",
        health: 90,
        lastTouch: "今天",
        owner: "负责人 A",
        contractValue: "100",
        nextAction: "跟进 A",
      },
    ],
    setting: {
      id: "setting-a",
      key: "default",
      pageSize: 10,
      auditRetention: 30,
      notifyEmail: "tenant-a@example.com",
      riskMode: "balanced",
      autoSync: true,
      requireReview: true,
    },
    integrations: [
      { name: "A 集成", status: "正常", tone: "success", detail: "租户 A", sortOrder: 0 },
    ],
  },
  [tenantB.tenantId]: {
    metrics: [
      {
        key: "metric-b",
        label: "租户 B 指标",
        value: "20",
        delta: "+2",
        tone: "info",
        chartType: "area",
        chartValue: 20,
        series: [18, 20],
      },
    ],
    trendPoints: [{ label: "B-周一", orders: 4, revenue: 200, exceptionRate: 1 }],
    queues: [{ label: "B-待处理", count: 2, tone: "info" }],
    orders: [
      {
        id: "B-ORDER-1",
        customer: "客户 B",
        owner: "负责人 B",
        status: "review",
        amount: "200",
        priority: "medium",
        channel: "B 渠道",
        createdAt: "昨天",
        note: "B",
      },
    ],
    customers: [
      {
        id: "B-CUSTOMER-1",
        name: "客户 B",
        tier: "成长",
        contact: "联系人 B",
        health: 80,
        lastTouch: "昨天",
        owner: "负责人 B",
        contractValue: "200",
        nextAction: "跟进 B",
      },
    ],
    setting: {
      id: "setting-b",
      key: "default",
      pageSize: 20,
      auditRetention: 60,
      notifyEmail: "tenant-b@example.com",
      riskMode: "strict",
      autoSync: false,
      requireReview: false,
    },
    integrations: [
      { name: "B 集成", status: "维护", tone: "warning", detail: "租户 B", sortOrder: 0 },
    ],
  },
};

function expectDisjoint(left: string[], right: string[]) {
  expect(left.filter((value) => right.includes(value))).toEqual([]);
}

type TenantFixture = (typeof tenantData)[keyof typeof tenantData];
type MutableTenantFixture = Omit<TenantFixture, "setting"> & {
  setting: TenantFixture["setting"] | null;
};
type TenantState = Record<string, MutableTenantFixture>;

interface ServiceOptions {
  beforeOrderUpdateMany?: (tenantId: string, state: TenantState) => void;
  raceDefaultSettingsForTenant?: string;
}

function createService(options: ServiceOptions = {}) {
  const state = structuredClone(tenantData) as TenantState;
  const orderUpdateCalls: Array<{ tenantId: string; ids: string[] }> = [];
  const settingWrites: Array<{
    tenantId: string;
    operation: "create" | "update" | "upsert";
  }> = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  let racedSettingsReads = 0;
  let releaseSettingsReads: () => void = () => {};
  const settingsReadGate = new Promise<void>((resolve) => {
    releaseSettingsReads = resolve;
  });

  const tenantDb = {
    forTenant(tenant: TenantContext) {
      const data = state[tenant.tenantId];
      if (!data) throw new Error(`未知测试租户 ${tenant.tenantId}`);

      return {
        dashboardMetric: { findMany: async () => data.metrics },
        dashboardTrendPoint: { findMany: async () => data.trendPoints },
        dashboardQueueItem: { findMany: async () => data.queues },
        order: {
          findMany: async (args?: {
            where?: { id?: { in?: string[] } };
            select?: { id?: boolean };
          }) => {
            const ids = args?.where?.id?.in;
            const orders = ids ? data.orders.filter((order) => ids.includes(order.id)) : data.orders;
            return args?.select?.id ? orders.map((order) => ({ id: order.id })) : orders;
          },
          findUnique: async ({ where }: { where: { id: string } }) =>
            data.orders.find((order) => order.id === where.id) ?? null,
          create: async ({ data: created }: { data: Record<string, unknown> }) => {
            const id = String(created.id);
            const duplicate = Object.values(state).some((fixture) =>
              fixture.orders.some((order) => order.id === id),
            );
            if (duplicate) {
              throw new Prisma.PrismaClientKnownRequestError("订单主键重复", {
                code: "P2002",
                clientVersion: "7.8.0",
                meta: { target: ["id"] },
              });
            }

            const order = { ...created } as TenantFixture["orders"][number];
            (data.orders as Array<TenantFixture["orders"][number]>).push(order);
            return order;
          },
          update: async ({
            where,
            data: update,
          }: {
            where: { id: string };
            data: { status: string };
          }) => {
            const order = data.orders.find((item) => item.id === where.id);
            if (!order) throw new Error("测试订单不存在");
            order.status = update.status;
            return order;
          },
          updateMany: async ({
            where,
            data: update,
          }: {
            where: { id: { in: string[] }; status?: string };
            data: { status: string };
          }) => {
            options.beforeOrderUpdateMany?.(tenant.tenantId, state);
            orderUpdateCalls.push({ tenantId: tenant.tenantId, ids: [...where.id.in] });
            let count = 0;
            for (const order of data.orders) {
              if (
                where.id.in.includes(order.id) &&
                (!where.status || order.status === where.status)
              ) {
                order.status = update.status;
                count += 1;
              }
            }
            return { count };
          },
        },
        customer: { findMany: async () => data.customers },
        adminSetting: {
          findFirst: async () => {
            if (
              options.raceDefaultSettingsForTenant === tenant.tenantId &&
              data.setting === null &&
              racedSettingsReads < 2
            ) {
              racedSettingsReads += 1;
              if (racedSettingsReads === 2) releaseSettingsReads();
              await settingsReadGate;
              return null;
            }
            return data.setting;
          },
          findUnique: async () => data.setting,
          update: async ({
            where,
            data: update,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) => {
            if (!data.setting || data.setting.id !== where.id) throw new Error("测试设置不存在");
            settingWrites.push({ tenantId: tenant.tenantId, operation: "update" });
            data.setting = { ...data.setting, ...update } as TenantFixture["setting"];
            return data.setting;
          },
          create: async ({ data: created }: { data: TenantFixture["setting"] }) => {
            if (data.setting) {
              throw new Prisma.PrismaClientKnownRequestError("租户默认设置唯一键冲突", {
                code: "P2002",
                clientVersion: "7.8.0",
                meta: { target: ["tenantId", "key"] },
              });
            }
            settingWrites.push({ tenantId: tenant.tenantId, operation: "create" });
            data.setting = { ...created };
            return data.setting;
          },
          upsert: async ({
            update,
            create,
          }: {
            update: Record<string, unknown>;
            create: TenantFixture["setting"];
          }) => {
            settingWrites.push({ tenantId: tenant.tenantId, operation: "upsert" });
            data.setting = data.setting
              ? ({ ...data.setting, ...update } as TenantFixture["setting"])
              : { ...create };
            return data.setting;
          },
        },
        integration: { findMany: async () => data.integrations },
        auditLog: {
          create: async ({ data: created }: { data: Record<string, unknown> }) => {
            auditLogs.push({ ...created });
            return created;
          },
        },
      };
    },
  } as unknown as TenantPrismaService;
  const accounts = {} as AccountDirectoryService;
  const permissionCatalog = {} as AdminPermissionCatalogService;

  return {
    auditLogs,
    orderUpdateCalls,
    service: new AdminService(tenantDb, accounts, permissionCatalog),
    settingWrites,
    state,
  };
}

function orderInput(sequence: number) {
  return {
    customer: `客户 ${sequence}`,
    owner: `负责人 ${sequence}`,
    amount: `${sequence * 100}`,
    priority: "中",
    channel: "官网",
  };
}

describe("AdminService tenant operational data", () => {
  beforeAll(async () => {
    ({ AdminService } = await tsImport("./admin.service.ts", {
      parentURL: import.meta.url,
      tsconfig: "./tsconfig.backend.json",
    }));
  });

  it("isolates dashboardOverview collections between tenant A and tenant B", async () => {
    const { service } = createService();

    const [resultA, resultB] = await Promise.all([
      service.dashboardOverview(tenantA),
      service.dashboardOverview(tenantB),
    ]);

    expect(resultA.metrics.map((item) => item.key)).toEqual(["metric-a"]);
    expect(resultB.metrics.map((item) => item.key)).toEqual(["metric-b"]);
    expect(resultA.trendPoints.map((item) => item.label)).toEqual(["A-周一"]);
    expect(resultB.trendPoints.map((item) => item.label)).toEqual(["B-周一"]);
    expect(resultA.queues.map((item) => item.label)).toEqual(["A-待处理"]);
    expect(resultB.queues.map((item) => item.label)).toEqual(["B-待处理"]);
    expectDisjoint(
      resultA.metrics.map((item) => item.key),
      resultB.metrics.map((item) => item.key),
    );
    expectDisjoint(
      resultA.trendPoints.map((item) => item.label),
      resultB.trendPoints.map((item) => item.label),
    );
    expectDisjoint(
      resultA.queues.map((item) => item.label),
      resultB.queues.map((item) => item.label),
    );
  });

  it("isolates orders between tenant A and tenant B", async () => {
    const { service } = createService();

    const [ordersA, ordersB] = await Promise.all([
      service.orders(tenantA),
      service.orders(tenantB),
    ]);

    expect(ordersA.map((order) => order.id)).toEqual(["A-ORDER-1"]);
    expect(ordersB.map((order) => order.id)).toEqual(["B-ORDER-1"]);
    expectDisjoint(
      ordersA.map((order) => order.id),
      ordersB.map((order) => order.id),
    );
  });

  it("isolates customers between tenant A and tenant B", async () => {
    const { service } = createService();

    const [customersA, customersB] = await Promise.all([
      service.customers(tenantA),
      service.customers(tenantB),
    ]);

    expect(customersA.map((customer) => customer.id)).toEqual(["A-CUSTOMER-1"]);
    expect(customersB.map((customer) => customer.id)).toEqual(["B-CUSTOMER-1"]);
    expectDisjoint(
      customersA.map((customer) => customer.id),
      customersB.map((customer) => customer.id),
    );
  });

  it("isolates settings and integrations between tenant A and tenant B", async () => {
    const { service } = createService();

    const [settingsA, settingsB] = await Promise.all([
      service.settings(tenantA),
      service.settings(tenantB),
    ]);

    expect(settingsA.settings.notifyEmail).toBe("tenant-a@example.com");
    expect(settingsB.settings.notifyEmail).toBe("tenant-b@example.com");
    expect(settingsA.integrations.map((integration) => integration.name)).toEqual(["A 集成"]);
    expect(settingsB.integrations.map((integration) => integration.name)).toEqual(["B 集成"]);
    expectDisjoint(
      settingsA.integrations.map((integration) => integration.name),
      settingsB.integrations.map((integration) => integration.name),
    );
  });

  it("returns 404 when tenant A forges a tenant B order id", async () => {
    const { service } = createService();

    try {
      await service.updateOrderStatus(tenantA, "B-ORDER-1", "processing");
      expect.fail("伪造的跨租户订单 ID 不应更新成功");
    } catch (error) {
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getStatus()).toBe(404);
    }
  });

  it("rejects a bulk approval containing a tenant B order before update or audit", async () => {
    const { auditLogs, orderUpdateCalls, service, state } = createService();

    try {
      await service.approveOrders(tenantA, ["A-ORDER-1", "B-ORDER-1"]);
      expect.fail("混入跨租户订单的批量审核不应成功");
    } catch (error) {
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getStatus()).toBe(404);
    }

    expect(state[tenantA.tenantId].orders[0]?.status).toBe("review");
    expect(state[tenantB.tenantId].orders[0]?.status).toBe("review");
    expect(orderUpdateCalls).toEqual([]);
    expect(auditLogs).toEqual([]);
  });

  it("updates tenant A settings without changing tenant B or using upsert", async () => {
    const { auditLogs, service, settingWrites, state } = createService();
    const tenantBSetting = structuredClone(state[tenantB.tenantId].setting);

    await service.saveSettings(tenantA, {
      pageSize: 50,
      auditRetention: 90,
      notifyEmail: "saved-a@example.com",
      riskMode: "strict",
      autoSync: false,
      requireReview: false,
    });

    expect(state[tenantA.tenantId].setting?.notifyEmail).toBe("saved-a@example.com");
    expect(state[tenantB.tenantId].setting).toEqual(tenantBSetting);
    expect(settingWrites).toEqual([{ tenantId: tenantA.tenantId, operation: "update" }]);
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]?.actor).toBe(tenantA.userId);
  });

  it("creates tenant A defaults on reset without changing tenant B or using upsert", async () => {
    const { auditLogs, service, settingWrites, state } = createService();
    const tenantBSetting = structuredClone(state[tenantB.tenantId].setting);
    state[tenantA.tenantId].setting = null;

    await service.resetSettings(tenantA);

    expect(state[tenantA.tenantId].setting).toMatchObject({
      pageSize: 20,
      auditRetention: 180,
      notifyEmail: "ops@example.com",
      riskMode: "balanced",
      autoSync: true,
      requireReview: true,
    });
    expect(state[tenantB.tenantId].setting).toEqual(tenantBSetting);
    expect(settingWrites).toEqual([{ tenantId: tenantA.tenantId, operation: "create" }]);
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]?.actor).toBe(tenantA.userId);
  });

  it("creates globally distinct UUID-style order ids for two tenants with the same prefix", async () => {
    const { service, state } = createService();
    state[tenantA.tenantId].orders[0]!.id = "YK-2054";
    state[tenantB.tenantId].orders[0]!.id = "YK-2055";

    const [orderA, orderB] = await Promise.all([
      service.createOrder(tenantA, orderInput(1)),
      service.createOrder(tenantB, orderInput(2)),
    ]);

    expect(orderA.id).toMatch(/^YK-[0-9a-f]{29}$/i);
    expect(orderB.id).toMatch(/^YK-[0-9a-f]{29}$/i);
    expect(orderA.id).not.toBe(orderB.id);
    expect(orderA.id.length).toBeLessThanOrEqual(32);
    expect(orderB.id.length).toBeLessThanOrEqual(32);
  });

  it("creates distinct order ids for concurrent writes in the same tenant", async () => {
    const { service } = createService();

    const orders = await Promise.all(
      Array.from({ length: 8 }, (_, index) => service.createOrder(tenantA, orderInput(index + 1))),
    );
    const ids = orders.map((order) => order.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^YK-[0-9a-f]{29}$/i.test(id))).toBe(true);
    expect(ids.every((id) => id.length <= 32)).toBe(true);
  });

  it("recovers a concurrent first settings write after the scoped P2002 race", async () => {
    const { auditLogs, service, settingWrites, state } = createService({
      raceDefaultSettingsForTenant: tenantA.tenantId,
    });
    const tenantBSetting = structuredClone(state[tenantB.tenantId].setting);
    state[tenantA.tenantId].setting = null;

    await Promise.all([
      service.saveSettings(tenantA, {
        pageSize: 30,
        auditRetention: 60,
        notifyEmail: "race-a-1@example.com",
        riskMode: "balanced",
        autoSync: true,
        requireReview: true,
      }),
      service.saveSettings(tenantA, {
        pageSize: 40,
        auditRetention: 120,
        notifyEmail: "race-a-2@example.com",
        riskMode: "strict",
        autoSync: false,
        requireReview: false,
      }),
    ]);

    expect(["race-a-1@example.com", "race-a-2@example.com"]).toContain(
      state[tenantA.tenantId].setting?.notifyEmail,
    );
    expect(state[tenantB.tenantId].setting).toEqual(tenantBSetting);
    expect(settingWrites).toEqual([
      { tenantId: tenantA.tenantId, operation: "create" },
      { tenantId: tenantA.tenantId, operation: "update" },
    ]);
    expect(auditLogs).toHaveLength(2);
    expect(auditLogs.every((log) => log.actor === tenantA.userId)).toBe(true);
  });

  it("audits only orders actually changed from review during bulk approval", async () => {
    const { auditLogs, service, state } = createService({
      beforeOrderUpdateMany(tenantId, currentState) {
        if (tenantId === tenantA.tenantId) {
          currentState[tenantId].orders.find((order) => order.id === "A-ORDER-2")!.status =
            "processing";
        }
      },
    });
    state[tenantA.tenantId].orders.push({
      ...state[tenantA.tenantId].orders[0]!,
      id: "A-ORDER-2",
      status: "review",
    });

    await service.approveOrders(tenantA, ["A-ORDER-1", "A-ORDER-2"]);

    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]?.target).toBe("1 个订单");
  });
});
