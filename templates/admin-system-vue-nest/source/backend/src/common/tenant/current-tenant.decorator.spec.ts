import { UnauthorizedException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import type { RequestWithUser } from "../auth.guard";
import { readTenantContext } from "./current-tenant.decorator";
import type { TenantContext } from "./tenant-context";

describe("readTenantContext", () => {
  it("returns the authenticated tenant context", () => {
    const context: TenantContext = {
      tenantId: "tenant-1",
      membershipId: "membership-1",
      userId: "user-1",
      workspaceId: "workspace-1",
    };

    expect(readTenantContext({ user: { tenant: context } } as RequestWithUser)).toBe(context);
  });

  it("rejects a request without a tenant context", () => {
    let thrown: unknown;

    try {
      readTenantContext({} as RequestWithUser);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(UnauthorizedException);
    expect(thrown).toHaveProperty("message", "缺少租户上下文");
    expect((thrown as UnauthorizedException).getStatus()).toBe(401);
  });
});
