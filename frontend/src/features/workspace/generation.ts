import { computed, onMounted, ref, type Ref } from "vue";
import { QualityGateError, useApi } from "../../composables/useApi";
import type { QualityGateCheck } from "../../composables/useApi";
import type {
  Blueprint,
  GenerationRecord,
  ProjectRequest,
  TemplateScanResponse,
  ThemeOption,
} from "../../types";
import { createEnsureLoader } from "./ensureLoader";
import type { WorkspaceLc, WorkspaceT } from "./localization";

export interface WorkspaceGenerationDeps {
  api: ReturnType<typeof useApi>;
  form: ProjectRequest;
  blueprint: Ref<Blueprint | null>;
  customThemes: Ref<ThemeOption[]>;
  error: Ref<string>;
  liveMessage: Ref<string>;
  t: WorkspaceT;
  lc: WorkspaceLc;
  refreshProjects: () => Promise<void>;
}

export interface PendingQualityGate {
  operation: "package" | "write";
  checks: QualityGateCheck[];
}

const savedRequestStorageKey = "yk-generator-requests";
const savedRequestLimit = 3;

/**
 * Generation domain: blueprint generation, packaging/local write (including
 * the quality-gate 409 confirm-and-force flow), template scanning, generation
 * records, and the recent-request history. Generation records load lazily via
 * `ensureGenerationLoaded`.
 */
export function createWorkspaceGeneration(deps: WorkspaceGenerationDeps) {
  const { api, form, blueprint, customThemes, error, liveMessage, t, lc, refreshProjects } = deps;

  const isLoading = ref(false);
  const generationRecords = ref<GenerationRecord[]>([]);
  const scanResult = ref<TemplateScanResponse | null>(null);
  const scanSample = ref(`<template>
    <h1>{{ title }}</h1>
    <p>$M{brand.headline}</p>
    <button>$M{brand.primaryCta}</button>
  </template>`);
  const savedRequests = ref<ProjectRequest[]>(readSavedRequests());
  const pendingQualityGate = ref<PendingQualityGate | null>(null);

  const canGenerate = computed(
    () => form.name.trim().length > 0 && !isLoading.value
  );
  const generatedJson = computed(() => {
    if (!blueprint.value) return "";
    return JSON.stringify(blueprint.value, null, 2);
  });
  const generationStats = computed(() => {
    const totalFiles = generationRecords.value.reduce(
      (sum, record) => sum + record.fileCount,
      0
    );
    return {
      runs: String(generationRecords.value.length),
      files: String(totalFiles),
    };
  });
  const selectedFeatureText = computed(() => {
    if (!form.features.length) return t("noneSelected");
    return form.features
      .map((feature) => lc(`feature.${feature}.label`, feature))
      .join(", ");
  });
  const selectedPresetText = computed(() => {
    if (!form.presets.length) return t("noneSelected");
    return form.presets
      .map((preset) => lc(`preset.${preset}.label`, preset))
      .join(", ");
  });

  onMounted(() => {
    writeSavedRequests(savedRequests.value);
  });

  function compactSavedRequestSnapshot(request: ProjectRequest): ProjectRequest {
    return {
      ...request,
      features: [...request.features],
      presets: [...request.presets],
      themeIds: [...request.themeIds],
      // Request history is only used as a lightweight recent-intent trail.
      // Full custom theme payloads are persisted separately in yk-generator-custom-themes.
      customThemes: [],
      variables: Object.fromEntries(
        Object.entries(request.variables)
          .slice(0, 40)
          .map(([key, value]) => [key, value.slice(0, 240)])
      ),
      description: request.description.slice(0, 500),
      targetDir: request.targetDir.slice(0, 240),
    };
  }

  function rememberRequestSnapshot() {
    writeSavedRequests([
      compactSavedRequestSnapshot({ ...form, customThemes: [] }),
      ...savedRequests.value.map(compactSavedRequestSnapshot),
    ].slice(0, savedRequestLimit));
  }

  function readSavedRequests(): ProjectRequest[] {
    if (typeof window === "undefined") return [];

    try {
      const raw = window.localStorage.getItem(savedRequestStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((request) => compactSavedRequestSnapshot(request as ProjectRequest))
        .slice(0, savedRequestLimit);
    } catch {
      window.localStorage.removeItem(savedRequestStorageKey);
      return [];
    }
  }

  function writeSavedRequests(nextRequests: ProjectRequest[]) {
    const compactRequests = nextRequests
      .map(compactSavedRequestSnapshot)
      .slice(0, savedRequestLimit);
    savedRequests.value = compactRequests;

    if (typeof window === "undefined") return;

    try {
      window.localStorage.setItem(
        savedRequestStorageKey,
        JSON.stringify(compactRequests)
      );
    } catch {
      window.localStorage.removeItem(savedRequestStorageKey);
      try {
        window.localStorage.setItem(
          savedRequestStorageKey,
          JSON.stringify(compactRequests.slice(0, 1))
        );
      } catch {
        window.localStorage.removeItem(savedRequestStorageKey);
      }
    }
  }

  async function refreshGenerationRecords() {
    try {
      generationRecords.value = await api.getGenerationRecords();
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  const ensureGenerationLoaded = createEnsureLoader(refreshGenerationRecords);

  function toggleFeature(featureId: string) {
    if (form.features.includes(featureId)) {
      form.features = form.features.filter((item) => item !== featureId);
      return;
    }
    form.features = [...form.features, featureId];
  }

  function togglePreset(presetId: string) {
    if (form.presets.includes(presetId)) {
      form.presets = form.presets.filter((item) => item !== presetId);
      return;
    }
    form.presets = [...form.presets, presetId];
  }

  function toggleManagedPreset(presetId: string) {
    togglePreset(presetId);
    liveMessage.value = form.presets.includes(presetId)
      ? t("presetEnabled")
      : t("presetDisabled");
  }

  async function scanTemplateContent() {
    error.value = "";
    try {
      scanResult.value = await api.scanTemplate(scanSample.value, form.template);
      liveMessage.value = t("templateScanCompleted");
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    }
  }

  async function generate() {
    if (!canGenerate.value) return;

    isLoading.value = true;
    error.value = "";
    liveMessage.value = t("generatingStatus");

    try {
      blueprint.value = await api.generateProject(buildProjectPayload());
      rememberRequestSnapshot();
      liveMessage.value = t("generatedStatus", { name: blueprint.value.name });
      await Promise.all([refreshGenerationRecords(), refreshProjects()]);
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    } finally {
      isLoading.value = false;
    }
  }

  function buildProjectPayload(): ProjectRequest {
    return {
      ...form,
      features: [...form.features],
      presets: [...form.presets],
      themeIds: [...form.themeIds],
      customThemes: [...customThemes.value],
      variables: { ...form.variables },
    };
  }

  async function performExport(force: boolean) {
    const payload = buildProjectPayload();
    if (form.deliveryMode === "local") {
      const result = await api.writeProject(payload, { force });
      liveMessage.value = t("localWriteSuccess", { path: result.path });
    } else {
      const blob = await api.packageProject(payload, { force });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = blueprint.value?.delivery.zipName ?? `${form.name}.zip`;
      link.click();
      URL.revokeObjectURL(url);
      liveMessage.value = t("packageDownloadSuccess", { name: link.download });
    }
    await Promise.all([refreshGenerationRecords(), refreshProjects()]);
  }

  async function attemptExport(force: boolean) {
    isLoading.value = true;
    error.value = "";
    try {
      await performExport(force);
      pendingQualityGate.value = null;
    } catch (err) {
      if (err instanceof QualityGateError) {
        pendingQualityGate.value = {
          operation: form.deliveryMode === "local" ? "write" : "package",
          checks: err.checks,
        };
        liveMessage.value = err.message;
        return;
      }
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    } finally {
      isLoading.value = false;
    }
  }

  async function exportProject() {
    if (!blueprint.value) {
      await generate();
    }
    await attemptExport(false);
  }

  async function confirmQualityGateRetry() {
    if (!pendingQualityGate.value) return;
    pendingQualityGate.value = null;
    await attemptExport(true);
  }

  function dismissQualityGate() {
    pendingQualityGate.value = null;
  }

  function downloadBlueprint() {
    if (!blueprint.value) return;

    const blob = new Blob([generatedJson.value], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${blueprint.value.id}-blueprint.json`;
    link.click();
    URL.revokeObjectURL(url);
    liveMessage.value = t("savedBlueprint", { name: blueprint.value.name });
  }

  return {
    isLoading,
    generationRecords,
    scanResult,
    scanSample,
    savedRequests,
    pendingQualityGate,
    canGenerate,
    generatedJson,
    generationStats,
    selectedFeatureText,
    selectedPresetText,
    refreshGenerationRecords,
    ensureGenerationLoaded,
    toggleFeature,
    togglePreset,
    toggleManagedPreset,
    scanTemplateContent,
    generate,
    exportProject,
    confirmQualityGateRetry,
    dismissQualityGate,
    downloadBlueprint,
  };
}
