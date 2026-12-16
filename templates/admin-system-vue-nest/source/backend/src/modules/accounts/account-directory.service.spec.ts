import { NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { tsImport } from "tsx/esm/api";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "../../common/tenant/tenant-context";
import type { PrismaService } from "../../database/prisma.service";
import type { AccountDirectoryService as AccountDirectoryServiceInstance } from "./account-directory.service";

let AccountDirectoryService: new (prisma: PrismaService) => AccountDirectoryServiceInstance;

const tenant: TenantContext = {
  tenantId: "tenant-a",
  membershipId: "membership-admin",
  userId: "user-admin",
};

function membership(userId = "user-target") {
  return {
    id: "membership-target",
    tenantId: tenant.tenantId,
    userId,
    primaryRoleId: "role-a-admin",
    status: "active",
    isDefault: false,
    defaultUserSlot: null,
    expiresAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    user: {
      id: userId,
      email: "target@example.com",
      phone: "13800000001",
      name: "目标用户",
      passwordHash: "hash",
      status: "active",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  };
}

describe("AccountDirectoryService", () => {
  let calls: string[];
  let prisma: PrismaService;
  let service: AccountDirectoryServiceInstance;

  beforeAll(async () => {
    ({ AccountDirectoryService } = await tsImport("./account-directory.service.ts", {
      parentURL: import.meta.url,
      tsconfig: "./tsconfig.backend.json",
    }));
  });

  beforeEach(() => {
    calls = [];
    prisma = {
      tenantMembership: {
        findFirst: vi.fn(async () => {
          calls.push("membership.findFirst");
          return membership();
        }),
      },
      user: {
        findFirst: vi.fn(async () => {
          calls.push("user.findFirst");
          return null;
        }),
        update: vi.fn(async () => {
          calls.push("user.update");
          return membership().user;
        }),
      },
    } as unknown as PrismaService;
    service = new AccountDirectoryService(prisma);
  });

  it("returns 404 when the account has no membership in the current tenant", async () => {
    vi.mocked(prisma.tenantMembership.findFirst).mockResolvedValueOnce(null);

    await expect(service.getAccountForMembership(tenant, "user-b")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.tenantMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenantId: tenant.tenantId, userId: "user-b" }),
      }),
    );
  });

  it("verifies current-tenant membership before updating global account fields", async () => {
    await service.updateAccountForMembership(tenant, "user-target", {
      email: "next@example.com",
      phone: "13800000002",
      name: "新名称",
    });

    expect(calls.indexOf("membership.findFirst")).toBeLessThan(calls.indexOf("user.update"));
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: "user-target" },
      data: {
        email: "next@example.com",
        phone: "13800000002",
        name: "新名称",
      },
    });
  });

  it("verifies current-tenant membership before resetting a global password", async () => {
    vi.mocked(prisma.tenantMembership.findFirst).mockResolvedValueOnce(null);

    await expect(
      service.resetPasswordForMembership(tenant, "user-b", "next-hash"),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("keeps a global email uniqueness conflict as a business validation error", async () => {
    vi.mocked(prisma.user.findFirst).mockResolvedValueOnce({
      ...membership("existing-user").user,
      email: "duplicate@example.com",
    });

    const error = await service
      .ensureAccountIdentifiersAvailable({ email: "duplicate@example.com", phone: "13800000009" })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toEqual(
      expect.objectContaining({ message: "邮箱已被其他用户使用" }),
    );
  });
});
