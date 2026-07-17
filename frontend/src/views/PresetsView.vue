<script setup lang="ts">
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { PERSONAL_PRESETS } from "../features/builder/packages/personal-site/catalog/presets";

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

function personalPresetHeadline(content: Record<string, unknown>): string {
  const profile = content.profile
  if (typeof profile !== 'object' || profile === null || Array.isArray(profile)) return ''
  const headline = (profile as Record<string, unknown>).headline
  return typeof headline === 'string' ? headline : ''
}
</script>

<template>

<div class="management-view">
  <section class="panel management-panel personal-site-preset-catalog" aria-labelledby="personal-site-presets-title">
    <div class="panel-heading">
      <div>
        <p class="eyebrow">Personal Site</p>
        <h2 id="personal-site-presets-title">个人主页身份预设</h2>
      </div>
      <span>{{ PERSONAL_PRESETS.length }} 个预设</span>
    </div>
    <div class="asset-grid" role="list">
      <article
        v-for="preset in PERSONAL_PRESETS"
        :key="preset.id"
        class="asset-card personal-site-preset-card"
        role="listitem"
        :data-personal-preset="preset.id"
      >
        <p class="eyebrow">{{ preset.id }}</p>
        <h3>{{ preset.name }}</h3>
        <p>{{ personalPresetHeadline(preset.content) }}</p>
      </article>
    </div>
  </section>

  <section
    class="panel management-panel"
    aria-labelledby="presets-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("presetGovernance") }}</p>
        <h2 id="presets-title">{{ t("presetLibrary") }}</h2>
      </div>
      <span>{{ selectedPresetText }}</span>
    </div>

    <div class="asset-grid">
      <article
        v-for="preset in catalog?.presets ?? []"
        :key="preset.id"
        class="asset-card"
        :class="{ selected: form.presets.includes(preset.id) }"
      >
        <header class="asset-card-header">
          <div>
            <p class="eyebrow">{{ preset.id }}</p>
            <h3>
              {{ lc(`preset.${preset.id}.label`, preset.label) }}
            </h3>
          </div>
          <span class="status-badge" :data-status="preset.status">{{
            statusLabel(preset.status)
          }}</span>
        </header>
        <p>{{ lc(`preset.${preset.id}.preview`, preset.preview) }}</p>
        <div class="preset-preview" :data-preset="preset.id">
          <span />
          <span />
          <span />
        </div>
        <div class="chip-row">
          <span
            v-for="tag in preset.tags"
            :key="tag"
            class="soft-chip"
            >{{ tag }}</span
          >
        </div>
        <button
          class="secondary-action"
          type="button"
          @click="toggleManagedPreset(preset.id)"
        >
          {{
            form.presets.includes(preset.id)
              ? t("disablePreset")
              : t("enablePreset")
          }}
        </button>
      </article>
    </div>
  </section>
</div>
</template>
