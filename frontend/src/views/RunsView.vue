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
    aria-labelledby="runs-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("auditTrail") }}</p>
        <h2 id="runs-title">{{ t("generationRecords") }}</h2>
      </div>
      <button
        class="secondary-action"
        type="button"
        @click="refreshGenerationRecords"
      >
        {{ t("refresh") }}
      </button>
    </div>

    <div class="stats-grid">
      <article>
        <span>{{ t("generationRecords") }}</span>
        <strong>{{ generationStats.runs }}</strong>
      </article>
      <article>
        <span>{{ t("files") }}</span>
        <strong>{{ generationStats.files }}</strong>
      </article>
    </div>

    <div
      v-if="generationRecords.length"
      class="records-table"
      role="table"
      :aria-label="t('generationRecords')"
    >
      <div class="records-row records-head" role="row">
        <span role="columnheader">{{ t("projectName") }}</span>
        <span role="columnheader">{{ t("projectType") }}</span>
        <span role="columnheader">{{ t("delivery") }}</span>
        <span role="columnheader">{{ t("files") }}</span>
        <span role="columnheader">{{ t("createdAt") }}</span>
        <span role="columnheader">{{ t("status") }}</span>
      </div>
      <div
        v-for="record in generationRecords"
        :key="record.id"
        class="records-row"
        role="row"
      >
        <strong role="cell">{{ record.name }}</strong>
        <span role="cell">{{ record.template }}</span>
        <span role="cell">{{ modeLabel(record.mode) }}</span>
        <span role="cell">{{ record.fileCount }}</span>
        <span role="cell">{{
          formatRecordDate(record.createdAt)
        }}</span>
        <span
          role="cell"
          class="status-badge"
          :data-status="record.status"
          >{{ statusLabel(record.status) }}</span
        >
      </div>
    </div>
    <div v-else class="empty-state compact-empty">
      <p class="eyebrow">{{ t("ready") }}</p>
      <h3>{{ t("noGenerationRecords") }}</h3>
      <p>{{ t("noGenerationRecordsDescription") }}</p>
    </div>
  </section>
</div>
</template>
