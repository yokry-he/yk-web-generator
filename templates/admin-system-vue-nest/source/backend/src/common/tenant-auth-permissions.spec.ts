import { describe, expect, it } from "vitest";
import {
  resolveTenantAuthPermissions,
  resolveTenantAuthRoles,
} from "./tenant-auth-permissions";

function role(input: { id: string; tenantId?: string; status?: string }) {
  const tenantId = input.tenantId ?? "tenant-a";
  return {
    id: input.id,
    tenantId,
    name: input.id,
    status: input.status ?? "active",
    permissions: [{ permission: { name: `${input.id}:permission` } }],
    resources: [
      {
        tenantId,
        resource: { tenantId, code: `${input.id}:resource`, enabled: true },
      },
    ],
  };
}

describe("tenant auth permission policy", () => {
  it("does not turn a residual primary role pointer into an authorization fact", () => {
    const assignedRole = role({ id: "auditor" });

    const roles = resolveTenantAuthRoles({
      tenantId: "tenant-a",
      primaryRoleId: "revoked-admin",
      roleAssignments: [
        { tenantId: "tenant-a", roleId: assignedRole.id, role: assignedRole },
      ],
    });

    expect(roles.map((item) => item.id)).toEqual(["auditor"]);
    expect(resolveTenantAuthPermissions(roles, "tenant-a")).toEqual([
      "auditor:permission",
      "auditor:resource",
    ]);
  });

  it("uses primaryRoleId only to order roles that are present in MembershipRole", () => {
    const auditor = role({ id: "auditor" });
    const admin = role({ id: "admin" });

    const roles = resolveTenantAuthRoles({
      tenantId: "tenant-a",
      primaryRoleId: admin.id,
      roleAssignments: [
        { tenantId: "tenant-a", roleId: auditor.id, role: auditor },
        { tenantId: "tenant-a", roleId: admin.id, role: admin },
      ],
    });

    expect(roles.map((item) => item.id)).toEqual(["admin", "auditor"]);
  });

  it("filters disabled and cross-tenant assignments and resources with stable deduplication", () => {
    const valid = role({ id: "valid" });
    valid.permissions.push({ permission: { name: "valid:permission" } });
    valid.resources.push(
      {
        tenantId: "tenant-b",
        resource: { tenantId: "tenant-b", code: "cross:resource", enabled: true },
      },
      {
        tenantId: "tenant-a",
        resource: { tenantId: "tenant-a", code: "disabled:resource", enabled: false },
      },
    );
    const disabled = role({ id: "disabled", status: "disabled" });
    const crossTenant = role({ id: "cross", tenantId: "tenant-b" });

    const roles = resolveTenantAuthRoles({
      tenantId: "tenant-a",
      primaryRoleId: disabled.id,
      roleAssignments: [
        { tenantId: "tenant-a", roleId: valid.id, role: valid },
        { tenantId: "tenant-a", roleId: disabled.id, role: disabled },
        { tenantId: "tenant-b", roleId: crossTenant.id, role: crossTenant },
        { tenantId: "tenant-a", roleId: "mismatch", role: valid },
      ],
    });

    expect(roles.map((item) => item.id)).toEqual(["valid"]);
    expect(resolveTenantAuthPermissions(roles, "tenant-a")).toEqual([
      "valid:permission",
      "valid:resource",
    ]);
  });
});
