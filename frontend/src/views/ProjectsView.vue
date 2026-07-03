<script setup lang="ts">
import { computed } from "vue";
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

const activeProjectRecord = computed(() =>
  projectRecords.value.find((project) => project.id === activeProjectId.value)
);

const activePreviewProjectId = computed(
  () => activeProjectId.value || projectRecords.value[0]?.id || ""
);
</script>

<template>
<div class="management-view project-page">
  <section
    class="panel management-panel project-workbench blueprint-project-workbench"
    aria-labelledby="projects-title"
  >
    <div class="project-command-bar">
      <div class="project-title-block">
        <p class="eyebrow">{{ t("projectLibrary") }}</p>
        <h2 id="projects-title">{{ t("navProjects") }}</h2>
        <p>{{ t("noProjectsDescription") }}</p>
      </div>

      <div class="project-command-actions">
        <button
          class="secondary-action"
          type="button"
          @click="refreshProjects"
        >
          {{ t("refresh") }}
        </button>
        <button
          class="primary-action project-primary-action"
          type="button"
          @click="router.push(routePathForView('generator'))"
        >
          {{ t("generator") }}
        </button>
      </div>
    </div>

    <div class="project-overview-strip project-blueprint-strip" :aria-label="t('projectLibrary')">
      <article class="project-kpi project-kpi--mint">
        <span>{{ t("navProjects") }}</span>
        <strong>{{ projectStats.projects }}</strong>
        <small>{{ t("projectLibrary") }}</small>
      </article>
      <article class="project-kpi project-kpi--sky">
        <span>{{ t("files") }}</span>
        <strong>{{ projectStats.files }}</strong>
        <small>{{ t("artifacts") }}</small>
      </article>
      <article class="project-kpi project-kpi--peach">
        <span>{{ t("blueprint") }}</span>
        <strong>{{ blueprint ? t("ready") : "-" }}</strong>
        <small>{{ activeProjectRecord?.name ?? t("noBlueprintSelected") }}</small>
      </article>
      <article class="project-kpi project-kpi--sun">
        <span>{{ t("theme") }}</span>
        <strong>{{ activeThemeName }}</strong>
        <small>{{ t("themePicker") }}</small>
      </article>
    </div>

    <div class="project-stage-layout">
      <section class="project-list-panel" aria-labelledby="project-records-title">
        <div class="panel-heading compact-heading">
          <div>
            <p class="eyebrow">{{ t("generatedArtifacts") }}</p>
            <h3 id="project-records-title">{{ t("projectLibrary") }}</h3>
          </div>
          <span>{{ projectRecords.length }} {{ t("navProjects") }}</span>
        </div>

        <div
          v-if="projectRecords.length"
          class="records-table compact-records project-records"
          role="table"
          :aria-label="t('navProjects')"
        >
          <div class="records-row records-head" role="row">
            <span role="columnheader">{{ t("projectName") }}</span>
            <span role="columnheader">{{ t("projectType") }}</span>
            <span role="columnheader">{{ t("stack") }}</span>
            <span role="columnheader">{{ t("files") }}</span>
            <span role="columnheader">{{ t("updatedAt") }}</span>
            <span role="columnheader">{{ t("status") }}</span>
            <span role="columnheader">{{ t("blueprint") }}</span>
            <span role="columnheader">{{ t("templatePreview") }}</span>
          </div>
          <div
            v-for="project in projectRecords"
            :key="project.id"
            class="records-row"
            :class="{ selected: activeProjectId === project.id }"
            role="row"
          >
            <strong role="cell">{{ project.name }}</strong>
            <span role="cell">{{
              project.industryPackLabel
                ? `${project.templateLabel} · ${project.industryPackLabel}`
                : project.templateLabel
            }}</span>
            <span role="cell"
              >{{ project.frontend }} / {{ project.backend }}</span
            >
            <span role="cell">{{ project.fileCount }}</span>
            <span role="cell">{{
              formatRecordDate(project.updatedAt)
            }}</span>
            <span
              role="cell"
              class="status-badge"
              :data-status="project.status"
              >{{ project.status }}</span
            >
            <button
              class="secondary-action"
              type="button"
              @click="openProject(project.id)"
            >
              {{ t("openBlueprint") }}
            </button>
            <button
              class="secondary-action"
              type="button"
              :disabled="isPreviewing"
              @click="startPreview(project.id)"
            >
              {{
                isPreviewing && activeProjectId === project.id
                  ? t("generating")
                  : t("startPreview")
              }}
            </button>
          </div>
        </div>

        <div v-else class="project-empty-state">
          <div class="project-empty-visual" aria-hidden="true">
            <span class="project-empty-visual__bar project-empty-visual__bar--mint" />
            <span class="project-empty-visual__bar project-empty-visual__bar--peach" />
            <span class="project-empty-visual__bar project-empty-visual__bar--sky" />
            <div class="project-empty-visual__window">
              <span />
              <span />
              <span />
            </div>
          </div>

          <div class="project-empty-copy">
            <p class="eyebrow">{{ t("ready") }}</p>
            <h3>{{ t("noProjects") }}</h3>
            <p>{{ t("noProjectsDescription") }}</p>
            <div class="project-empty-actions">
              <button
                class="primary-action project-primary-action"
                type="button"
                @click="router.push(routePathForView('generator'))"
              >
                {{ t("generator") }}
              </button>
              <button
                class="secondary-action"
                type="button"
                @click="refreshProjects"
              >
                {{ t("refresh") }}
              </button>
            </div>
          </div>

          <ol class="project-empty-guide" :aria-label="t('noProjects')">
            <li>
              <span>01</span>
              <strong>{{ t("navTemplates") }}</strong>
              <small>{{ t("templateLibrary") }}</small>
            </li>
            <li>
              <span>02</span>
              <strong>{{ t("blueprint") }}</strong>
              <small>{{ t("openBlueprint") }}</small>
            </li>
            <li>
              <span>03</span>
              <strong>{{ t("templatePreview") }}</strong>
              <small>{{ t("startPreview") }}</small>
            </li>
          </ol>
        </div>
      </section>

      <section
        v-if="blueprint"
        class="project-blueprint-studio"
        aria-labelledby="project-blueprint-title"
      >
        <header class="project-blueprint-hero">
          <div>
            <p class="eyebrow">{{ activeProjectRecord?.id ?? blueprint.id }}</p>
            <h3 id="project-blueprint-title">{{ activeProjectRecord?.name ?? blueprint.name }}</h3>
            <p>{{ localizedSummary(blueprint.summary) }}</p>
          </div>
          <div class="blueprint-action-row">
            <button
              class="secondary-action"
              type="button"
              @click="downloadBlueprint"
            >
              {{ t("downloadJson") }}
            </button>
            <button
              class="secondary-action"
              type="button"
              :disabled="!activePreviewProjectId || isPreviewing"
              @click="startPreview(activePreviewProjectId)"
            >
              {{ isPreviewing ? t("generating") : t("startPreview") }}
            </button>
          </div>
        </header>

        <ol class="project-blueprint-timeline" :aria-label="t('validationTrack')">
          <li>
            <span>01</span>
            <strong>{{ t("projectBrief") }}</strong>
            <small>{{ blueprint.template.label }}</small>
          </li>
          <li>
            <span>02</span>
            <strong>{{ t("moduleStructure") }}</strong>
            <small>{{ blueprint.modules.length }} {{ t("modules") }}</small>
          </li>
          <li>
            <span>03</span>
            <strong>{{ t("qualityChecks") }}</strong>
            <small>{{
              `${blueprint.quality.filter((check) => check.status === "pass").length}/${blueprint.quality.length} ${t("qualityPassed")}`
            }}</small>
          </li>
          <li>
            <span>04</span>
            <strong>{{ t("previewAndExport") }}</strong>
            <small>{{ activeProjectRecord?.status ?? t("ready") }}</small>
          </li>
        </ol>

        <div class="project-blueprint-detail-grid">
          <aside class="blueprint-outline-panel">
            <p class="eyebrow">{{ t("blueprintOutline") }}</p>
            <h3>{{ t("routeAccessMap") }}</h3>
            <ul class="route-list compact-route-list">
              <li v-for="route in blueprint.routes" :key="route.path">
                <code>{{ route.path }}</code>
                <span>{{ localizeExact(route.purpose) }}</span>
                <small>{{
                  lc(`access.${route.accessLevel}`, route.accessLevel)
                }}</small>
              </li>
            </ul>
          </aside>

          <section class="blueprint-main-panel">
            <div class="blueprint-section-heading">
              <div>
                <p class="eyebrow">{{ t("moduleStructure") }}</p>
                <h3>{{ t("implementationQueue") }}</h3>
              </div>
              <span>{{ blueprint.stack.frontend }} / {{ blueprint.stack.backend }}</span>
            </div>

            <div class="module-grid blueprint-module-grid">
              <article
                v-for="module in blueprint.modules"
                :key="module.name"
                class="module-card"
              >
                <h4>{{ localizedModuleName(module.name) }}</h4>
                <p>{{ localizeExact(module.responsibility) }}</p>
              </article>
            </div>

            <div class="blueprint-two-column">
              <section class="result-section blueprint-result-section">
                <h3>{{ t("filePlan") }}</h3>
                <ul class="file-list blueprint-file-list">
                  <li v-for="file in blueprint.files" :key="file.path">
                    <code>{{ file.path }}</code>
                    <span>{{
                      lc(`file.${file.path}`, localizeExact(file.purpose))
                    }}</span>
                  </li>
                </ul>
              </section>

              <section class="result-section blueprint-result-section">
                <h3>{{ t("qualityChecks") }}</h3>
                <div class="quality-grid compact-quality-grid">
                  <article
                    v-for="check in blueprint.quality"
                    :key="check.id"
                    class="quality-card"
                    :data-status="check.status"
                  >
                    <strong>{{
                      lc(`quality.${check.id}.label`, check.label)
                    }}</strong>
                    <span>{{
                      lc(`qualityStatus.${check.status}`, check.status)
                    }}</span>
                    <p>{{ localizeExact(check.detail) }}</p>
                  </article>
                </div>
              </section>
            </div>
          </section>

          <aside class="blueprint-delivery-panel">
            <div class="blueprint-side-card">
              <p class="eyebrow">{{ t("deliveryActions") }}</p>
              <h3>{{ t("previewAndExport") }}</h3>
              <div class="project-side-actions">
                <button
                  class="secondary-action"
                  type="button"
                  :disabled="!activePreviewProjectId || isPreviewing"
                  @click="startPreview(activePreviewProjectId)"
                >
                  {{ t("startPreview") }}
                </button>
                <button
                  class="primary-action export-action"
                  type="button"
                  :disabled="isLoading"
                  @click="exportProject"
                >
                  {{
                    form.deliveryMode === "local"
                      ? t("writeLocal")
                      : t("downloadPackage")
                  }}
                </button>
              </div>
            </div>

            <div class="blueprint-side-card">
              <p class="eyebrow">{{ t("designDecisionLabel") }}</p>
              <h3>{{ t("design") }}</h3>
              <p>{{ localizeExact(blueprint.designDecision) }}</p>
            </div>

            <div class="blueprint-side-card">
              <p class="eyebrow">{{ t("nextSteps") }}</p>
              <h3>{{ t("validationTrack") }}</h3>
              <ol class="check-list">
                <li v-for="step in blueprint.nextSteps" :key="step">
                  {{ localizeExact(step) }}
                </li>
              </ol>
            </div>
          </aside>
        </div>
      </section>

      <section v-else class="project-blueprint-empty" aria-labelledby="project-blueprint-empty-title">
        <p class="eyebrow">{{ t("noBlueprintSelected") }}</p>
        <h3 id="project-blueprint-empty-title">{{ t("blueprintStudio") }}</h3>
        <p>{{ t("projectBlueprintEmptyDescription") }}</p>
      </section>
    </div>

    <div
      v-if="projectArtifacts || previewSession"
      class="project-operations-grid"
    >
      <section
        v-if="projectArtifacts"
        class="result-section"
        aria-labelledby="project-artifacts-title"
      >
        <div class="panel-heading compact-heading">
          <div>
            <p class="eyebrow">{{ projectArtifacts.projectId }}</p>
            <h3 id="project-artifacts-title">{{ t("artifactManifest") }}</h3>
          </div>
          <span
            >{{ projectArtifacts.zipName }} ·
            {{ projectArtifacts.fileCount }} {{ t("files") }}</span
          >
        </div>
        <div class="file-manifest-list">
          <article
            v-for="file in projectArtifacts.files"
            :key="file.path"
            class="manifest-row compact-manifest"
          >
            <code>{{ file.path }}</code>
            <span>{{ localizeExact(file.purpose) }}</span>
          </article>
        </div>
      </section>

      <section
        v-if="previewSession"
        class="result-section preview-session-panel"
        aria-labelledby="preview-session-title"
      >
        <div class="panel-heading compact-heading">
          <div>
            <p class="eyebrow">{{ previewSession.id }}</p>
            <h3 id="preview-session-title">
              {{ t("previewWorkspace") }}
            </h3>
          </div>
          <div class="toolbar-actions">
            <span
              class="status-badge"
              :data-status="previewSession.status"
              >{{ previewSession.status }}</span
            >
            <button
              v-if="previewSession.status === 'running'"
              class="secondary-action"
              type="button"
              @click="stopPreview"
            >
              {{ t("stopPreview") }}
            </button>
          </div>
        </div>
        <div class="stats-grid">
          <article>
            <span>{{ t("previewUrl") }}</span>
            <strong
              ><a
                :href="previewSession.url"
                target="_blank"
                rel="noreferrer"
                >{{ previewSession.url }}</a
              ></strong
            >
          </article>
          <article>
            <span>{{ t("workspaceDir") }}</span>
            <strong>{{ previewSession.workspaceDir }}</strong>
          </article>
          <article>
            <span>{{ t("previewRuntime") }}</span>
            <strong>{{ previewSession.runtime }}</strong>
          </article>
          <article>
            <span>{{ t("previewPort") }}</span>
            <strong>{{ previewSession.port }}</strong>
          </article>
          <article>
            <span>{{ t("previewPid") }}</span>
            <strong>{{ previewSession.pid }}</strong>
          </article>
          <article>
            <span>{{ t("expiresAt") }}</span>
            <strong>{{
              formatRecordDate(previewSession.expiresAt)
            }}</strong>
          </article>
        </div>
        <div class="template-compat">
          <span>{{ t("previewCommand") }}</span>
          <strong>{{ previewSession.command.join(" ") }}</strong>
        </div>
        <iframe
          v-if="previewSession.status === 'running'"
          class="preview-frame"
          :src="previewSession.url"
          :title="t('templatePreview')"
        />
        <div class="panel-heading compact-heading">
          <div>
            <p class="eyebrow">{{ t("logPath") }}</p>
            <h3>{{ t("jobLogs") }}</h3>
          </div>
          <button
            class="secondary-action"
            type="button"
            @click="refreshPreviewLogs"
          >
            {{ t("refresh") }}
          </button>
        </div>
        <pre class="log-output">{{ previewLogs }}</pre>
      </section>
    </div>
  </section>
</div>
</template>
