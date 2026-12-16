export interface AuthorizationRoleSummary {
  id: string;
  name: string;
  scope: string;
}

interface RoleAuthorizationChangeInput {
  roles: AuthorizationRoleSummary[];
  originalRoleIds: string[];
  draftRoleIds: string[];
}

export function getRoleAuthorizationChanges(input: RoleAuthorizationChangeInput) {
  const originalRoleIds = new Set(input.originalRoleIds);
  const draftRoleIds = new Set(input.draftRoleIds);

  return {
    added: input.roles.filter((role) => draftRoleIds.has(role.id) && !originalRoleIds.has(role.id)),
    removed: input.roles.filter((role) => originalRoleIds.has(role.id) && !draftRoleIds.has(role.id)),
  };
}
