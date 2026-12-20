<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { NButton, NPagination } from "naive-ui";
import IconPlus from "@arco-design/web-vue/es/icon/icon-plus";
import IconLayout from "@arco-design/web-vue/es/icon/icon-layout";
import IconArrowLeft from "@arco-design/web-vue/es/icon/icon-arrow-left";
import "./project-library.css";
import { filterProjects } from "../components/ProjectSearchInput.vue";
import ProjectLibrary from "../components/ProjectLibrary.vue";
import ProjectLibraryRow from "../components/ProjectLibraryRow.vue";
import ProjectTypeSwitch from "../components/ProjectTypeSwitch.vue";
import SiteProjects from "../features/builder/views/SiteProjects.vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { useApi } from "../composables/useApi";

const {
  route, router, t, formatRecordDate, projectRecords, ensureProjectsLoaded, refreshProjects, openProject, blueprint,
  startPreview, previewSession, isPreviewing, stopPreview, previewLogs, refreshPreviewLogs,
  error, selectedDeployProjectId, downloadBlueprint, localizeExact,
} = useWorkspaceContext();
const api = useApi();
const busy = ref(false);
const downloadMessage = ref("");
const sourceQuery = ref("");
const sourcePending = ref(false);
const visibleProjects = computed(() => filterProjects(projectRecords.value, sourceQuery.value,
  project => [project.name, project.templateLabel, project.frontend, project.backend]));
const pageSize = 8;
const page = ref(1);
const pageCount = computed(() => Math.max(1, Math.ceil(visibleProjects.value.length / pageSize)));
const rows = computed(() => visibleProjects.value.slice((page.value - 1) * pageSize, page.value * pageSize));
watch(sourceQuery, () => { page.value = 1; });
watch(pageCount, count => { page.value = Math.min(page.value, count); });

async function loadSource(refresh = false) {
  if (sourcePending.value) return;
  sourcePending.value = true;
  try {
    if (refresh) {
      error.value = "";
      await refreshProjects();
    } else {
      // 与工作台共用首次加载的 Promise，避免重复请求或在请求完成前显示空库。
      await ensureProjectsLoaded();
    }
  } finally {
    sourcePending.value = false;
  }
}
watch(() => route.query.type === "source", source => {
  if (source) void loadSource();
}, { immediate: true });

const selectedId = computed(() => route.query.type === "source" && typeof route.query.project === "string" ? route.query.project : "");
function pageFor(id: string) {
  const index = visibleProjects.value.findIndex(project => project.id === id);
  return index < 0 ? null : Math.floor(index / pageSize) + 1;
}
// 首次载入深链接时让所选行可见；刷新列表不重置用户手动翻到的页。
watch([selectedId, projectRecords], ([id], [previous, oldRecords]) => {
  if (id && (id !== previous || !oldRecords?.length)) page.value = pageFor(id) ?? page.value;
}, { immediate: true });
const selected = computed(() => selectedId.value && blueprint.value?.id === selectedId.value ? blueprint.value : null);
const detailTitle = ref<HTMLElement | null>(null);
const sourceError = ref<HTMLElement | null>(null);
const pageRoot = ref<HTMLElement | null>(null);
const openingId = ref("");
const detailAttempt = ref(0);
let opener: HTMLAnchorElement | null = null;
function reveal(el: HTMLElement | null, block: ScrollLogicalPosition = "nearest") {
  if (!el) return;
  el.focus({preventScroll:true});
  const main = el.closest<HTMLElement>(".workspace-content");
  if (!main) return;
  // 只移动工作区；原生 scrollIntoView 可能连同外层固定顶栏一起滚走。
  const view = main.getBoundingClientRect(), target = el.getBoundingClientRect();
  if (block === "start" || target.top < view.top) main.scrollTop += target.top - view.top - 16;
  else if (target.bottom > view.bottom) main.scrollTop += target.bottom - view.bottom + 16;
}
watch([selectedId, detailAttempt], async ([id], _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  downloadMessage.value = "";
  openingId.value = id;
  if (!id) { opener = null; return; }
  await openProject(id);
  if (!current) return;
  openingId.value = "";
  await nextTick();
  // 仅跟随本次打开操作；等待网络时用户已转去搜索或其他控件则不抢焦点。
  if (current && opener && (document.activeElement === opener || document.activeElement === document.body)) {
    reveal(selected.value ? detailTitle.value : sourceError.value, "start");
  }
}, { immediate: true });

function select(id: string, event: MouseEvent) {
  opener = event.currentTarget as HTMLAnchorElement;
  if (id === selectedId.value) {
    if (selected.value) reveal(detailTitle.value, "start");
    else if (!openingId.value) detailAttempt.value++;
    return;
  }
  void router.push({name:"projects", query:{type:"source", project:id}});
}

async function returnToList() {
  const originPage = pageFor(selectedId.value);
  if (originPage) page.value = originPage;
  await nextTick();
  const target = opener?.isConnected ? opener : pageRoot.value?.querySelector<HTMLAnchorElement>('.library-entry[aria-current="true"]');
  reveal(target ?? pageRoot.value?.querySelector<HTMLInputElement>('[role="searchbox"]') ?? null);
}

async function download() {
  const project = selected.value;
  if (!project || busy.value) return;
  busy.value = true;
  downloadMessage.value = "";
  try {
    const blob = await api.getSavedPackage(project.id);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = project.delivery.zipName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    downloadMessage.value = t("packageDownloadSuccess", {name:link.download});
  } catch (cause) {
    downloadMessage.value = cause instanceof Error ? cause.message : t("submitError");
  } finally { busy.value = false; }
}

function deploy(id: string) {
  selectedDeployProjectId.value = id;
  void router.push({name:"deployment", query:{project:id}});
}
</script>

<template>
  <div ref="pageRoot" class="management-view studio-projects">
    <header class="studio-page-head"><h1>{{ t('studio.projects') }}</h1>
      <RouterLink v-if="route.query.type !== 'source'" class="library-portfolio" to="/studio-v2">
        <IconLayout class="library-icon" aria-hidden="true" />{{ t('v2.open') }}</RouterLink>
      <RouterLink class="primary-action library-create" :to="route.query.type === 'source' ? '/generator' : '/templates'">
        <IconPlus class="library-icon" aria-hidden="true" />{{ t('studio.create') }}</RouterLink>
    </header>
    <ProjectTypeSwitch />
    <SiteProjects v-if="route.query.type !== 'source'" />
    <template v-else>
      <ProjectLibrary source v-model="sourceQuery" :title="t('studio.sourceProjects')" :search-label="t('studio.projectSearch.sources')"
        :count="visibleProjects.length" :show-count="!sourcePending && !error" :pending="sourcePending" @refresh="loadSource(true)">
        <p v-if="error" ref="sourceError" role="alert" tabindex="-1" class="error">{{ error }}</p>
        <div v-if="visibleProjects.length" class="studio-project-list">
          <ProjectLibraryRow v-for="project in rows" :key="project.id" source :name="project.name"
            :subtitle="project.templateLabel" :field="[project.frontend, project.backend].filter(Boolean).join(' / ')"
            :date="project.updatedAt" :date-label="formatRecordDate(project.updatedAt)" :selected="selectedId === project.id"
            :action="openingId === project.id ? t('studio.loading') : t('openBlueprint')"
            :href="router.resolve({name:'projects', query:{type:'source', project:project.id}}).href"
            @open="select(project.id,$event)" />
        </div>
        <p v-else-if="sourcePending" role="status">{{ t('studio.loading') }}</p>
        <p v-else-if="!error && projectRecords.length" role="status" class="studio-empty">{{ t('studio.projectSearch.noMatches') }}</p>
        <div v-else-if="!error" class="studio-empty"><h3>{{ t('noProjects') }}</h3><p>{{ t('noProjectsDescription') }}</p>
          <RouterLink to="/generator" class="primary-action">{{ t('studio.toGenerator') }}</RouterLink></div>
        <div v-if="pageCount > 1" class="library-pager">
          <NPagination v-model:page="page" :page-count="pageCount" :page-slot="5" />
        </div>
      </ProjectLibrary>
      <section v-if="selected" class="panel studio-panel" aria-labelledby="project-detail">
        <div class="studio-panel-head"><h2 ref="detailTitle" id="project-detail" tabindex="-1">{{ selected.name }}</h2>
          <NButton quaternary @click="returnToList"><template #icon><IconArrowLeft class="library-icon" aria-hidden="true" /></template>{{ t('studio.projectLibrary.back') }}</NButton></div>
        <span>{{ selected.template.label }}</span>
        <p>{{ localizeExact(selected.summary) }}</p>
        <div class="studio-actions">
          <button class="primary-action" :disabled="busy" @click="download">{{ t('downloadPackage') }}</button>
          <button class="secondary-action" :disabled="isPreviewing" @click="startPreview(selected.id)">{{ t('startPreview') }}</button>
          <button class="secondary-action" @click="deploy(selected.id)">{{ t('studio.deploy') }}</button>
        </div>
        <p v-if="downloadMessage" role="status">{{ downloadMessage }}</p>
        <details class="studio-disclosure"><summary>{{ t('qualityChecks') }}</summary>
          <ul><li v-for="check in selected.quality" :key="check.id">{{ check.label }} · {{ check.status }} — {{ localizeExact(check.detail) }}</li></ul>
        </details>
        <details class="studio-disclosure"><summary>{{ t('filePlan') }} ({{ selected.files.length }})</summary>
          <ul><li v-for="file in selected.files" :key="file.path"><code>{{ file.path }}</code> · {{ localizeExact(file.purpose) }}</li></ul>
          <button class="secondary-action" @click="downloadBlueprint">{{ t('downloadJson') }}</button>
        </details>
      </section>
      <section v-if="previewSession && previewSession.projectId === selectedId" class="panel studio-panel">
        <div class="studio-panel-head"><h2>{{ t('templatePreview') }}</h2><span>{{ previewSession.status }}</span></div>
        <div v-if="previewSession.status === 'running'" class="studio-actions">
          <a :href="previewSession.url" target="_blank" rel="noreferrer" class="primary-action">{{ t('studio.openSite') }}</a>
          <button class="secondary-action" @click="stopPreview">{{ t('stopPreview') }}</button>
        </div>
        <iframe v-if="previewSession.status === 'running'" :src="previewSession.url" class="preview-frame" :title="t('templatePreview')" />
        <details class="studio-disclosure"><summary>{{ t('jobLogs') }}</summary>
          <button class="secondary-action" @click="refreshPreviewLogs">{{ t('refresh') }}</button><pre class="log-output">{{ previewLogs }}</pre></details>
      </section>
    </template>
  </div>
</template>
