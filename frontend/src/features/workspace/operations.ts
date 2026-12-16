import { computed, ref, type Ref } from "vue";
import type { useApi } from "../../composables/useApi";
import type {
  Blueprint,
  DeploymentRun,
  DeployTarget,
  PreviewSession,
  ProjectArtifactsResponse,
  ProjectRecord,
} from "../../types";
import { createEnsureLoader } from "./ensureLoader";
import type { WorkspaceT } from "./localization";

export interface WorkspaceOperationsDeps {
  api: ReturnType<typeof useApi>;
  blueprint: Ref<Blueprint | null>;
  error: Ref<string>;
  liveMessage: Ref<string>;
  t: WorkspaceT;
}

/**
 * Operations domain: saved projects, preview sessions, deployment console,
 * and private-deployment migrations. Project and deployment lists load lazily
 * via `ensureProjectsLoaded` / `ensureOperationsLoaded`.
 */
export function createWorkspaceOperations(deps: WorkspaceOperationsDeps) {
  const { api, blueprint, error, liveMessage, t } = deps;

  const projectRecords = ref<ProjectRecord[]>([]);
  const projectArtifacts = ref<ProjectArtifactsResponse | null>(null);
  const previewSession = ref<PreviewSession | null>(null);
  const previewLogs = ref("");
  const deployTargets = ref<DeployTarget[]>([]);
  const deploymentRuns = ref<DeploymentRun[]>([]);
  const deploymentRun = ref<DeploymentRun | null>(null);
  const deploymentLogs = ref("");
  const selectedDeployProjectId = ref("");
  const selectedDeployTargetId = ref("local-static");
  const activeProjectId = ref("");
  const isPreviewing = ref(false);
  const isDeploying = ref(false);
  const deploymentMessage = ref("");
  const isMigrating = ref(false);
  const migrationMessage = ref("");

  const projectStats = computed(() => {
    const totalFiles = projectRecords.value.reduce(
      (sum, record) => sum + record.fileCount,
      0
    );
    return {
      projects: String(projectRecords.value.length),
      files: String(totalFiles),
    };
  });

  let projectCache = createEnsureLoader(loadProjects);
  let projectListError: string | null = null;

  async function loadProjects(): Promise<void> {
    const cache = projectCache;
    const records = await api.getProjects();
    if (cache !== projectCache) return;
    projectRecords.value = records;
    if (!selectedDeployProjectId.value && records.length) {
      selectedDeployProjectId.value = records[0].id;
    }
    if (error.value === projectListError) error.value = "";
    projectListError = null;
  }

  function ensureProjectsLoaded(): Promise<void> {
    const cache = projectCache;
    // 在缓存外报告失败：缓存可以重试，路由监听器无需处理拒绝的 Promise。
    return cache().catch((err: unknown) => {
      if (cache !== projectCache) return;
      projectListError = err instanceof Error ? err.message : t("submitError");
      error.value = projectListError;
    });
  }

  function refreshProjects(): Promise<void> {
    // 写入项目后的显式刷新必须发起新请求，旧请求的结果不得覆盖本次列表。
    projectCache = createEnsureLoader(loadProjects);
    return ensureProjectsLoaded();
  }

  async function refreshDeploymentConsole() {
    try {
      const [targets, runs] = await Promise.all([
        api.getDeployTargets(),
        api.getDeploymentRuns(),
      ]);
      deployTargets.value = targets;
      deploymentRuns.value = runs;
      const activeTarget =
        targets.find((target) => target.status === "active") ?? targets[0];
      if (
        activeTarget &&
        !targets.some((target) => target.id === selectedDeployTargetId.value)
      ) {
        selectedDeployTargetId.value = activeTarget.id;
      }
      if (!deploymentRun.value && runs.length) {
        deploymentRun.value = runs[0];
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  const ensureOperationsLoaded = createEnsureLoader(refreshDeploymentConsole);

  let projectRequest = 0;
  async function openProject(projectId: string) {
    const request = ++projectRequest;
    error.value = "";
    try {
      const [projectBlueprint, artifacts] = await Promise.all([
        api.getProjectBlueprint(projectId),
        api.getProjectArtifacts(projectId),
      ]);
      if (request !== projectRequest) return;
      blueprint.value = projectBlueprint;
      projectArtifacts.value = artifacts;
      previewSession.value = null;
      previewLogs.value = "";
      activeProjectId.value = projectId;
      selectedDeployProjectId.value = projectId;
      liveMessage.value = t("projectOpened", { name: projectBlueprint.name });
    } catch (err) {
      if (request !== projectRequest) return;
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    }
  }

  async function startPreview(projectId: string) {
    error.value = "";
    isPreviewing.value = true;
    try {
      const session = await api.startProjectPreview(projectId);
      previewSession.value = session;
      activeProjectId.value = projectId;
      previewLogs.value = await api.getJobLogs(session.id);
      liveMessage.value = t("previewReady", { name: projectId });
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("previewFailed");
      liveMessage.value = error.value;
    } finally {
      isPreviewing.value = false;
    }
  }

  async function refreshPreviewLogs() {
    if (!previewSession.value) return;
    try {
      previewLogs.value = await api.getJobLogs(previewSession.value.id);
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  async function stopPreview() {
    if (!previewSession.value) return;
    error.value = "";
    try {
      const stopped = await api.stopPreview(previewSession.value.id);
      previewSession.value = stopped;
      previewLogs.value = await api.getJobLogs(stopped.id);
      liveMessage.value = t("previewStopped");
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    }
  }

  async function deploySelectedProject() {
    const projectId = selectedDeployProjectId.value;
    if (!projectId) {
      error.value = t("selectProjectToDeploy");
      liveMessage.value = error.value;
      return;
    }

    error.value = "";
    deploymentMessage.value = "";
    isDeploying.value = true;
    try {
      const run = await api.deployProject(
        projectId,
        selectedDeployTargetId.value || "local-static"
      );
      deploymentRun.value = run;
      deploymentLogs.value = await api.getJobLogs(run.id);
      deploymentMessage.value = t("deploymentReady", { name: projectId });
      liveMessage.value = deploymentMessage.value;
      await refreshDeploymentConsole();
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("deploymentFailed");
      liveMessage.value = error.value;
    } finally {
      isDeploying.value = false;
    }
  }

  async function refreshDeploymentLogs() {
    if (!deploymentRun.value) return;
    try {
      deploymentLogs.value = await api.getJobLogs(deploymentRun.value.id);
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  async function stopDeployment() {
    if (!deploymentRun.value) return;
    error.value = "";
    try {
      const stopped = await api.stopDeployment(deploymentRun.value.id);
      deploymentRun.value = stopped;
      deploymentLogs.value = await api.getJobLogs(stopped.id);
      deploymentMessage.value = t("deploymentStopped");
      liveMessage.value = deploymentMessage.value;
      await refreshDeploymentConsole();
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    }
  }

  async function runPrivateMigration() {
    isMigrating.value = true;
    migrationMessage.value = "";
    try {
      const result = await api.runPrivateMigration();
      migrationMessage.value = t("migrationFinished", {
        tables: String(result.tables),
        seeds: String(result.seedStatements),
      });
      liveMessage.value = migrationMessage.value;
    } catch (err) {
      migrationMessage.value =
        err instanceof Error ? err.message : t("submitError");
    } finally {
      isMigrating.value = false;
    }
  }

  return {
    projectRecords,
    projectArtifacts,
    previewSession,
    previewLogs,
    deployTargets,
    deploymentRuns,
    deploymentRun,
    deploymentLogs,
    selectedDeployProjectId,
    selectedDeployTargetId,
    activeProjectId,
    isPreviewing,
    isDeploying,
    deploymentMessage,
    isMigrating,
    migrationMessage,
    projectStats,
    refreshProjects,
    refreshDeploymentConsole,
    ensureProjectsLoaded,
    ensureOperationsLoaded,
    openProject,
    startPreview,
    refreshPreviewLogs,
    stopPreview,
    deploySelectedProject,
    refreshDeploymentLogs,
    stopDeployment,
    runPrivateMigration,
  };
}
