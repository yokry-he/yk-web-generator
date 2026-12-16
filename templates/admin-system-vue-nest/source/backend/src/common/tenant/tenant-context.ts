export interface TenantContext {
  readonly tenantId: string;
  readonly membershipId: string;
  readonly userId: string;
  readonly workspaceId?: string;
}

export interface TenantJwtClaims {
  readonly sub: string;
  readonly tenantId: string;
  readonly membershipId: string;
  readonly sessionId: string;
}

interface TenantContextInput {
  tenantId?: string | null;
  membershipId?: string | null;
  userId?: string | null;
  workspaceId?: string | null;
}

function requireTenantIdentifier(value: string | null | undefined) {
  const normalizedValue = value?.trim();

  // A request must never continue with a partially resolved tenant boundary.
  if (!normalizedValue) {
    throw new Error("租户上下文不完整");
  }

  return normalizedValue;
}

export function buildTenantContext(input: TenantContextInput): TenantContext {
  const workspaceId = input.workspaceId?.trim() || undefined;

  return Object.freeze({
    tenantId: requireTenantIdentifier(input.tenantId),
    membershipId: requireTenantIdentifier(input.membershipId),
    userId: requireTenantIdentifier(input.userId),
    workspaceId,
  });
}
