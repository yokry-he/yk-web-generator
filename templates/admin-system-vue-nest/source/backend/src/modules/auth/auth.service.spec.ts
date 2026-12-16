import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "../../common/auth.guard";
import { AuthService } from "./auth.service";

vi.mock("../../database/prisma.service", () => ({ PrismaService: class PrismaService {} }));

const tenantA = {
  id: "tenant-a",
  code: "admin-bloom",
  name: "Admin Bloom",
  planCode: "enterprise",
  status: "active",
};

const tenantB = {
  id: "tenant-b",
  code: "northwind",
  name: "Northwind",
  planCode: "standard",
  status: "active",
};

function membership(input: {
  id: string;
  tenant: typeof tenantA;
  isDefault: boolean;
  createdAt: Date;
  primaryRoleId?: string | null;
}) {
  const primaryRoleId = input.primaryRoleId === undefined ? `role-${input.tenant.id}-primary` : input.primaryRoleId;

  return {
    id: input.id,
    tenantId: input.tenant.id,
    userId: "user-1",
    primaryRoleId,
    status: "active",
    isDefault: input.isDefault,
    expiresAt: null,
    createdAt: input.createdAt,
    tenant: input.tenant,
  };
}

function membershipWithRoles(base: ReturnType<typeof membership>) {
  const crossTenantId = base.tenantId === tenantA.id ? tenantB.id : tenantA.id;
  const primaryRole = base.primaryRoleId
    ? {
        id: base.primaryRoleId,
        tenantId: base.tenantId,
        name: base.tenantId === tenantA.id ? "租户 A 管理员" : "租户 B 管理员",
        status: "active",
        permissions: [{ permission: { name: `${base.tenantId}:read` } }],
        resources: [
          {
            tenantId: base.tenantId,
            resource: { tenantId: base.tenantId, code: `${base.tenantId}:dashboard`, enabled: true },
          },
          {
            tenantId: base.tenantId,
            resource: { tenantId: base.tenantId, code: `${base.tenantId}:disabled`, enabled: false },
          },
        ],
      }
    : null;

  return {
    ...base,
    primaryRole,
    roleAssignments: primaryRole
      ? [
          { tenantId: base.tenantId, roleId: primaryRole.id, assignedAt: new Date("2026-01-01"), role: primaryRole },
          {
            tenantId: base.tenantId,
            roleId: `role-${base.tenantId}-auditor`,
            assignedAt: new Date("2026-01-02"),
            role: {
              id: `role-${base.tenantId}-auditor`,
              tenantId: base.tenantId,
              name: "审计员",
              status: "active",
              permissions: [{ permission: { name: `${base.tenantId}:audit` } }],
              resources: [],
            },
          },
          {
            tenantId: crossTenantId,
            roleId: "cross-tenant-role",
            assignedAt: new Date("2026-01-03"),
            role: {
              id: "cross-tenant-role",
              tenantId: crossTenantId,
              name: "越界角色",
              status: "active",
              permissions: [{ permission: { name: "cross-tenant:permission" } }],
              resources: [
                {
                  tenantId: crossTenantId,
                  resource: { tenantId: crossTenantId, code: "cross-tenant:resource", enabled: true },
                },
              ],
            },
          },
        ]
      : [],
  };
}

function installAtomicSmsTransaction(prisma: any, options: { failSession?: boolean } = {}) {
  const codeExpiresAt = new Date(Date.now() + 60_000);
  let codeStatus = "pending";
  const sessions: any[] = [];
  let transactionQueue = Promise.resolve();

  const updateMany = vi.fn(async ({ where, data }: any) => {
    const matches =
      where.id === "sms-code-1" &&
      where.status === "pending" &&
      where.expiresAt?.gt instanceof Date &&
      codeExpiresAt > where.expiresAt.gt &&
      codeStatus === "pending";
    if (!matches) return { count: 0 };
    codeStatus = data.status;
    return { count: 1 };
  });
  const createSession = vi.fn(async ({ data }: any) => {
    sessions.push(data);
    if (options.failSession) throw new Error("session storage unavailable");
    return data;
  });

  prisma.session.create = createSession;
  prisma.$transaction = vi.fn((callback: (transaction: any) => Promise<unknown>) => {
    const transaction = transactionQueue.then(async () => {
      const codeStatusSnapshot = codeStatus;
      const sessionsSnapshot = [...sessions];
      try {
        return await callback({
          loginVerificationCode: { updateMany },
          session: { create: createSession },
        });
      } catch (error) {
        codeStatus = codeStatusSnapshot;
        sessions.length = 0;
        sessions.push(...sessionsSnapshot);
        throw error;
      }
    });
    transactionQueue = transaction.then(
      () => undefined,
      () => undefined,
    );
    return transaction;
  });

  return {
    codeExpiresAt,
    sessions,
    updateMany,
    createSession,
    getCodeStatus: () => codeStatus,
  };
}

describe("AuthService tenant-aware authentication", () => {
  let prisma: any;
  let jwtService: any;
  let service: AuthService;
  let user: any;
  let defaultMembership: ReturnType<typeof membership>;
  let secondaryMembership: ReturnType<typeof membership>;

  beforeEach(async () => {
    user = {
      id: "user-1",
      email: "admin@example.com",
      phone: "13800000000",
      name: "Admin",
      status: "active",
      passwordHash: await hash("correct-password", 4),
    };
    defaultMembership = membership({
      id: "membership-a",
      tenant: tenantA,
      isDefault: true,
      createdAt: new Date("2026-01-02"),
    });
    secondaryMembership = membership({
      id: "membership-b",
      tenant: tenantB,
      isDefault: false,
      createdAt: new Date("2026-01-01"),
    });

    prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(user) },
      tenantMembership: {
        findMany: vi.fn().mockResolvedValue([defaultMembership, secondaryMembership]),
        findFirst: vi.fn().mockImplementation(({ where }: any) => {
          const selected = where.tenantId === tenantB.id ? secondaryMembership : defaultMembership;
          return Promise.resolve(membershipWithRoles(selected));
        }),
      },
      session: {
        create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
        delete: vi.fn(),
      },
      loginAudit: { create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)) },
      loginVerificationCode: {
        findFirst: vi.fn(),
        update: vi.fn().mockResolvedValue(undefined),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue(undefined),
      },
    };
    prisma.$transaction = vi.fn(async (callback: (transaction: any) => Promise<unknown>) =>
      callback(prisma),
    );
    jwtService = {
      signAsync: vi.fn().mockImplementation(async (claims: object) => `signed:${JSON.stringify(claims)}`),
    };
    service = new AuthService(prisma, jwtService);
  });

  it("password login selects the default membership and returns two available tenants", async () => {
    prisma.tenantMembership.findMany.mockResolvedValue([secondaryMembership, defaultMembership]);

    const result = await service.login("ADMIN@example.com", "correct-password");

    expect(result.user.activeTenant).toEqual({
      id: tenantA.id,
      code: tenantA.code,
      name: tenantA.name,
      planCode: tenantA.planCode,
    });
    expect(result.user.availableTenants).toEqual([
      expect.objectContaining({ id: tenantA.id }),
      expect.objectContaining({ id: tenantB.id }),
    ]);
    expect(result.user.role).toBe("租户 A 管理员、审计员");
    expect(result.user.permissions).toEqual(["tenant-a:read", "tenant-a:dashboard", "tenant-a:audit"]);
    expect(result.user.permissions).not.toContain("cross-tenant:permission");
    expect(prisma.tenantMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: user.id, status: "active" }),
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }, { id: "asc" }],
      }),
    );
    expect(prisma.tenantMembership.findMany.mock.calls[0][0].where).toEqual(
      expect.objectContaining({
        OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
        tenant: { status: "active" },
      }),
    );
  });

  it("does not authorize a residual primaryRoleId after its membership assignment is revoked", async () => {
    const scopedMembership = membershipWithRoles(defaultMembership);
    scopedMembership.roleAssignments = scopedMembership.roleAssignments.filter(
      (assignment) => assignment.roleId !== scopedMembership.primaryRoleId,
    );
    prisma.tenantMembership.findFirst.mockResolvedValue(scopedMembership);

    const result = await service.login(user.email, "correct-password");

    expect(result.user.role).toBe("审计员");
    expect(result.user.permissions).toEqual(["tenant-a:audit"]);
    expect(result.user.permissions).not.toContain("tenant-a:read");
    expect(result.user.permissions).not.toContain("tenant-a:dashboard");
  });

  it("creates a session whose tenant claims match its persisted subject and writes a scoped success audit", async () => {
    await service.login(user.email, "correct-password", { ipAddress: "127.0.0.1" });

    const session = prisma.session.create.mock.calls[0][0].data;
    const claims = jwtService.signAsync.mock.calls[0][0];
    expect(session).toEqual(
      expect.objectContaining({
        userId: user.id,
        tenantId: tenantA.id,
        membershipId: defaultMembership.id,
        refreshToken: expect.any(String),
        expiresAt: expect.any(Date),
      }),
    );
    expect(session.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(claims).toEqual({
      sub: session.userId,
      tenantId: session.tenantId,
      membershipId: session.membershipId,
      sessionId: session.id,
    });
    expect(prisma.loginAudit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: user.id,
        tenantId: tenantA.id,
        membershipId: defaultMembership.id,
        status: "success",
      }),
    });
  });

  it("does not block a successful login when audit persistence fails", async () => {
    prisma.loginAudit.create.mockRejectedValue(new Error("audit storage unavailable"));

    await expect(service.login(user.email, "correct-password")).resolves.toEqual(
      expect.objectContaining({ accessToken: expect.any(String) }),
    );
  });

  it("SMS login consumes the code and uses the same tenant-aware session path", async () => {
    prisma.loginVerificationCode.findFirst.mockResolvedValue({
      id: "sms-code-1",
      codeHash: await hash("246810", 4),
    });

    const result = await service.loginWithSmsCode(user.phone, "246810");

    expect(result.user.activeTenant.id).toBe(tenantA.id);
    expect(result.user.availableTenants).toHaveLength(2);
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(prisma.loginVerificationCode.update).not.toHaveBeenCalled();
    expect(prisma.loginVerificationCode.updateMany).toHaveBeenCalledWith({
      where: {
        id: "sms-code-1",
        status: "pending",
        expiresAt: { gt: expect.any(Date) },
      },
      data: { status: "used", usedAt: expect.any(Date) },
    });
    expect(prisma.session.create).toHaveBeenCalledOnce();
    expect(jwtService.signAsync.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        sub: user.id,
        tenantId: tenantA.id,
        membershipId: defaultMembership.id,
        sessionId: expect.any(String),
      }),
    );
    expect(prisma.loginAudit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: user.id,
        tenantId: tenantA.id,
        membershipId: defaultMembership.id,
        method: "sms",
        status: "success",
      }),
    });
  });

  it("does not write a password session when JWT signing fails", async () => {
    jwtService.signAsync.mockRejectedValue(new Error("signing unavailable"));

    await expect(service.login(user.email, "correct-password")).rejects.toThrow(
      "signing unavailable",
    );

    expect(prisma.session.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("does not consume an SMS code or start a transaction when JWT signing fails", async () => {
    prisma.loginVerificationCode.findFirst.mockResolvedValue({
      id: "sms-code-1",
      codeHash: await hash("246810", 4),
    });
    jwtService.signAsync.mockRejectedValue(new Error("signing unavailable"));

    await expect(service.loginWithSmsCode(user.phone, "246810")).rejects.toThrow(
      "signing unavailable",
    );

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.loginVerificationCode.update).not.toHaveBeenCalled();
    expect(prisma.loginVerificationCode.updateMany).not.toHaveBeenCalled();
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it("does not write a switched session when JWT signing fails", async () => {
    jwtService.signAsync.mockRejectedValue(new Error("signing unavailable"));

    await expect(service.switchTenant(user.id, tenantB.id)).rejects.toThrow("signing unavailable");

    expect(prisma.session.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a lost SMS code CAS without creating a session", async () => {
    prisma.loginVerificationCode.findFirst.mockResolvedValue({
      id: "sms-code-1",
      codeHash: await hash("246810", 4),
    });
    prisma.loginVerificationCode.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.loginWithSmsCode(user.phone, "246810")).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(prisma.loginVerificationCode.updateMany).toHaveBeenCalledOnce();
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it("rolls back SMS consumption when session persistence fails", async () => {
    prisma.loginVerificationCode.findFirst.mockResolvedValue({
      id: "sms-code-1",
      codeHash: await hash("246810", 4),
    });
    const transactionState = installAtomicSmsTransaction(prisma, { failSession: true });

    await expect(service.loginWithSmsCode(user.phone, "246810")).rejects.toThrow(
      "session storage unavailable",
    );

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(transactionState.updateMany).toHaveBeenCalledOnce();
    expect(transactionState.createSession).toHaveBeenCalledOnce();
    expect(transactionState.getCodeStatus()).toBe("pending");
    expect(transactionState.sessions).toEqual([]);
  });

  it("allows only one concurrent login to consume the same SMS code", async () => {
    prisma.loginVerificationCode.findFirst.mockResolvedValue({
      id: "sms-code-1",
      codeHash: await hash("246810", 4),
    });
    const transactionState = installAtomicSmsTransaction(prisma);

    const results = await Promise.allSettled([
      service.loginWithSmsCode(user.phone, "246810"),
      service.loginWithSmsCode(user.phone, "246810"),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((result) => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toEqual(
      expect.objectContaining({ reason: expect.any(UnauthorizedException) }),
    );
    expect(transactionState.getCodeStatus()).toBe("used");
    expect(transactionState.sessions).toHaveLength(1);
    expect(transactionState.updateMany).toHaveBeenCalledTimes(2);
  });

  it("rejects a disabled global user", async () => {
    prisma.user.findUnique.mockResolvedValue({ ...user, status: "disabled" });

    await expect(service.login(user.email, "correct-password")).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.tenantMembership.findMany).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "missing",
      buildMemberships: () => [],
      assertFixture: (memberships: any[]) => expect(memberships).toEqual([]),
    },
    {
      name: "membership.status=disabled",
      buildMemberships: () => [{ ...defaultMembership, status: "disabled" }],
      assertFixture: (memberships: any[]) => expect(memberships[0].status).toBe("disabled"),
    },
    {
      name: "membership.expiresAt<=now",
      buildMemberships: () => [
        { ...defaultMembership, expiresAt: new Date(Date.now() - 1_000) },
      ],
      assertFixture: (memberships: any[]) =>
        expect(memberships[0].expiresAt.getTime()).toBeLessThanOrEqual(Date.now()),
    },
    {
      name: "tenant.status=disabled",
      buildMemberships: () => [
        { ...defaultMembership, tenant: { ...defaultMembership.tenant, status: "disabled" } },
      ],
      assertFixture: (memberships: any[]) => expect(memberships[0].tenant.status).toBe("disabled"),
    },
  ])(
    "rejects login when the effective membership set is empty: $name",
    async ({ buildMemberships, assertFixture }) => {
      const invalidMemberships = buildMemberships();
      assertFixture(invalidMemberships);
      prisma.tenantMembership.findMany.mockResolvedValue(invalidMemberships);

      await expect(service.login(user.email, "correct-password")).rejects.toThrow("账号未加入可用租户");
      expect(prisma.session.create).not.toHaveBeenCalled();
    },
  );

  it("does not send an SMS code when the active user has no available tenant", async () => {
    prisma.tenantMembership.findMany.mockResolvedValue([]);

    await expect(service.sendSmsCode(user.phone)).rejects.toThrow("账号未加入可用租户");
    expect(prisma.loginVerificationCode.create).not.toHaveBeenCalled();
  });

  it("rejects switching to a tenant outside the user's effective memberships", async () => {
    await expect(service.switchTenant(user.id, "tenant-forbidden")).rejects.toThrow("无权进入该租户");
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it.each([
    ["array", []],
    ["object", {}],
    ["blank", "   "],
    ["too long", "x".repeat(65)],
  ])("defensively rejects a %s tenantId outside HTTP", async (_label, tenantId) => {
    await expect(service.switchTenant(user.id, tenantId as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it("switches tenant by creating an independent session without deleting the old one", async () => {
    const oldLogin = await service.login(user.email, "correct-password");
    const switched = await service.switchTenant(user.id, tenantB.id);

    const sessions = prisma.session.create.mock.calls.map(([input]: any[]) => input.data);
    expect(sessions).toHaveLength(2);
    expect(sessions[1].tenantId).toBe(tenantB.id);
    expect(sessions[1].membershipId).toBe(secondaryMembership.id);
    expect(sessions[1].id).not.toBe(sessions[0].id);
    expect(switched.accessToken).not.toBe(oldLogin.accessToken);
    expect(switched.user.activeTenant.id).toBe(tenantB.id);
    expect(prisma.session.delete).not.toHaveBeenCalled();
  });

  it("profile resolves role and tenant data from the guarded membership context", async () => {
    const guardedUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      permissions: [],
      tenant: { tenantId: tenantB.id, membershipId: secondaryMembership.id, userId: user.id },
    } satisfies AuthenticatedUser;

    const profile = await service.profile(guardedUser);

    expect(profile.activeTenant.id).toBe(tenantB.id);
    expect(profile.role).toBe("租户 B 管理员、审计员");
    expect(profile.permissions).toEqual(["tenant-b:read", "tenant-b:dashboard", "tenant-b:audit"]);
    expect(prisma.tenantMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: secondaryMembership.id,
          tenantId: tenantB.id,
          userId: user.id,
        }),
      }),
    );
  });
});
