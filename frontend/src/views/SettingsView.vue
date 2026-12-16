<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import { useRoute, useRouter } from "vue-router";
import { NButton } from "naive-ui";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const {
  auditEvents,
  authMessage,
  detailText,
  formatRecordDate,
  isAuthLoading,
  isSigningOut,
  listPreview,
  logoutPlatform,
  platformRoles,
  platformSession,
  platformUsers,
  refreshPlatformConsole,
  t,
} = useWorkspaceContext();
const LoginAppearanceSettings = defineAsyncComponent(() => import("../features/auth/settings/LoginAppearanceSettings.vue"));
const route = useRoute();
const router = useRouter();
const permissions = computed(() => platformSession.value?.permissions ?? []);
const canManageLoginAppearance = computed(() => permissions.value.some(p => p.code === "settings.manage"));
const settingsTab = computed({
  get() {
    const tab = route.query.tab;
    if (tab === "loginAppearance" && canManageLoginAppearance.value) return tab;
    if (tab === "audit" && permissions.value.some(p => p.code === "audit.read")) return tab;
    if (tab === "members" && permissions.value.some(p => p.code === "users.manage" || p.code === "roles.manage")) return tab;
    return "account";
  },
  set(tab: "account" | "members" | "audit" | "loginAppearance") {
    void router.replace({ query: { ...route.query, tab: tab === "account" ? undefined : tab } });
  },
});
</script>

<template>

<div class="management-view">
  <section
    class="panel management-panel"
    aria-labelledby="settings-title"
  >
    <header class="studio-page-head"><h1 id="settings-title">{{ t('studio.settings') }}</h1></header>
    <nav class="studio-type-switch" :aria-label="t('studio.settings')">
      <button :aria-pressed="settingsTab === 'account'" @click="settingsTab='account'">{{ t('studio.account') }}</button>
      <button v-if="platformSession?.permissions.some(p => p.code === 'users.manage' || p.code === 'roles.manage')" :aria-pressed="settingsTab === 'members'" @click="settingsTab='members'">{{ t('studio.members') }}</button>
      <button v-if="platformSession?.permissions.some(p => p.code === 'audit.read')" :aria-pressed="settingsTab === 'audit'" @click="settingsTab='audit'">{{ t('auditEvents') }}</button>
      <NButton v-if="canManageLoginAppearance" quaternary :aria-pressed="settingsTab === 'loginAppearance'"
        @click="settingsTab='loginAppearance'">{{ t('loginAppearance.title') }}</NButton>
    </nav>
    <KeepAlive v-if="canManageLoginAppearance" :key="platformSession?.user.id">
      <LoginAppearanceSettings v-if="settingsTab === 'loginAppearance'" />
    </KeepAlive>
    <section
      v-if="settingsTab !== 'loginAppearance'"
      class="platform-console"
      aria-labelledby="platform-access-title"
    >
      <div v-if="settingsTab === 'account'" class="panel-heading compact-heading">
        <div>
          <p class="eyebrow">{{ t("platformAccess") }}</p>
          <h3 id="platform-access-title">
            {{ t("platformIdentity") }}
          </h3>
        </div>
        <span>{{
          platformSession
            ? t("platformSignedIn")
            : t("platformSignedOut")
        }}</span>
      </div>

      <div v-if="platformSession" class="platform-stack">
        <template v-if="settingsTab === 'account'">
        <div class="template-compat">
          <span>{{ t("currentRole") }}</span>
          <strong
            >{{ platformSession.user.displayName }} ·
            {{ platformSession.role.name }}</strong
          >
          <small
            >{{ t("expiresAt") }}:
            {{ formatRecordDate(platformSession.expiresAt) }}</small
          >
        </div>

        <details class="studio-disclosure"><summary>{{ t('permissions') }}</summary>
        <div class="chip-row">
          <code
            v-for="permission in platformSession.permissions"
            :key="permission.code"
            >{{ permission.code }}</code
          >
        </div>

        </details>
        <div class="platform-actions">
          <button
            class="secondary-action"
            type="button"
            :disabled="isAuthLoading"
            @click="refreshPlatformConsole"
          >
            {{ t("refresh") }}
          </button>
          <button
            class="secondary-action"
            type="button"
            :disabled="isSigningOut"
            @click="logoutPlatform"
          >
            {{ t("logout") }}
          </button>
        </div>

        </template><template v-if="settingsTab === 'members'">
        <div
          v-if="platformUsers.length"
          class="records-table compact-records user-records"
          role="table"
          :aria-label="t('users')"
        >
          <div class="records-row records-head" role="row">
            <span role="columnheader">{{ t("users") }}</span>
            <span role="columnheader">{{ t("email") }}</span>
            <span role="columnheader">{{ t("roles") }}</span>
            <span role="columnheader">{{ t("status") }}</span>
            <span role="columnheader">{{ t("createdAt") }}</span>
          </div>
          <div
            v-for="user in platformUsers"
            :key="user.id"
            class="records-row"
            role="row"
          >
            <strong role="cell">{{ user.displayName }}</strong>
            <span role="cell">{{ user.email }}</span>
            <span role="cell">{{ user.roleId }}</span>
            <span
              role="cell"
              class="status-badge"
              :data-status="user.status"
              >{{ user.status }}</span
            >
            <span role="cell">{{
              formatRecordDate(user.createdAt)
            }}</span>
          </div>
        </div>
        <div v-else class="empty-state compact-empty">
          <p class="eyebrow">{{ t("ready") }}</p>
          <h3>{{ t("noUsers") }}</h3>
        </div>

        <div
          class="records-table compact-records role-records"
          role="table"
          :aria-label="t('roles')"
        >
          <div class="records-row records-head" role="row">
            <span role="columnheader">{{ t("roles") }}</span>
            <span role="columnheader">{{ t("permissions") }}</span>
            <span role="columnheader">{{
              t("projectDescription")
            }}</span>
          </div>
          <div
            v-for="role in platformRoles"
            :key="role.id"
            class="records-row"
            role="row"
          >
            <strong role="cell">{{ role.label }}</strong>
            <span role="cell">{{
              listPreview(role.permissionCodes, 6)
            }}</span>
            <span role="cell">{{ role.description }}</span>
          </div>
        </div>

        </template><template v-if="settingsTab === 'audit'">
        <div
          v-if="auditEvents.length"
          class="records-table compact-records audit-records"
          role="table"
          :aria-label="t('auditEvents')"
        >
          <div class="records-row records-head" role="row">
            <span role="columnheader">{{ t("actor") }}</span>
            <span role="columnheader">{{ t("action") }}</span>
            <span role="columnheader">{{ t("resource") }}</span>
            <span role="columnheader">{{ t("outcome") }}</span>
            <span role="columnheader">{{ t("createdAt") }}</span>
            <span role="columnheader">{{
              t("projectDescription")
            }}</span>
          </div>
          <div
            v-for="event in auditEvents"
            :key="event.id"
            class="records-row"
            role="row"
          >
            <strong role="cell">{{ event.actorEmail || "-" }}</strong>
            <span role="cell">{{ event.action }}</span>
            <span role="cell"
              >{{ event.resourceType }} / {{ event.resourceId }}</span
            >
            <span
              role="cell"
              class="status-badge"
              :data-status="event.outcome"
              >{{ event.outcome }}</span
            >
            <span role="cell">{{
              formatRecordDate(event.createdAt)
            }}</span>
            <span role="cell">{{ detailText(event.detail) }}</span>
          </div>
        </div>
        <div v-else class="empty-state compact-empty">
          <p class="eyebrow">{{ t("ready") }}</p>
          <h3>{{ t("noAuditEvents") }}</h3>
        </div>
        </template>
      </div>

      <p v-if="authMessage" class="status-note" role="status">
        {{ authMessage }}
      </p>
    </section>

  </section>
</div>
</template>
