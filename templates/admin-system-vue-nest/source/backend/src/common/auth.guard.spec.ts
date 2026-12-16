import { UnauthorizedException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JwtAuthGuard } from "./auth.guard";

vi.mock("../database/prisma.service", () => ({ PrismaService: class PrismaService {} }));

const claims = {
  sub: "user-1",
  tenantId: "tenant-a",
  membershipId: "membership-a",
  sessionId: "session-a",
};

function createExecutionContext(request: any) {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as any;
}

function activeMembership() {
  const role = {
    id: "role-a",
    tenantId: claims.tenantId,
    name: "管理员",
    status: "active",
    permissions: [{ permission: { name: "tenant-a:read" } }],
    resources: [
      {
        tenantId: claims.tenantId,
        resource: { tenantId: claims.tenantId, code: "tenant-a:dashboard", enabled: true },
      },
      {
        tenantId: "tenant-b",
        resource: { tenantId: "tenant-b", code: "cross-tenant:resource", enabled: true },
      },
    ],
  };

  return {
    id: claims.membershipId,
    tenantId: claims.tenantId,
    userId: claims.sub,
    primaryRoleId: role.id,
    status: "active",
    expiresAt: null,
    user: {
      id: claims.sub,
      email: "admin@example.com",
      phone: "13800000000",
      name: "Admin",
      status: "active",
    },
    tenant: {
      id: claims.tenantId,
      status: "active",
      workspaces: [
        { id: "workspace-disabled", isDefault: true, status: "disabled", createdAt: new Date("2025-01-01") },
        { id: "workspace-late", isDefault: false, status: "active", createdAt: new Date("2026-02-01") },
        { id: "workspace-default-z", isDefault: true, status: "active", createdAt: new Date("2026-01-02") },
        { id: "workspace-default-a", isDefault: true, status: "active", createdAt: new Date("2026-01-01") },
      ],
    },
    primaryRole: role,
    roleAssignments: [
      { tenantId: claims.tenantId, roleId: role.id, assignedAt: new Date("2026-01-01"), role },
      {
        tenantId: "tenant-b",
        roleId: "cross-role",
        assignedAt: new Date("2026-01-02"),
        role: {
          id: "cross-role",
          tenantId: "tenant-b",
          name: "越界角色",
          status: "active",
          permissions: [{ permission: { name: "cross-tenant:permission" } }],
          resources: [],
        },
      },
    ],
  };
}

describe("JwtAuthGuard tenant session validation", () => {
  let request: any;
  let configService: any;
  let jwtService: any;
  let prisma: any;
  let guard: JwtAuthGuard;

  beforeEach(() => {
    request = { headers: { authorization: "Bearer valid-token" } };
    configService = { get: vi.fn().mockReturnValue(true) };
    jwtService = { verifyAsync: vi.fn().mockResolvedValue(claims) };
    prisma = {
      session: {
        findUnique: vi.fn().mockResolvedValue({
          id: claims.sessionId,
          userId: claims.sub,
          tenantId: claims.tenantId,
          membershipId: claims.membershipId,
          expiresAt: new Date(Date.now() + 60_000),
        }),
      },
      tenantMembership: { findFirst: vi.fn().mockResolvedValue(activeMembership()) },
    };
    guard = new JwtAuthGuard(configService, jwtService, prisma);
  });

  it("allows an anonymous request only when authentication is disabled and no token is present", async () => {
    configService.get.mockReturnValue(false);
    request.headers = {};

    await expect(guard.canActivate(createExecutionContext(request))).resolves.toBe(true);
    expect(jwtService.verifyAsync).not.toHaveBeenCalled();
  });

  it.each(["sub", "tenantId", "membershipId", "sessionId"])("rejects a missing or blank %s claim", async (key) => {
    jwtService.verifyAsync.mockResolvedValue({ ...claims, [key]: " " });

    await expect(guard.canActivate(createExecutionContext(request))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.session.findUnique).not.toHaveBeenCalled();
  });

  it("rejects a non-object JWT payload", async () => {
    jwtService.verifyAsync.mockResolvedValue("validly-signed-but-invalid-payload");

    await expect(guard.canActivate(createExecutionContext(request))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("rejects an expired session", async () => {
    prisma.session.findUnique.mockResolvedValue({
      id: claims.sessionId,
      userId: claims.sub,
      tenantId: claims.tenantId,
      membershipId: claims.membershipId,
      expiresAt: new Date(Date.now() - 1),
    });

    await expect(guard.canActivate(createExecutionContext(request))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each(["userId", "tenantId", "membershipId"])("rejects a session %s mismatch", async (key) => {
    const session = await prisma.session.findUnique();
    prisma.session.findUnique.mockResolvedValue({ ...session, [key]: "mismatch" });

    await expect(guard.canActivate(createExecutionContext(request))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.tenantMembership.findFirst).not.toHaveBeenCalled();
  });

  it.each(["id", "tenantId", "userId"])("rejects a membership %s mismatch", async (key) => {
    prisma.tenantMembership.findFirst.mockResolvedValue({ ...activeMembership(), [key]: "mismatch" });

    await expect(guard.canActivate(createExecutionContext(request))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("rejects an expired membership", async () => {
    prisma.tenantMembership.findFirst.mockResolvedValue({
      ...activeMembership(),
      expiresAt: new Date(Date.now() - 1),
    });

    await expect(guard.canActivate(createExecutionContext(request))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each([
    ["tenant", { tenant: { ...activeMembership().tenant, status: "disabled" } }],
    ["user", { user: { ...activeMembership().user, status: "disabled" } }],
  ])("rejects a disabled %s", async (_label, override) => {
    prisma.tenantMembership.findFirst.mockResolvedValue({ ...activeMembership(), ...override });

    await expect(guard.canActivate(createExecutionContext(request))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("builds a tenant context with deterministic default workspace and tenant-only permissions", async () => {
    await expect(guard.canActivate(createExecutionContext(request))).resolves.toBe(true);

    expect(request.user.tenant).toEqual({
      tenantId: claims.tenantId,
      membershipId: claims.membershipId,
      userId: claims.sub,
      workspaceId: "workspace-default-a",
    });
    expect(request.user.permissions).toEqual(["tenant-a:read", "tenant-a:dashboard"]);
    expect(request.user.permissions).not.toContain("cross-tenant:permission");
    expect(request.user.permissions).not.toContain("cross-tenant:resource");
    expect(prisma.tenantMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: claims.membershipId,
          tenantId: claims.tenantId,
          userId: claims.sub,
          status: "active",
        }),
      }),
    );
  });

  it("does not authorize primaryRoleId when the membership has no role assignment", async () => {
    prisma.tenantMembership.findFirst.mockResolvedValue({
      ...activeMembership(),
      roleAssignments: [],
    });

    await expect(guard.canActivate(createExecutionContext(request))).resolves.toBe(true);

    expect(request.user.roleId).toBeUndefined();
    expect(request.user.permissions).toEqual([]);
  });
});
