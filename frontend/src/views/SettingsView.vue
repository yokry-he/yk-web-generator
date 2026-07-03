<script setup lang="ts">
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const {
  activeLanguage,
  activeLanguageOption,
  activeProjectId,
  activeRouteMeta,
  activeSectionRoute,
  activeTemplate,
  activeTheme,
  activeThemeName,
  activeView,
  api,
  applyTemplate,
  assetSchema,
  auditEvents,
  authForm,
  authMessage,
  availableThemes,
  blueprint,
  breadcrumbItems,
  canGenerate,
  catalog,
  catalogThemes,
  clearComponentThemeVariableOverrides,
  clearPlatformSession,
  closeColorThemeDialog,
  closePopover,
  closePopoverAfterFocusLeaves,
  colorComponentLibraries,
  colorComponentLibraryOptions,
  colorThemeDialogTitle,
  colorThemeDrawerMode,
  colorThemeForm,
  colorThemeStackOptions,
  colorThemeStackSelectOptions,
  colorThemeTableColumns,
  componentLibraryDescription,
  componentThemeColorSwatch,
  componentThemeExampleColors,
  componentThemeVariableOverrideKey,
  componentThemeVariableOverrides,
  componentThemeVariableValue,
  customThemes,
  deploySelectedProject,
  deployTargets,
  deploymentLogs,
  deploymentMessage,
  deploymentRun,
  deploymentRuns,
  detailText,
  downloadBlueprint,
  editingColorThemeId,
  error,
  exportProject,
  fallbackColorThemeStacks,
  familyLabel,
  fillColorThemeForm,
  form,
  formatRecordDate,
  generate,
  generatedColorTheme,
  generatedColorTokens,
  generatedComponentFiles,
  generatedComponentThemeBaseVariables,
  generatedComponentThemeCode,
  generatedComponentThemeCodeLines,
  generatedComponentThemeVariableOverrides,
  generatedComponentThemeVariables,
  generatedContrastChecks,
  generatedJson,
  generationRecords,
  generationStats,
  handleComponentThemeColorInput,
  handleGlobalKeydown,
  handleThemeTableAction,
  industryPacks,
  isAuthLoading,
  isColorThemeDialogOpen,
  isDeploying,
  isEditingColorTheme,
  isIndustryCompatible,
  isLoading,
  isMigrating,
  isPreviewing,
  isViewingColorTheme,
  labelStack,
  languages,
  lc,
  listPreview,
  liveMessage,
  localizeExact,
  localizedModuleName,
  localizedSummary,
  loginPlatform,
  logoutPlatform,
  macroLabel,
  migrationMessage,
  modeLabel,
  navigationSections,
  normalizeComponentThemeVariable,
  normalizeHexColor,
  normalizeSeedColorInput,
  openCreateColorThemeDialog,
  openEditColorThemeDialog,
  openPopover,
  openProject,
  openViewColorThemeDialog,
  platformRoles,
  platformSession,
  platformStats,
  platformToken,
  platformUsers,
  previewLogs,
  previewSession,
  projectArtifacts,
  projectRecords,
  projectStats,
  refreshDeploymentConsole,
  refreshDeploymentLogs,
  refreshGenerationRecords,
  refreshPlatformConsole,
  refreshPreviewLogs,
  refreshProjects,
  removeCustomTheme,
  removeEditingColorTheme,
  resetColorThemeForm,
  restorePlatformSession,
  riskLabel,
  route,
  routePathForView,
  router,
  runPrivateMigration,
  saveColorTheme,
  savedRequests,
  scanResult,
  scanSample,
  scanTemplateContent,
  selectLanguage,
  selectTheme,
  selectedColorThemeStackOption,
  selectedComponentLibrary,
  selectedDeployProjectId,
  selectedDeployTargetId,
  selectedFeatureText,
  selectedIndustryPack,
  selectedPresetText,
  selectedTemplateFamily,
  selectedTemplateVariableText,
  selectedThemeText,
  showPopover,
  sourceLabel,
  startPreview,
  statusLabel,
  stopDeployment,
  stopPreview,
  t,
  templateFamilies,
  templateFamilyById,
  templateGovernanceStats,
  themeAssetTab,
  themeAssetTabOptions,
  themeGenerationModeFromTheme,
  themeGenerationModeOptions,
  themeGenerationSelectOptions,
  themeStackFromTheme,
  themeTypeLabel,
  toggleFeature,
  toggleManagedPreset,
  toggleManagedTheme,
  togglePopover,
  togglePreset,
  toggleProjectTheme,
  updateColorThemeDialogOpen,
  updateComponentThemeVariable,
} = useWorkspaceContext();
</script>

<template>

<div class="management-view">
  <section
    class="panel management-panel"
    aria-labelledby="settings-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("commercialEdition") }}</p>
        <h2 id="settings-title">{{ t("commercialArchitecture") }}</h2>
      </div>
      <span>{{ t("qualityFirst") }}</span>
    </div>

    <section
      class="platform-console"
      aria-labelledby="platform-access-title"
    >
      <div class="panel-heading compact-heading">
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

      <form
        v-if="!platformSession"
        class="platform-login"
        @submit.prevent="loginPlatform"
      >
        <label class="field">
          <span>{{ t("email") }}</span>
          <input
            v-model="authForm.email"
            type="email"
            name="email"
            autocomplete="username"
            required
          />
        </label>
        <label class="field">
          <span>{{ t("password") }}</span>
          <input
            v-model="authForm.password"
            type="password"
            name="password"
            autocomplete="current-password"
            required
          />
        </label>
        <button
          class="primary-action"
          type="submit"
          :disabled="isAuthLoading"
        >
          {{ isAuthLoading ? t("generating") : t("login") }}
        </button>
      </form>

      <div v-else class="platform-stack">
        <div class="stats-grid">
          <article>
            <span>{{ t("users") }}</span>
            <strong>{{ platformStats.users }}</strong>
          </article>
          <article>
            <span>{{ t("roles") }}</span>
            <strong>{{ platformStats.roles }}</strong>
          </article>
          <article>
            <span>{{ t("permissions") }}</span>
            <strong>{{ platformStats.permissions }}</strong>
          </article>
          <article>
            <span>{{ t("auditEvents") }}</span>
            <strong>{{ platformStats.audits }}</strong>
          </article>
        </div>

        <div class="template-compat">
          <span>{{ t("currentRole") }}</span>
          <strong
            >{{ platformSession.user.displayName }} ·
            {{ platformSession.role.label }}</strong
          >
          <small
            >{{ t("expiresAt") }}:
            {{ formatRecordDate(platformSession.expiresAt) }}</small
          >
        </div>

        <div class="chip-row">
          <code
            v-for="permission in platformSession.permissions"
            :key="permission.code"
            >{{ permission.code }}</code
          >
        </div>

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
            :disabled="isAuthLoading"
            @click="logoutPlatform"
          >
            {{ t("logout") }}
          </button>
        </div>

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
      </div>

      <p v-if="authMessage" class="status-note" role="status">
        {{ authMessage }}
      </p>
    </section>

    <div class="architecture-grid">
      <article class="architecture-card">
        <strong>{{ t("assetModel") }}</strong>
        <p>{{ t("assetModelDescription") }}</p>
      </article>
      <article class="architecture-card">
        <strong>{{ t("macroPolicy") }}</strong>
        <p>{{ t("macroPolicyDescription") }}</p>
        <code>$M{brand.name}</code>
      </article>
      <article class="architecture-card">
        <strong>{{ t("qualityGate") }}</strong>
        <p>{{ t("qualityGateDescription") }}</p>
      </article>
      <article class="architecture-card">
        <strong>{{ t("deliveryPolicy") }}</strong>
        <p>{{ t("deliveryPolicyDescription") }}</p>
      </article>
    </div>
  </section>
</div>
</template>
