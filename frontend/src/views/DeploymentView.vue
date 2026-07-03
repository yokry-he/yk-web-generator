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
    aria-labelledby="deployment-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("privateDeployment") }}</p>
        <h2 id="deployment-title">{{ t("mysqlSchema") }}</h2>
      </div>
      <div class="toolbar-actions">
        <span
          >{{ assetSchema?.engine ?? "mysql" }} · v{{
            assetSchema?.version ?? "001"
          }}</span
        >
        <button
          class="secondary-action"
          type="button"
          :disabled="isMigrating"
          @click="runPrivateMigration"
        >
          {{ isMigrating ? t("generating") : t("runMigration") }}
        </button>
      </div>
    </div>

    <p v-if="migrationMessage" class="status-note" role="status">
      {{ migrationMessage }}
    </p>
    <p v-if="deploymentMessage" class="status-note" role="status">
      {{ deploymentMessage }}
    </p>

    <div class="deploy-workbench">
      <div class="deploy-controls">
        <label class="field">
          <span>{{ t("deployProject") }}</span>
          <select v-model="selectedDeployProjectId">
            <option value="">{{ t("noneSelected") }}</option>
            <option
              v-for="project in projectRecords"
              :key="project.id"
              :value="project.id"
            >
              {{ project.name }} · {{ project.templateLabel }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>{{ t("deployTarget") }}</span>
          <select v-model="selectedDeployTargetId">
            <option
              v-for="target in deployTargets"
              :key="target.id"
              :value="target.id"
            >
              {{ target.name }} · {{ statusLabel(target.status) }}
            </option>
          </select>
        </label>
        <button
          class="primary-action"
          type="button"
          :disabled="isDeploying || !projectRecords.length"
          @click="deploySelectedProject"
        >
          {{ isDeploying ? t("generating") : t("runDeployment") }}
        </button>
      </div>

      <div class="asset-grid">
        <article
          v-for="target in deployTargets"
          :key="target.id"
          class="asset-card"
        >
          <header class="asset-card-header">
            <div>
              <p class="eyebrow">
                {{
                  lc(`deployTarget.${target.type}.label`, target.type)
                }}
              </p>
              <h3>{{ target.name }}</h3>
            </div>
            <span class="status-badge" :data-status="target.status">{{
              statusLabel(target.status)
            }}</span>
          </header>
          <p>{{ target.description }}</p>
          <div class="template-compat">
            <span>{{ t("host") }}</span>
            <strong>{{ target.host }}</strong>
          </div>
          <div class="chip-row">
            <code v-for="(value, key) in target.settings" :key="key"
              >{{ key }}={{ value }}</code
            >
          </div>
        </article>
      </div>

      <section
        v-if="deploymentRun"
        class="result-section preview-session-panel"
        aria-labelledby="deployment-run-title"
      >
        <div class="section-heading compact">
          <div>
            <p class="eyebrow">{{ deploymentRun.id }}</p>
            <h3 id="deployment-run-title">
              {{ t("deploymentRun") }}
            </h3>
          </div>
          <div class="toolbar-actions">
            <span
              class="status-badge"
              :data-status="deploymentRun.status"
              >{{ statusLabel(deploymentRun.status) }}</span
            >
            <button
              v-if="deploymentRun.status === 'running'"
              class="secondary-action"
              type="button"
              @click="stopDeployment"
            >
              {{ t("stopDeployment") }}
            </button>
          </div>
        </div>
        <div class="stats-grid">
          <article>
            <span>{{ t("deploymentUrl") }}</span>
            <strong
              ><a
                :href="deploymentRun.url"
                target="_blank"
                rel="noreferrer"
                >{{ deploymentRun.url }}</a
              ></strong
            >
          </article>
          <article>
            <span>{{ t("deployTarget") }}</span>
            <strong>{{ deploymentRun.targetName }}</strong>
          </article>
          <article>
            <span>{{ t("previewRuntime") }}</span>
            <strong>{{ deploymentRun.runtime }}</strong>
          </article>
          <article>
            <span>{{ t("previewPort") }}</span>
            <strong>{{ deploymentRun.port }}</strong>
          </article>
          <article>
            <span>{{ t("previewPid") }}</span>
            <strong>{{ deploymentRun.pid }}</strong>
          </article>
          <article>
            <span>{{ t("files") }}</span>
            <strong>{{ deploymentRun.fileCount }}</strong>
          </article>
        </div>
        <div class="template-compat">
          <span>{{ t("previewCommand") }}</span>
          <strong>{{ deploymentRun.command.join(" ") }}</strong>
        </div>
        <div class="template-compat">
          <span>{{ t("artifactPath") }}</span>
          <strong>{{ deploymentRun.artifactPath }}</strong>
        </div>
        <iframe
          v-if="deploymentRun.status === 'running'"
          class="preview-frame"
          :src="deploymentRun.url"
          :title="t('deploymentRun')"
        />
        <div class="section-heading compact">
          <div>
            <p class="eyebrow">{{ t("jobLogs") }}</p>
            <h3>{{ t("deploymentLogs") }}</h3>
          </div>
          <button
            class="secondary-action"
            type="button"
            @click="refreshDeploymentLogs"
          >
            {{ t("refresh") }}
          </button>
        </div>
        <pre class="log-output">{{ deploymentLogs }}</pre>
      </section>
    </div>

    <div class="stats-grid">
      <article>
        <span>{{ t("tableCount") }}</span>
        <strong>{{ assetSchema?.tables.length ?? 0 }}</strong>
      </article>
      <article>
        <span>{{ t("migrationPath") }}</span>
        <strong>{{ assetSchema?.migrationPath ?? "-" }}</strong>
      </article>
    </div>

    <div class="asset-grid">
      <article
        v-for="table in assetSchema?.tables ?? []"
        :key="table.name"
        class="asset-card"
      >
        <header class="asset-card-header">
          <div>
            <p class="eyebrow">{{ t("mysqlSchema") }}</p>
            <h3>{{ table.name }}</h3>
          </div>
          <span class="status-badge"
            >{{ table.columns.length }} {{ t("columns") }}</span
          >
        </header>
        <p>{{ table.purpose }}</p>
        <div class="chip-row">
          <code v-for="column in table.columns" :key="column">{{
            column
          }}</code>
        </div>
        <div class="template-compat">
          <span>{{ t("indexes") }}</span>
          <strong>{{
            table.indexes.length
              ? table.indexes.join(" / ")
              : t("noneSelected")
          }}</strong>
        </div>
      </article>
    </div>
  </section>
</div>
</template>
