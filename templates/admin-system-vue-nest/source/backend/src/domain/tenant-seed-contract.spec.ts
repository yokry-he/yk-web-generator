import { describe, expect, it } from "vitest";
import {
  assertTenantSeedRelationships,
  tenantSeedContracts,
  type TenantSeedRelationshipSnapshot,
} from "../../../scripts/tenant-seed-contract";

const roleSuffixes = [
  "system-admin",
  "owner",
  "operator",
  "auditor",
  "finance",
  "support",
  "risk",
  "channel",
  "content",
  "integration",
  "readonly",
] as const;

function buildValidSnapshot(): TenantSeedRelationshipSnapshot {
  const snapshot: TenantSeedRelationshipSnapshot = {
    memberships: [],
    membershipRoles: [],
    employees: [],
    roles: [],
    organizations: [],
    departments: [],
    resources: [],
  };

  for (const contract of tenantSeedContracts) {
    snapshot.roles.push(
      ...roleSuffixes.map((suffix) => ({
        id: `${contract.idPrefix}-role-${suffix}`,
        tenantId: contract.tenantId,
      })),
    );
    snapshot.memberships.push(
      ...contract.memberships.map(({ roleIds: _roleIds, employeeId: _employeeId, ...membership }) => ({
        ...membership,
        tenantId: contract.tenantId,
      })),
    );
    snapshot.membershipRoles.push(
      ...contract.memberships.flatMap((membership) =>
        membership.roleIds.map((roleId) => ({
          tenantId: contract.tenantId,
          membershipId: membership.id,
          roleId,
        })),
      ),
    );
    snapshot.employees.push(
      ...contract.employees.map((employee) => ({
        ...employee,
        tenantId: contract.tenantId,
      })),
    );

    const organizationRootId = `${contract.idPrefix}-org-root`;
    const organizationBranchId = `${contract.idPrefix}-org-branch`;
    const departmentRootId = `${contract.idPrefix}-dept-root`;
    snapshot.organizations.push(
      { id: organizationRootId, tenantId: contract.tenantId, parentId: null },
      { id: organizationBranchId, tenantId: contract.tenantId, parentId: organizationRootId },
    );
    snapshot.departments.push(
      {
        id: departmentRootId,
        tenantId: contract.tenantId,
        organizationId: organizationRootId,
        parentId: null,
      },
      {
        id: `${contract.idPrefix}-dept-child`,
        tenantId: contract.tenantId,
        organizationId: organizationRootId,
        parentId: departmentRootId,
      },
      {
        id: `${contract.idPrefix}-dept-other-organization`,
        tenantId: contract.tenantId,
        organizationId: organizationBranchId,
        parentId: null,
      },
    );
    snapshot.resources.push(
      { id: `${contract.idPrefix}-res-root`, tenantId: contract.tenantId, parentId: null },
      {
        id: `${contract.idPrefix}-res-child`,
        tenantId: contract.tenantId,
        parentId: `${contract.idPrefix}-res-root`,
      },
    );
  }

  return snapshot;
}

describe("tenant seed relationship contract", () => {
  it("accepts the complete expected two-tenant relationship fixture", () => {
    expect(() => assertTenantSeedRelationships(buildValidSnapshot())).not.toThrow();
  });

  it("rejects a missing Northwind auditor membership", () => {
    const snapshot = buildValidSnapshot();
    snapshot.memberships = snapshot.memberships.filter(
      ({ tenantId, userId }) => tenantId !== "tenant-northwind" || userId !== "user-nw-auditor",
    );

    expect(() => assertTenantSeedRelationships(snapshot)).toThrow(/user-nw-auditor/);
  });

  it("rejects a primary role that is absent from the membership role set", () => {
    const snapshot = buildValidSnapshot();
    const operator = snapshot.memberships.find(
      ({ tenantId, userId }) => tenantId === "tenant-northwind" && userId === "user-nw-operator",
    );
    if (!operator) throw new Error("Northwind operator fixture is missing");
    operator.primaryRoleId = "nw-role-readonly";

    expect(() => assertTenantSeedRelationships(snapshot)).toThrow(/primaryRoleId|nw-role-operator/);
  });

  it("rejects a department parent from another organization in the same tenant", () => {
    const snapshot = buildValidSnapshot();
    const child = snapshot.departments.find(({ id }) => id === "nw-dept-child");
    if (!child) throw new Error("Northwind child department fixture is missing");
    child.parentId = "nw-dept-other-organization";

    expect(() => assertTenantSeedRelationships(snapshot)).toThrow(/organization/);
  });

  it("rejects an expected null employee binding that is populated", () => {
    const snapshot = buildValidSnapshot();
    const employee = snapshot.employees.find(({ id }) => id === "nw-emp-readonly");
    if (!employee) throw new Error("Northwind readonly employee fixture is missing");
    employee.membershipId = "membership-admin-nw";

    expect(() => assertTenantSeedRelationships(snapshot)).toThrow(/nw-emp-readonly membershipId/);
  });

  it("rejects a membership role that belongs to another tenant", () => {
    const snapshot = buildValidSnapshot();
    const role = snapshot.roles.find(({ id }) => id === "nw-role-operator");
    if (!role) throw new Error("Northwind operator role fixture is missing");
    role.tenantId = "tenant-admin-bloom";

    expect(() => assertTenantSeedRelationships(snapshot)).toThrow(/belongs to another tenant/);
  });

  it("rejects an organization parent from another tenant", () => {
    const snapshot = buildValidSnapshot();
    const organization = snapshot.organizations.find(({ id }) => id === "nw-org-branch");
    if (!organization) throw new Error("Northwind branch organization fixture is missing");
    organization.parentId = "ab-org-root";

    expect(() => assertTenantSeedRelationships(snapshot)).toThrow(/organization parent belongs/);
  });

  it("rejects a resource parent from another tenant", () => {
    const snapshot = buildValidSnapshot();
    const resource = snapshot.resources.find(({ id }) => id === "nw-res-child");
    if (!resource) throw new Error("Northwind child resource fixture is missing");
    resource.parentId = "ab-res-root";

    expect(() => assertTenantSeedRelationships(snapshot)).toThrow(/resource parent belongs/);
  });
});
