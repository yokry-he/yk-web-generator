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
<div class="generator-workspace">
  <section class="workflow-ribbon blueprint-workflow" aria-label="Generation workflow">
    <article>
      <span>01</span>
      <strong>{{ t("blueprintPhaseProject") }}</strong>
      <small>{{
        selectedTemplateFamily?.label ??
        activeTemplate?.category ??
        "-"
      }}</small>
    </article>
    <article>
      <span>02</span>
      <strong>{{ t("blueprintPhaseAssets") }}</strong>
      <small>{{
        selectedIndustryPack?.label ?? selectedThemeText
      }}</small>
    </article>
    <article>
      <span>03</span>
      <strong>{{ t("blueprintPhaseReview") }}</strong>
      <small>{{
        blueprint
          ? `${blueprint.quality.filter((check) => check.status === "pass").length}/${blueprint.quality.length} ${t("qualityPassed")}`
          : selectedPresetText
      }}</small>
    </article>
    <article>
      <span>04</span>
      <strong>{{ t("blueprintPhaseDelivery") }}</strong>
      <small>{{
        form.deliveryMode === "local"
          ? t("writeLocal")
          : t("downloadPackage")
      }}</small>
    </article>
  </section>

  <div class="work-grid blueprint-work-grid">
    <form
      id="generator"
      class="panel intake blueprint-intake"
      @submit.prevent="generate"
    >
      <div class="panel-heading">
        <div>
          <p class="eyebrow">{{ t("configurationInput") }}</p>
          <h2>{{ t("intake") }}</h2>
        </div>
        <span>{{ selectedFeatureText }}</span>
      </div>

      <label class="field">
        <span>{{ t("projectName") }}</span>
        <input
          v-model="form.name"
          name="name"
          autocomplete="off"
          required
        />
      </label>

      <label class="field">
        <span>{{ t("projectDescription") }}</span>
        <textarea
          v-model="form.description"
          name="description"
          rows="4"
        />
      </label>

      <fieldset class="template-grid">
        <legend>{{ t("projectType") }}</legend>
        <label
          v-for="template in catalog?.templates ?? []"
          :key="template.id"
          class="template-card"
        >
          <input
            v-model="form.template"
            type="radio"
            name="template"
            :value="template.id"
          />
          <span>
            <strong>{{
              lc(`template.${template.id}.label`, template.category)
            }}</strong>
            <small>{{
              lc(
                `template.${template.id}.description`,
                template.description
              )
            }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset class="template-grid">
        <legend>{{ t("industryPacks") }}</legend>
        <label class="template-card">
          <input
            v-model="form.industryPack"
            type="radio"
            name="industryPack"
            value=""
          />
          <span>
            <strong>{{ t("noIndustryPack") }}</strong>
            <small>{{
              selectedTemplateFamily?.label ?? t("projectType")
            }}</small>
          </span>
        </label>
        <label
          v-for="pack in industryPacks"
          :key="pack.id"
          class="template-card"
          :class="{ disabled: !isIndustryCompatible(pack.id) }"
        >
          <input
            v-model="form.industryPack"
            type="radio"
            name="industryPack"
            :value="pack.id"
            :disabled="!isIndustryCompatible(pack.id)"
          />
          <span>
            <strong>{{ pack.label }}</strong>
            <small>{{ listPreview(pack.sections, 3) }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset class="preset-grid">
        <legend>{{ t("presetFeatures") }}</legend>
        <div class="panel-heading compact-heading">
          <span>{{ selectedPresetText }}</span>
        </div>
        <label
          v-for="preset in catalog?.presets ?? []"
          :key="preset.id"
          class="preset-card"
        >
          <input
            type="checkbox"
            :checked="form.presets.includes(preset.id)"
            @change="togglePreset(preset.id)"
          />
          <span>
            <strong>{{
              lc(`preset.${preset.id}.label`, preset.label)
            }}</strong>
            <small>{{
              lc(`preset.${preset.id}.preview`, preset.preview)
            }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset class="theme-select-grid">
        <legend>{{ t("projectThemes") }}</legend>
        <label
          v-for="theme in availableThemes"
          :key="theme.id"
          class="theme-select-card"
        >
          <input
            type="checkbox"
            :checked="form.themeIds.includes(theme.id)"
            @change="toggleProjectTheme(theme.id)"
          />
          <span
            class="theme-mini-swatch"
            :style="{ backgroundColor: theme.tokens.accent }"
            aria-hidden="true"
          />
          <span>
            <strong>{{
              lc(`theme.${theme.id}.name`, theme.label)
            }}</strong>
            <small
              >{{ themeTypeLabel(theme.type) }} ·
              {{
                lc(`theme.${theme.id}.description`, theme.description)
              }}</small
            >
          </span>
        </label>
      </fieldset>

      <fieldset class="variable-grid">
        <legend>{{ t("variables") }}</legend>
        <label
          v-for="variable in catalog?.variables ?? []"
          :key="variable.key"
          class="field"
        >
          <span>{{
            lc(`variable.${variable.key}.label`, variable.label)
          }}</span>
          <input
            v-model="form.variables[variable.key]"
            :name="variable.key"
            :placeholder="variable.placeholder"
            autocomplete="off"
          />
        </label>
      </fieldset>

      <fieldset class="choice-group">
        <legend>{{ t("frontend") }}</legend>
        <label
          v-for="option in catalog?.frontends ?? []"
          :key="option.id"
          class="choice-card"
        >
          <input
            v-model="form.frontend"
            type="radio"
            name="frontend"
            :value="option.id"
          />
          <span>
            <strong>{{ option.label }}</strong>
            <small>{{
              lc(`stack.${option.id}.description`, option.description)
            }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset class="choice-group">
        <legend>{{ t("backend") }}</legend>
        <label
          v-for="option in catalog?.backends ?? []"
          :key="option.id"
          class="choice-card"
        >
          <input
            v-model="form.backend"
            type="radio"
            name="backend"
            :value="option.id"
          />
          <span>
            <strong>{{ option.label }}</strong>
            <small>{{
              lc(`stack.${option.id}.description`, option.description)
            }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset class="feature-grid">
        <legend>{{ t("featureCapabilities") }}</legend>
        <label
          v-for="feature in catalog?.features ?? []"
          :key="feature.id"
          class="feature-toggle"
        >
          <input
            type="checkbox"
            :checked="form.features.includes(feature.id)"
            @change="toggleFeature(feature.id)"
          />
          <span>{{
            lc(`feature.${feature.id}.label`, feature.label)
          }}</span>
        </label>
      </fieldset>

      <label class="field">
        <span>{{ t("designMode") }}</span>
        <select v-model="form.designMode" name="designMode">
          <option value="operational">
            {{ lc("designMode.operational", "Operational") }}
          </option>
          <option value="minimal">
            {{ lc("designMode.minimal", "Minimal") }}
          </option>
          <option value="expressive">
            {{ lc("designMode.expressive", "Expressive") }}
          </option>
        </select>
      </label>

      <fieldset class="delivery-grid">
        <legend>{{ t("delivery") }}</legend>
        <label class="feature-toggle">
          <input
            v-model="form.deliveryMode"
            type="radio"
            name="deliveryMode"
            value="download"
          />
          <span>{{ t("downloadPackage") }}</span>
        </label>
        <label class="feature-toggle">
          <input
            v-model="form.deliveryMode"
            type="radio"
            name="deliveryMode"
            value="local"
          />
          <span>{{ t("targetDirectory") }}</span>
        </label>
      </fieldset>

      <label v-if="form.deliveryMode === 'local'" class="field">
        <span>{{ t("projectDirectory") }}</span>
        <input
          v-model="form.targetDir"
          name="targetDir"
          autocomplete="off"
        />
      </label>

      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <button
        class="primary-action"
        type="submit"
        :disabled="!canGenerate"
      >
        {{ isLoading ? t("generating") : t("generateBlueprint") }}
      </button>
    </form>

    <section class="panel output blueprint-studio-output" aria-labelledby="blueprint-title">
      <div class="panel-heading blueprint-studio-topbar">
        <div>
          <p class="eyebrow">{{ t("blueprintStudio") }}</p>
          <h2 id="blueprint-title">{{ t("blueprint") }}</h2>
        </div>
        <span
          >{{ blueprint?.stack.frontend ?? form.frontend }} /
          {{ blueprint?.stack.backend ?? form.backend }}</span
        >
      </div>

      <div v-if="blueprint" class="blueprint blueprint-studio">
        <header class="blueprint-studio-hero">
          <div class="blueprint-studio-hero__copy">
            <p class="eyebrow">{{ blueprint.id }}</p>
            <h3>{{ blueprint.name }}</h3>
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
        </header>

        <section class="blueprint-metric-grid" :aria-label="t('blueprintStudio')">
          <article>
            <span>{{ t("modules") }}</span>
            <strong>{{ blueprint.modules.length }}</strong>
            <small>{{ t("moduleStructure") }}</small>
          </article>
          <article>
            <span>{{ t("files") }}</span>
            <strong>{{ blueprint.files.length }}</strong>
            <small>{{ t("filePlan") }}</small>
          </article>
          <article>
            <span>{{ t("variables") }}</span>
            <strong>{{ blueprint.variables.length }}</strong>
            <small>{{ t("variableCoverage") }}</small>
          </article>
          <article>
            <span>{{ t("qualityChecks") }}</span>
            <strong>{{
              `${blueprint.quality.filter((check) => check.status === "pass").length}/${blueprint.quality.length}`
            }}</strong>
            <small>{{ t("qualityPassed") }}</small>
          </article>
        </section>

        <div class="blueprint-inspector-grid">
          <aside class="blueprint-outline-panel" aria-labelledby="blueprint-outline-title">
            <p class="eyebrow">{{ t("blueprintOutline") }}</p>
            <h3 id="blueprint-outline-title">{{ t("validationTrack") }}</h3>
            <ol class="blueprint-outline-list">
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
                <strong>{{ t("filePlan") }}</strong>
                <small>{{ blueprint.files.length }} {{ t("files") }}</small>
              </li>
              <li>
                <span>04</span>
                <strong>{{ t("qualityChecks") }}</strong>
                <small>{{ blueprint.quality.length }} {{ t("status") }}</small>
              </li>
            </ol>
          </aside>

          <section class="blueprint-main-panel" aria-labelledby="blueprint-detail-title">
            <div class="blueprint-section-heading">
              <div>
                <p class="eyebrow">{{ t("selectedTemplate") }}</p>
                <h3 id="blueprint-detail-title">
                  {{
                    lc(
                      `template.${blueprint.template.id}.label`,
                      blueprint.template.category
                    )
                  }}
                </h3>
              </div>
              <span class="status-badge" data-status="published">
                {{ t("blueprintStatusReady") }}
              </span>
            </div>

            <section class="preview-card blueprint-preview-card" :aria-label="t('templatePreview')">
              <div class="preview-topline">
                <span>{{ t("templatePreview") }}</span>
                <small>{{
                  lc(
                    `template.${blueprint.template.id}.description`,
                    blueprint.template.label
                  )
                }}</small>
              </div>
              <h3>{{ blueprint.preview.title }}</h3>
              <p>{{ blueprint.preview.subtitle }}</p>
              <button type="button">
                {{ blueprint.preview.primaryCta }}
              </button>
              <div class="preview-sections">
                <span
                  v-for="section in blueprint.preview.sections"
                  :key="section"
                  >{{ lc(`preview.${section}`, section) }}</span
                >
              </div>
              <div class="preview-badges">
                <span
                  v-for="badge in blueprint.preview.badges"
                  :key="badge"
                  >{{ lc(`preset.${badge}.label`, badge) }}</span
                >
              </div>
            </section>

            <section class="result-section blueprint-result-section">
              <h3>{{ t("moduleStructure") }}</h3>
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
            </section>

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
          </section>

          <aside class="blueprint-delivery-panel" aria-labelledby="blueprint-side-title">
            <div class="blueprint-side-card">
              <p class="eyebrow">{{ t("designDecisionLabel") }}</p>
              <h3 id="blueprint-side-title">{{ t("design") }}</h3>
              <p>{{ localizeExact(blueprint.designDecision) }}</p>
            </div>

            <div class="blueprint-side-card">
              <p class="eyebrow">{{ t("routeAccessMap") }}</p>
              <h3>{{ t("routes") }}</h3>
              <ul class="route-list compact-route-list">
                <li v-for="route in blueprint.routes" :key="route.path">
                  <code>{{ route.path }}</code>
                  <span>{{ localizeExact(route.purpose) }}</span>
                  <small>{{
                    lc(`access.${route.accessLevel}`, route.accessLevel)
                  }}</small>
                </li>
              </ul>
            </div>

            <div class="blueprint-side-card">
              <p class="eyebrow">{{ t("qualityChecks") }}</p>
              <h3>{{ t("validationTrack") }}</h3>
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
            </div>

            <div class="blueprint-side-card">
              <p class="eyebrow">{{ t("deliveryActions") }}</p>
              <h3>{{ t("nextSteps") }}</h3>
              <ol class="check-list">
                <li v-for="step in blueprint.nextSteps" :key="step">
                  {{ localizeExact(step) }}
                </li>
              </ol>
            </div>
          </aside>
        </div>
      </div>

      <div v-else class="empty-state blueprint-empty-state">
        <p class="eyebrow">{{ t("blueprintStatusWaiting") }}</p>
        <h3>{{ t("emptyTitle") }}</h3>
        <p>{{ t("emptyDescription") }}</p>
      </div>
    </section>
  </div>
</div>
</template>
