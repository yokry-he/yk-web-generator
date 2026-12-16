import { describe, expect, it } from "vitest";
import { buildTenantContext } from "./tenant-context";

describe("buildTenantContext", () => {
  it("normalizes, builds, and freezes the tenant context", () => {
    const context = buildTenantContext({
      tenantId: " tenant-1 ",
      membershipId: " membership-1 ",
      userId: " user-1 ",
      workspaceId: " workspace-1 ",
    });

    expect(context).toEqual({
      tenantId: "tenant-1",
      membershipId: "membership-1",
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    expect(Object.isFrozen(context)).toBe(true);
  });

  it("normalizes a blank workspaceId to undefined", () => {
    expect(
      buildTenantContext({
        tenantId: "tenant-1",
        membershipId: "membership-1",
        userId: "user-1",
        workspaceId: "   ",
      })
    ).toEqual({
      tenantId: "tenant-1",
      membershipId: "membership-1",
      userId: "user-1",
      workspaceId: undefined,
    });
  });

  it.each([
    ["tenantId", undefined],
    ["tenantId", "   "],
    ["membershipId", undefined],
    ["membershipId", "   "],
    ["userId", undefined],
    ["userId", "   "],
  ] as const)("rejects an incomplete tenant context when %s is %j", (field, value) => {
    expect(() =>
      buildTenantContext({
        tenantId: "tenant-1",
        membershipId: "membership-1",
        userId: "user-1",
        [field]: value,
      })
    ).toThrow("租户上下文不完整");
  });
});
