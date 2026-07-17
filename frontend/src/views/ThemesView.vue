<script setup lang="ts">
import PaginatedDataTable from "../components/PaginatedDataTable.vue";
import ColorThemeSwitcherBuilder from "../theme/ColorThemeSwitcherBuilder.vue";
import { NButton, NDrawer, NDrawerContent, NSpace } from "naive-ui";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { PERSONAL_THEMES } from "../features/builder/packages/personal-site/catalog/themes";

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
  generatedColorThemes,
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
  openThemePreviewPage,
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
  selectedComponentLibraries,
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
  <section class="panel management-panel personal-site-theme-catalog" aria-labelledby="personal-site-themes-title">
    <div class="panel-heading">
      <div>
        <p class="eyebrow">Personal Site</p>
        <h2 id="personal-site-themes-title">个人主页内置主题</h2>
      </div>
      <span>{{ PERSONAL_THEMES.length }} 个主题，可在个人主页内随时切换</span>
    </div>
    <div class="asset-grid" role="list">
      <article
        v-for="theme in PERSONAL_THEMES"
        :key="theme.id"
        class="asset-card personal-site-theme-card"
        role="listitem"
        :data-personal-theme="theme.id"
      >
        <div class="personal-site-theme-card__swatch" :style="{ background: theme.tokens.colorCanvas, color: theme.tokens.colorText, borderColor: theme.tokens.colorBorder }">
          <span class="personal-site-theme-card__accent" :style="{ background: theme.tokens.colorAccent }" aria-hidden="true" />
          <strong>{{ theme.name }}</strong>
        </div>
        <p class="personal-site-theme-card__meta">{{ theme.mode === 'light' ? '浅色' : '深色' }} · {{ theme.id }}</p>
      </article>
    </div>
  </section>

  <section class="theme-tabs" :aria-label="t('themeTabs')">
    <button
      v-for="tab in themeAssetTabOptions"
      :key="tab.id"
      class="theme-tab"
      type="button"
      :class="{ active: themeAssetTab === tab.id }"
      @click="themeAssetTab = tab.id"
    >
      {{ tab.label }}
    </button>
  </section>

  <template v-if="themeAssetTab === 'color'">
    <section
      class="panel management-panel"
      aria-labelledby="themes-title"
    >
      <div class="panel-heading">
        <div>
          <p class="eyebrow">{{ t("designTokens") }}</p>
          <h2 id="themes-title">{{ t("colorThemeLibrary") }}</h2>
        </div>
        <div class="panel-actions">
          <span>{{ selectedThemeText }}</span>
          <button
            class="primary-action"
            type="button"
            @click="openCreateColorThemeDialog"
          >
            {{ t("createColorTheme") }}
          </button>
        </div>
      </div>

      <div class="theme-list-table">
        <PaginatedDataTable
          :columns="colorThemeTableColumns"
          :data="availableThemes"
          :scroll-x="1220"
          :row-key="(theme) => theme.id"
          :item-label="t('items')"
        />
      </div>
    </section>

    <NDrawer
      :show="isColorThemeDialogOpen"
      class="theme-editor-dialog"
      placement="right"
      :width="'min(1180px, calc(100vw - 72px))'"
      :mask-closable="true"
      @update:show="updateColorThemeDialogOpen"
    >
      <NDrawerContent
        class="theme-editor-drawer"
        :title="colorThemeDialogTitle"
        :native-scrollbar="false"
        closable
      >
        <ColorThemeSwitcherBuilder
          :color-theme-form="colorThemeForm"
          :disabled="isViewingColorTheme"
          :t="t"
          :selected-color-theme-stack-option="selectedColorThemeStackOption"
          :color-theme-stack-select-options="colorThemeStackSelectOptions"
          :theme-generation-select-options="themeGenerationSelectOptions"
          :color-component-library-options="colorComponentLibraryOptions"
          :selected-component-library="selectedComponentLibrary"
          :selected-component-libraries="selectedComponentLibraries"
          :component-library-description="componentLibraryDescription"
          :generated-color-theme="generatedColorTheme"
          :generated-color-themes="generatedColorThemes"
          :generated-color-tokens="generatedColorTokens"
          :component-theme-example-colors="componentThemeExampleColors"
          :generated-component-files="generatedComponentFiles"
          :generated-component-theme-variables="generatedComponentThemeVariables"
          :generated-component-theme-code-lines="generatedComponentThemeCodeLines"
          :generated-contrast-checks="generatedContrastChecks"
          :component-theme-color-swatch="componentThemeColorSwatch"
          :normalize-seed-color-input="normalizeSeedColorInput"
          :handle-component-theme-color-input="handleComponentThemeColorInput"
          :update-component-theme-variable="updateComponentThemeVariable"
          :normalize-component-theme-variable="normalizeComponentThemeVariable"
          :open-theme-preview-page="openThemePreviewPage"
        />
        <template #footer>
          <NSpace class="modal-actions">
            <NButton secondary @click="closeColorThemeDialog">{{
              isViewingColorTheme ? t("close") : t("cancel")
            }}</NButton>
            <NButton
              v-if="isEditingColorTheme"
              secondary
              type="error"
              @click="removeEditingColorTheme"
            >
              {{ t("removeTheme") }}
            </NButton>
            <NButton
              v-if="!isViewingColorTheme"
              type="primary"
              @click="saveColorTheme"
            >
              {{
                isEditingColorTheme
                  ? t("saveTheme")
                  : t("createColorTheme")
              }}
            </NButton>
          </NSpace>
        </template>
      </NDrawerContent>
    </NDrawer>
  </template>

  <section
    v-else-if="themeAssetTab === 'layout'"
    class="panel management-panel"
    aria-labelledby="layout-theme-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("layoutThemeTab") }}</p>
        <h2 id="layout-theme-title">{{ t("layoutThemeLibrary") }}</h2>
      </div>
      <span>{{ t("planned") }}</span>
    </div>
    <div class="asset-grid">
      <article class="asset-card">
        <h3>{{ t("layoutNavigation") }}</h3>
        <p>{{ t("layoutNavigationSummary") }}</p>
      </article>
      <article class="asset-card">
        <h3>{{ t("layoutDensity") }}</h3>
        <p>{{ t("layoutDensitySummary") }}</p>
      </article>
      <article class="asset-card">
        <h3>{{ t("layoutWidth") }}</h3>
        <p>{{ t("layoutWidthSummary") }}</p>
      </article>
    </div>
  </section>

  <section
    v-else
    class="panel management-panel"
    aria-labelledby="style-theme-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("styleThemeTab") }}</p>
        <h2 id="style-theme-title">{{ t("styleThemeLibrary") }}</h2>
      </div>
      <span>{{ t("planned") }}</span>
    </div>
    <div class="asset-grid">
      <article class="asset-card">
        <h3>{{ t("styleRadius") }}</h3>
        <p>{{ t("styleRadiusSummary") }}</p>
      </article>
      <article class="asset-card">
        <h3>{{ t("styleTypography") }}</h3>
        <p>{{ t("styleTypographySummary") }}</p>
      </article>
      <article class="asset-card">
        <h3>{{ t("styleSurface") }}</h3>
        <p>{{ t("styleSurfaceSummary") }}</p>
      </article>
    </div>
  </section>
</div>
</template>

<style scoped>
.personal-site-theme-card__swatch {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 4.5rem;
  padding: 1rem;
  border: 1px solid;
  border-radius: 0.75rem;
}

.personal-site-theme-card__accent {
  flex: 0 0 auto;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 999px;
}

.personal-site-theme-card__meta {
  overflow-wrap: anywhere;
}
</style>
