import type { AuthPayload } from "../types/admin";

export interface TenantSwitchResult {
  session: AuthPayload;
  error?: string;
}

export type TenantSwitchRequest = (tenantId: string) => Promise<AuthPayload>;

function resolveErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.trim()) return error.message;
  return "租户切换失败";
}

function hasCompleteSession(payload: AuthPayload) {
  return Boolean(
    payload?.accessToken &&
      payload?.refreshToken &&
      payload?.user?.id &&
      payload?.user?.activeTenant?.id
  );
}

export async function switchTenantSession(
  currentSession: AuthPayload,
  tenantId: string,
  requestSwitch: TenantSwitchRequest
): Promise<TenantSwitchResult> {
  const normalizedTenantId = tenantId.trim();
  if (!normalizedTenantId) {
    return {
      session: currentSession,
      error: "请选择要切换的租户",
    };
  }

  try {
    const nextSession = await requestSwitch(normalizedTenantId);
    if (!hasCompleteSession(nextSession)) {
      return {
        session: currentSession,
        error: "租户切换返回数据不完整",
      };
    }
    return { session: nextSession };
  } catch (error) {
    return {
      session: currentSession,
      error: resolveErrorMessage(error),
    };
  }
}
