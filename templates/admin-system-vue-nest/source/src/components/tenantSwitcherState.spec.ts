import { describe, expect, it } from "vitest";
import type { AuthPayload } from "../types/admin";
import { switchTenantSession } from "./tenantSwitcherState";

function createSession(tenantId: string): AuthPayload {
  return {
    accessToken: `access-${tenantId}`,
    refreshToken: `refresh-${tenantId}`,
    user: {
      id: "user-1",
      email: "admin@example.com",
      phone: "13800000000",
      name: "林夏",
      role: "系统所有者",
      permissions: ["设置"],
      activeTenant: {
        id: tenantId,
        code: tenantId.toUpperCase(),
        name: `租户 ${tenantId}`,
        planCode: "enterprise",
      },
      availableTenants: [
        {
          id: "tenant-a",
          code: "TENANT_A",
          name: "租户 tenant-a",
          planCode: "enterprise",
        },
        {
          id: "tenant-b",
          code: "TENANT_B",
          name: "租户 tenant-b",
          planCode: "standard",
        },
      ],
    },
  };
}

describe("switchTenantSession", () => {
  it("keeps the old session when tenant switching fails", async () => {
    const currentSession = createSession("tenant-a");

    const result = await switchTenantSession(currentSession, "tenant-b", async () => {
      throw new Error("network");
    });

    expect(result.session).toBe(currentSession);
    expect(result.error).toBe("network");
  });

  it("replaces the session only after receiving a complete AuthPayload", async () => {
    const currentSession = createSession("tenant-a");
    const nextSession = createSession("tenant-b");

    const result = await switchTenantSession(currentSession, "tenant-b", async () => nextSession);

    expect(result.session).toBe(nextSession);
    expect(result.error).toBeUndefined();
  });

  it("rejects a blank tenant id without calling the switch request", async () => {
    const currentSession = createSession("tenant-a");
    let called = false;

    const result = await switchTenantSession(currentSession, "   ", async () => {
      called = true;
      return createSession("tenant-b");
    });

    expect(called).toBe(false);
    expect(result.session).toBe(currentSession);
    expect(result.error).toBe("请选择要切换的租户");
  });
});
