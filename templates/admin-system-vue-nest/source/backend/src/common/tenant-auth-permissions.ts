export interface TenantAuthRole {
  id: string;
  tenantId: string;
  status: string;
  permissions: ReadonlyArray<{ permission: { name: string } }>;
  resources: ReadonlyArray<{
    tenantId: string;
    resource: { tenantId: string; code: string; enabled: boolean };
  }>;
}

export interface TenantAuthRoleAssignment<Role extends TenantAuthRole> {
  tenantId: string;
  roleId: string;
  role: Role;
}

export interface TenantAuthRoleSource<Role extends TenantAuthRole> {
  tenantId: string;
  primaryRoleId?: string | null;
  roleAssignments: ReadonlyArray<TenantAuthRoleAssignment<Role>>;
}

export function resolveTenantAuthRoles<Role extends TenantAuthRole>(
  source: TenantAuthRoleSource<Role>,
): Role[] {
  const rolesById = new Map<string, Role>();

  // MembershipRole 才是授权事实；primaryRoleId 即使残留，也只能调整已授权角色的展示顺序。
  for (const assignment of source.roleAssignments) {
    const role = assignment.role;
    if (
      assignment.tenantId === source.tenantId &&
      assignment.roleId === role.id &&
      role.tenantId === source.tenantId &&
      role.status === "active"
    ) {
      rolesById.set(role.id, role);
    }
  }

  const roles = Array.from(rolesById.values());
  const primaryRole = roles.find((role) => role.id === source.primaryRoleId);
  if (!primaryRole) return roles;
  return [primaryRole, ...roles.filter((role) => role.id !== primaryRole.id)];
}

export function resolveTenantAuthPermissions<Role extends TenantAuthRole>(
  roles: ReadonlyArray<Role>,
  tenantId: string,
): string[] {
  const permissions = new Set<string>();
  for (const role of roles) {
    for (const item of role.permissions) permissions.add(item.permission.name);
    for (const item of role.resources) {
      if (
        item.tenantId === tenantId &&
        item.resource.tenantId === tenantId &&
        item.resource.enabled
      ) {
        permissions.add(item.resource.code);
      }
    }
  }
  return Array.from(permissions);
}
