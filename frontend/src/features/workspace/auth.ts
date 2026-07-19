import { computed, ref, type Ref } from "vue";
import type { useApi } from "../../composables/useApi";
import type { useAuthSession } from "../auth/session";
import type {
  AuditEvent,
  PlatformRole,
  PlatformUser,
} from "../../types";
import { createEnsureLoader } from "./ensureLoader";
import type { WorkspaceT } from "./localization";

export interface WorkspaceAuthDeps {
  api: ReturnType<typeof useApi>;
  authentication: ReturnType<typeof useAuthSession>;
  liveMessage: Ref<string>;
  t: WorkspaceT;
}

/**
 * Platform auth domain: session-derived identity, users, roles, and audit
 * events for the settings console. The console loads lazily via
 * `ensurePlatformLoaded` and is permission-gated on the active session.
 */
export function createWorkspaceAuth(deps: WorkspaceAuthDeps) {
  const { api, authentication, liveMessage, t } = deps;

  const platformSession = computed(() => authentication.state.value.session);
  const platformUsers = ref<PlatformUser[]>([]);
  const platformRoles = ref<PlatformRole[]>([]);
  const auditEvents = ref<AuditEvent[]>([]);
  const authMessage = ref("");
  const isAuthLoading = ref(false);

  const platformStats = computed(() => ({
    users: String(platformUsers.value.length),
    roles: String(platformRoles.value.length),
    permissions: String(platformSession.value?.permissions.length ?? 0),
    audits: String(auditEvents.value.length),
  }));

  async function logoutPlatform() {
    isAuthLoading.value = true;
    try {
      await authentication.logout();
      authMessage.value = t("signedOut");
      liveMessage.value = authMessage.value;
    } catch {
      // Failed confirmation still clears local identity and the route guard exposes
      // only the stable logout_unconfirmed reason on the public login route.
      authMessage.value = "";
      liveMessage.value = "";
    } finally {
      clearPlatformConsole();
      isAuthLoading.value = false;
    }
  }

  async function refreshPlatformConsole() {
    if (!platformSession.value) return;
    const permissionCodes = new Set(platformSession.value.permissions.map((permission) => permission.code));
    const canReadUsers = permissionCodes.has('users.manage');
    const canReadRoles = permissionCodes.has('roles.manage');
    const canReadAudit = permissionCodes.has('audit.read');
    if (!canReadUsers && !canReadRoles && !canReadAudit) {
      clearPlatformConsole();
      return;
    }
    isAuthLoading.value = true;
    try {
      const [users, roles, events] = await Promise.all([
        canReadUsers ? api.getUsers() : Promise.resolve([]),
        canReadRoles ? api.getRoles() : Promise.resolve([]),
        canReadAudit ? api.getAuditEvents() : Promise.resolve([]),
      ]);
      platformUsers.value = users;
      platformRoles.value = roles;
      auditEvents.value = events;
    } catch (err) {
      authMessage.value =
        err instanceof Error ? err.message : t("sessionExpired");
    } finally {
      isAuthLoading.value = false;
    }
  }

  const ensurePlatformLoaded = createEnsureLoader(refreshPlatformConsole);

  function clearPlatformConsole() {
    platformUsers.value = [];
    platformRoles.value = [];
    auditEvents.value = [];
  }

  return {
    platformSession,
    platformUsers,
    platformRoles,
    auditEvents,
    authMessage,
    isAuthLoading,
    platformStats,
    logoutPlatform,
    refreshPlatformConsole,
    ensurePlatformLoaded,
    clearPlatformConsole,
  };
}
