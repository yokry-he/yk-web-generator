import { onMounted, reactive, ref, watch, watchEffect } from "vue";
import { useLocalStorage } from "@vueuse/core";
import { useRoute, useRouter } from "vue-router";
import { useApi } from "../../composables/useApi";
import { useAuthSession } from "../auth/session";
import {
  isLanguageId,
  readLanguagePreference,
  setI18nLanguage,
} from "../../i18n";
import { routePathForView, type ViewId } from "../../router/routes";
import type { Blueprint, ProjectRequest } from "../../types";
import type { LanguageId } from "../../i18n";
import { createWorkspaceLocalization } from "./localization";
import { createWorkspaceCatalog } from "./catalog";
import { createWorkspaceThemes } from "./themes";
import { createWorkspaceOperations } from "./operations";
import { createWorkspaceGeneration } from "./generation";
import { createWorkspaceAuth } from "./auth";
import { createWorkspaceShell } from "./shell";
import { useThemeLibrary } from "../themes/library";

/**
 * Workspace composition root. Domain state and behavior live in dedicated
 * modules (localization, catalog, themes, operations, generation, auth,
 * shell); this composable wires their shared refs together and preserves the
 * historical flat return surface consumed by the workspace views.
 *
 * Data loading is lazy per view: each domain exposes an idempotent
 * `ensure*Loaded` method that runs on first activation of a view needing it.
 */
export function useWorkspace() {
  const api = useApi();
  const authentication = useAuthSession();
  const route = useRoute();
  const router = useRouter();

  const blueprint = ref<Blueprint | null>(null);
  const error = ref("");
  const liveMessage = ref("");
  const activeLanguage = useLocalStorage<LanguageId>(
    "yk-generator-language",
    readLanguagePreference(typeof window === "undefined" ? undefined : window.localStorage)
  );

  const form = reactive<ProjectRequest>({
    name: "ops-portal",
    description: "面向内部运营团队的客户项目管理系统",
    frontend: "vue",
    backend: "go",
    features: ["dashboard", "api-client"],
    designMode: "operational",
    template: "official-site",
    industryPack: "",
    presets: ["theme-switch", "i18n", "responsive-nav"],
    themeIds: ["sky"],
    customThemes: [],
    variables: {
      "brand.name": "有空工作室",
      "brand.headline": "更快生成可落地的网页项目",
      "brand.tagline": "带有合理默认值的模板化项目生成器。",
      "brand.primaryCta": "开始使用",
      "brand.contactEmail": "hello@example.com",
    },
    deliveryMode: "download",
    targetDir: "generated/ops-portal",
  });

  const localization = createWorkspaceLocalization({
    activeLanguage,
    blueprint,
    form,
  });
  const { t, lc } = localization;

  const catalog = createWorkspaceCatalog({
    api,
    form,
    error,
    liveMessage,
    router,
    t,
    lc,
  });

  // Theme Studio P0-3：服务器主题库（含 localStorage 一次性迁移）。
  const themeLibrary = useThemeLibrary({ source: authentication });

  const themes = createWorkspaceThemes({
    form,
    router,
    liveMessage,
    t,
    lc,
    themeTypeLabel: localization.themeTypeLabel,
    activeTemplate: catalog.activeTemplate,
    catalogThemes: catalog.catalogThemes,
    libraryThemeOptions: themeLibrary.themeOptions,
    colorThemeStackSelectOptions: catalog.colorThemeStackSelectOptions,
  });

  const operations = createWorkspaceOperations({
    api,
    blueprint,
    error,
    liveMessage,
    t,
  });

  const generation = createWorkspaceGeneration({
    api,
    form,
    blueprint,
    customThemes: themes.customThemes,
    error,
    liveMessage,
    t,
    lc,
    refreshProjects: operations.refreshProjects,
  });

  const auth = createWorkspaceAuth({
    api,
    authentication,
    liveMessage,
    t,
  });

  const shell = createWorkspaceShell({
    route,
    activeLanguage,
    liveMessage,
    t,
    lc,
  });

  watchEffect(() => {
    if (!isLanguageId(activeLanguage.value)) {
      activeLanguage.value = "zh-CN";
      return;
    }
    setI18nLanguage(activeLanguage.value);
  });

  onMounted(() => {
    watch(
      [shell.activeView, () => route.query.type],
      ([view]) => {
        void ensureViewData(view);
      },
      { immediate: true }
    );
  });

  function ensureViewData(view: ViewId): Promise<unknown> {
    // Domain loads are idempotent and report failures through `error`; the
    // catch here only prevents unhandled rejections on navigation.
    switch (view) {
      case "projects":
        return route.query.type === "source" ? operations.ensureProjectsLoaded().catch(() => undefined) : Promise.resolve();
      case "deployment":
        return Promise.all([
          catalog.ensureCatalogLoaded(),
          operations.ensureProjectsLoaded(),
          operations.ensureOperationsLoaded(),
        ]).catch(() => undefined);
      case "runs":
        return generation.ensureGenerationLoaded().catch(() => undefined);
      case "settings":
        return auth.ensurePlatformLoaded().catch(() => undefined);
      case "generator":
      case "templates":
      case "themes":
      case "presets":
      default:
        return Promise.all([
          catalog.ensureCatalogLoaded(),
          themeLibrary.refresh(),
        ]).catch(() => undefined);
    }
  }

  return {
    activeLanguage,
    activeLanguageOption: shell.activeLanguageOption,
    activeProjectId: operations.activeProjectId,
    activeRouteMeta: shell.activeRouteMeta,
    activeSectionRoute: shell.activeSectionRoute,
    activeTemplate: catalog.activeTemplate,
    activeTheme: shell.activeTheme,
    activeThemeName: shell.activeThemeName,
    activeView: shell.activeView,
    api,
    applyTemplate: catalog.applyTemplate,
    assetSchema: catalog.assetSchema,
    auditEvents: auth.auditEvents,
    authMessage: auth.authMessage,
    availableThemes: themes.availableThemes,
    blueprint,
    breadcrumbItems: shell.breadcrumbItems,
    canGenerate: generation.canGenerate,
    catalog: catalog.catalog,
    catalogThemes: catalog.catalogThemes,
    clearComponentThemeVariableOverrides: themes.clearComponentThemeVariableOverrides,
    clearPlatformConsole: auth.clearPlatformConsole,
    closeColorThemeDialog: themes.closeColorThemeDialog,
    closePopover: shell.closePopover,
    closePopoverAfterFocusLeaves: shell.closePopoverAfterFocusLeaves,
    cloneTheme: themeLibrary.cloneTheme,
    colorComponentLibraries: themes.colorComponentLibraries,
    colorComponentLibraryOptions: themes.colorComponentLibraryOptions,
    colorThemeDialogTitle: themes.colorThemeDialogTitle,
    colorThemeDrawerMode: themes.colorThemeDrawerMode,
    colorThemeForm: themes.colorThemeForm,
    colorThemeStackOptions: catalog.colorThemeStackOptions,
    colorThemeStackSelectOptions: catalog.colorThemeStackSelectOptions,
    colorThemeTableColumns: themes.colorThemeTableColumns,
    componentLibraryDescription: themes.componentLibraryDescription,
    componentLibraryLabel: themes.componentLibraryLabel,
    componentThemeColorSwatch: themes.componentThemeColorSwatch,
    componentThemeExampleColors: themes.componentThemeExampleColors,
    componentThemeVariableOverrideKey: themes.componentThemeVariableOverrideKey,
    componentThemeVariableOverrides: themes.componentThemeVariableOverrides,
    componentThemeVariableValue: themes.componentThemeVariableValue,
    customThemes: themes.customThemes,
    deleteTheme: themeLibrary.deleteTheme,
    deploySelectedProject: operations.deploySelectedProject,
    deployTargets: operations.deployTargets,
    deploymentLogs: operations.deploymentLogs,
    deploymentMessage: operations.deploymentMessage,
    deploymentRun: operations.deploymentRun,
    deploymentRuns: operations.deploymentRuns,
    detailText: localization.detailText,
    dismissQualityGate: generation.dismissQualityGate,
    downloadBlueprint: generation.downloadBlueprint,
    editingColorThemeId: themes.editingColorThemeId,
    ensureCatalogLoaded: catalog.ensureCatalogLoaded,
    ensureGenerationLoaded: generation.ensureGenerationLoaded,
    ensureOperationsLoaded: operations.ensureOperationsLoaded,
    ensurePlatformLoaded: auth.ensurePlatformLoaded,
    ensureProjectsLoaded: operations.ensureProjectsLoaded,
    error,
    exportProject: generation.exportProject,
    fallbackColorThemeStacks: catalog.fallbackColorThemeStacks,
    familyLabel: catalog.familyLabel,
    fillColorThemeForm: themes.fillColorThemeForm,
    form,
    formatRecordDate: localization.formatRecordDate,
    generate: generation.generate,
    generatedColorTheme: themes.generatedColorTheme,
    generatedColorThemes: themes.generatedColorThemes,
    generatedColorTokens: themes.generatedColorTokens,
    generatedComponentFiles: themes.generatedComponentFiles,
    generatedComponentThemeBaseVariables: themes.generatedComponentThemeBaseVariables,
    generatedComponentThemeCode: themes.generatedComponentThemeCode,
    generatedComponentThemeCodeLines: themes.generatedComponentThemeCodeLines,
    generatedComponentThemeVariableOverrides: themes.generatedComponentThemeVariableOverrides,
    generatedComponentThemeVariables: themes.generatedComponentThemeVariables,
    generatedContrastChecks: themes.generatedContrastChecks,
    generatedJson: generation.generatedJson,
    generationRecords: generation.generationRecords,
    generationStats: generation.generationStats,
    handleComponentThemeColorInput: themes.handleComponentThemeColorInput,
    handleGlobalKeydown: themes.handleGlobalKeydown,
    handleThemeTableAction: themes.handleThemeTableAction,
    industryPacks: catalog.industryPacks,
    isAuthLoading: auth.isAuthLoading,
    isSigningOut: auth.isSigningOut,
    isColorThemeDialogOpen: themes.isColorThemeDialogOpen,
    isDeploying: operations.isDeploying,
    isEditingColorTheme: themes.isEditingColorTheme,
    isIndustryCompatible: catalog.isIndustryCompatible,
    isLoading: generation.isLoading,
    isMigrating: operations.isMigrating,
    isPreviewing: operations.isPreviewing,
    isViewingColorTheme: themes.isViewingColorTheme,
    labelStack: localization.labelStack,
    languages: localization.languages,
    lc,
    listPreview: localization.listPreview,
    liveMessage,
    localizeExact: localization.localizeExact,
    localizedModuleName: localization.localizedModuleName,
    localizedSummary: localization.localizedSummary,
    logoutPlatform: auth.logoutPlatform,
    macroLabel: localization.macroLabel,
    migrationMessage: operations.migrationMessage,
    modeLabel: localization.modeLabel,
    navigationSections: shell.navigationSections,
    normalizeComponentThemeVariable: themes.normalizeComponentThemeVariable,
    normalizeHexColor: themes.normalizeHexColor,
    normalizeSeedColorInput: themes.normalizeSeedColorInput,
    openCreateColorThemeDialog: themes.openCreateColorThemeDialog,
    openEditColorThemeDialog: themes.openEditColorThemeDialog,
    openPopover: shell.openPopover,
    openThemePreviewPage: themes.openThemePreviewPage,
    openProject: operations.openProject,
    openViewColorThemeDialog: themes.openViewColorThemeDialog,
    pendingQualityGate: generation.pendingQualityGate,
    confirmQualityGateRetry: generation.confirmQualityGateRetry,
    platformRoles: auth.platformRoles,
    platformSession: auth.platformSession,
    platformStats: auth.platformStats,
    platformUsers: auth.platformUsers,
    previewLogs: operations.previewLogs,
    previewSession: operations.previewSession,
    projectArtifacts: operations.projectArtifacts,
    projectRecords: operations.projectRecords,
    projectStats: operations.projectStats,
    refreshDeploymentConsole: operations.refreshDeploymentConsole,
    refreshDeploymentLogs: operations.refreshDeploymentLogs,
    refreshGenerationRecords: generation.refreshGenerationRecords,
    refreshPlatformConsole: auth.refreshPlatformConsole,
    refreshPreviewLogs: operations.refreshPreviewLogs,
    refreshProjects: operations.refreshProjects,
    refreshThemeLibrary: themeLibrary.refresh,
    removeCustomTheme: themes.removeCustomTheme,
    removeEditingColorTheme: themes.removeEditingColorTheme,
    resetColorThemeForm: themes.resetColorThemeForm,
    riskLabel: localization.riskLabel,
    route,
    routePathForView,
    router,
    runPrivateMigration: operations.runPrivateMigration,
    saveColorTheme: themes.saveColorTheme,
    savedRequests: generation.savedRequests,
    scanResult: generation.scanResult,
    scanSample: generation.scanSample,
    scanTemplateContent: generation.scanTemplateContent,
    selectLanguage: shell.selectLanguage,
    selectTheme: shell.selectTheme,
    selectedColorThemeStackOption: themes.selectedColorThemeStackOption,
    selectedComponentLibrary: themes.selectedComponentLibrary,
    selectedComponentLibraries: themes.selectedComponentLibraries,
    selectedDeployProjectId: operations.selectedDeployProjectId,
    selectedDeployTargetId: operations.selectedDeployTargetId,
    selectedFeatureText: generation.selectedFeatureText,
    selectedIndustryPack: catalog.selectedIndustryPack,
    selectedPresetText: generation.selectedPresetText,
    selectedTemplateFamily: catalog.selectedTemplateFamily,
    selectedTemplateVariableText: catalog.selectedTemplateVariableText,
    selectedThemeText: themes.selectedThemeText,
    showPopover: shell.showPopover,
    sourceLabel: localization.sourceLabel,
    startPreview: operations.startPreview,
    statusLabel: localization.statusLabel,
    stopDeployment: operations.stopDeployment,
    stopPreview: operations.stopPreview,
    t,
    templateFamilies: catalog.templateFamilies,
    templateFamilyById: catalog.templateFamilyById,
    templateGovernanceStats: catalog.templateGovernanceStats,
    themeAssetTab: themes.themeAssetTab,
    themeAssetTabOptions: themes.themeAssetTabOptions,
    themeGenerationModeFromTheme: themes.themeGenerationModeFromTheme,
    themeGenerationModeOptions: themes.themeGenerationModeOptions,
    themeGenerationSelectOptions: themes.themeGenerationSelectOptions,
    themeLibraryError: themeLibrary.error,
    themeLibraryMigration: themeLibrary.migration,
    themeLibraryOptions: themeLibrary.themeOptions,
    themeLibraryRecords: themeLibrary.records,
    themeLibraryStatus: themeLibrary.status,
    themeStackFromTheme: themes.themeStackFromTheme,
    themeTypeLabel: localization.themeTypeLabel,
    themes: shell.themes,
    toggleFeature: generation.toggleFeature,
    toggleManagedPreset: generation.toggleManagedPreset,
    toggleManagedTheme: themes.toggleManagedTheme,
    togglePopover: shell.togglePopover,
    togglePreset: generation.togglePreset,
    toggleProjectTheme: themes.toggleProjectTheme,
    updateColorThemeDialogOpen: themes.updateColorThemeDialogOpen,
    updateComponentThemeVariable: themes.updateComponentThemeVariable,
  };
}
