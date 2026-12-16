<script setup lang="ts">
import ProjectTypeSwitch from "../components/ProjectTypeSwitch.vue";
import IconEye from "@arco-design/web-vue/es/icon/icon-eye";
import IconLaunch from "@arco-design/web-vue/es/icon/icon-launch";
import { computed, nextTick, ref, shallowRef, useId, watch } from "vue";
import { ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/select/style/css";
import {
  NButton,
  NModal,
  NDrawer,
  NDrawerContent,
  NEmpty,
  useThemeVars,
  NSpin,
  NTag,
} from "naive-ui";
import { isNavigationFailure } from "vue-router";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { createBuilderApiClient } from "../features/builder/api/client";
import { BUILDER_EDIT_PERMISSION, BuilderApiError } from "../features/builder/api/types";
import StartTemplateDialog, {
  type StartTemplateDestination,
} from "../features/builder/views/StartTemplateDialog.vue";
import { getTrustedOfficialTemplateViewMetadata } from "../features/builder/packages/personal-site";
import { PERSONAL_PRESETS } from "../features/builder/packages/personal-site/catalog/presets";
import { PERSONAL_THEMES } from "../features/builder/packages/personal-site/catalog/themes";
import DraftSitePreview from "../features/builder/visitor/DraftSitePreview.vue";
import type { BuilderDocument } from "../features/builder/core/types";
import type { BuilderTemplateSummary, TemplateOption } from "../types";

type TemplateDrawerMode = "detail" | "variables" | "files";

const {
  applyTemplate,
  catalog,
  ensureCatalogLoaded,
  familyLabel,
  form,
  lc,
  listPreview,
  macroLabel,
  platformSession,
  route,
  router,
  statusLabel,
  t,
  templateFamilies,
} = useWorkspaceContext();

const familyFilterId = useId();
const selectedTemplateFamilyId = ref("");
const themeVars = useThemeVars();
// 选项浮层传送到 body，不能依赖模板库页面继承的 CSS 变量。
const familyFilterColors = computed(() => ({
  "--el-color-primary": themeVars.value.primaryColor,
  "--el-text-color-regular": themeVars.value.textColor2,
  "--el-text-color-placeholder": themeVars.value.placeholderColor,
  "--el-fill-color-blank": themeVars.value.inputColor,
  "--el-fill-color-light": themeVars.value.hoverColor,
  "--el-bg-color-overlay": themeVars.value.popoverColor,
  "--el-border-color": themeVars.value.borderColor,
  "--el-border-color-light": themeVars.value.dividerColor,
  "--el-border-radius-base": themeVars.value.borderRadius,
}));
const templateDrawerMode = ref<TemplateDrawerMode>("detail");
const drawerTemplate = ref<TemplateOption | null>(null);
type BuilderCatalogTab = "official" | "personal";
type BuilderCatalogState = "loading" | "ready" | "empty" | "error" | "unavailable";

const builderTab = ref<BuilderCatalogTab>(
  route.query.builderTab === "personal" ? "personal" : "official"
);
const builderTemplates = ref<BuilderTemplateSummary[]>([]);
const builderCatalogState = ref<BuilderCatalogState>("loading");
const builderCatalogMessage = ref("");
const builderRequestId = ref("");
const builderNextCursor = ref<string | undefined>(undefined);
const builderSeenCursors = new Set<string>();
const builderPageCount = ref(0);
const builderTotal = ref(0);
const builderLoadingMore = ref(false);
const builderPageError = ref("");
const builderLimitReached = ref(false);
const builderRetryGeneration = ref(0);
const startDialogOpen = ref(false);
const startTemplate = ref<BuilderTemplateSummary | null>(null);
function templateChoices(selected: BuilderTemplateSummary | null) {
  if (selected === null) return undefined;
  const metadata = trustedOfficialMetadata(selected);
  if (metadata === undefined) return undefined;
  return {
    presets: PERSONAL_PRESETS.map(({ id, name }) => ({ id, name })),
    themes: PERSONAL_THEMES.map(({ id, name }) => ({ id, name })),
    defaultPresetId: PERSONAL_PRESETS.find(p => p.id === route.query.preset)?.id ?? metadata.defaultPreset.id,
    defaultThemeId: PERSONAL_THEMES.find(th => th.id === route.query.theme)?.id ?? metadata.recommendedThemes[0]?.id,
  };
}
const startCustomization = computed(() => templateChoices(startTemplate.value));
const previewTemplate = shallowRef<BuilderTemplateSummary | null>(null);
const previewDocument = shallowRef<BuilderDocument | null>(null);
const previewFailed = ref(false);
const previewTrigger = shallowRef<HTMLElement>();
const chosenPreset = computed(() => PERSONAL_PRESETS.find(p => p.id === route.query.preset));
const chosenTheme = computed(() => PERSONAL_THEMES.find(th => th.id === route.query.theme));

function coverSource(kind: string) {
  const art = kind === "split-hero" ? "split" : kind === "scene-hero-3d" ? "scene" : "editorial";
  return `/personal-site/v1/assets/hero-${art}.svg`;
}

async function previewOfficial(template: BuilderTemplateSummary, event: MouseEvent) {
  if (!canReadBuilderTemplates.value || !trustedOfficialMetadata(template)) return;
  previewTrigger.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
  previewTemplate.value = template;
  previewDocument.value = null;
  previewFailed.value = false;
  try {
    const { loadOfficialTemplates } = await import("../features/builder/packages/personal-site/catalog/templates");
    if (previewTemplate.value !== template) return;
    const match = loadOfficialTemplates().find(item => item.id === template.id && item.templateVersion === template.currentVersionNumber);
    if (!match) throw new Error("Template preview unavailable");
    const choice = templateChoices(template);
    const {previewPersonalSite} = await import("../features/builder/packages/personal-site/catalog/preview");
    if (previewTemplate.value === template) previewDocument.value = previewPersonalSite(match.document, choice?.defaultPresetId, choice?.defaultThemeId);
  } catch {
    if (previewTemplate.value === template) previewFailed.value = true;
  }
}
const startSessionIdentity = ref(0);
const startTrigger = ref<HTMLElement | undefined>(undefined);
const builderTabList = ref<HTMLElement | null>(null);
const safeRequestIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const builderFeatureEnabled = import.meta.env.VITE_BUILDER_EDITOR_ENABLED !== "false";
let builderLoadGeneration = 0;
const BUILDER_CATALOG_MAX_PAGES = 20;
const BUILDER_CATALOG_MAX_ITEMS = 400;

const builderApi = createBuilderApiClient();
const builderActorId = computed(
  () => platformSession.value?.user.id?.trim() ?? ""
);
const builderSessionScope = computed(() => {
  const current = platformSession.value;
  return current === null
    ? ""
    : `${current.user.id}|${current.role.id}|${current.expiresAt}`;
});
const builderPermissionCodes = computed(
  () => new Set((platformSession.value?.permissions ?? []).map((permission) => permission.code))
);
const canReadBuilderTemplates = computed(
  () => builderPermissionCodes.value.has("builder.read") || builderPermissionCodes.value.has(BUILDER_EDIT_PERMISSION)
);
const canEditBuilderTemplates = computed(
  () => builderPermissionCodes.value.has(BUILDER_EDIT_PERMISSION)
);
watch([builderTab, () => route.query.type, builderActorId, canReadBuilderTemplates], () => {
  previewTemplate.value = null;
  previewDocument.value = null;
});
const builderCards = computed(() => builderTemplates.value.map(template => ({
  template, metadata: trustedOfficialMetadata(template),
})));

function safeBuilderRequestId(value: string) {
  return safeRequestIdPattern.test(value) ? value : "";
}

function builderTemplateStartable(template: BuilderTemplateSummary) {
  return Number.isSafeInteger(template.currentVersionNumber) &&
    (template.currentVersionNumber ?? 0) > 0;
}

function trustedOfficialMetadata(template: BuilderTemplateSummary) {
  return getTrustedOfficialTemplateViewMetadata(template);
}

function builderTemplateMatchesScope(
  template: BuilderTemplateSummary,
  tab: BuilderCatalogTab,
  actorId: string
) {
  const versionValid = template.currentVersionNumber === undefined ||
    builderTemplateStartable(template);
  if (!versionValid) return false;
  if (tab === "official") {
    return template.kind === "official" &&
      template.status === "published" &&
      template.ownerId === undefined;
  }
  return template.kind === "personal" && template.ownerId === actorId;
}

function resetBuilderPagination() {
  builderTemplates.value = [];
  builderNextCursor.value = undefined;
  builderSeenCursors.clear();
  builderPageCount.value = 0;
  builderTotal.value = 0;
  builderLoadingMore.value = false;
  builderPageError.value = "";
  builderLimitReached.value = false;
  builderRequestId.value = "";
}

function builderScopeCurrent(
  generation: number,
  tab: BuilderCatalogTab,
  actorId: string,
  sessionScope: string
) {
  return generation === builderLoadGeneration &&
    tab === builderTab.value &&
    actorId === builderActorId.value &&
    sessionScope === builderSessionScope.value;
}

function builderPageFailure(message: string, requestId: string, initial: boolean) {
  builderRequestId.value = safeBuilderRequestId(requestId);
  if (initial) {
    builderCatalogState.value = "error";
    builderCatalogMessage.value = message;
  } else {
    builderPageError.value = message;
  }
}

async function requestBuilderPage(
  generation: number,
  tab: BuilderCatalogTab,
  actorId: string,
  sessionScope: string,
  cursor: string | undefined,
  initial: boolean
) {
  if (!initial) builderLoadingMore.value = true;
  builderPageError.value = "";
  try {
    const page = await builderApi.listTemplates(
      tab === "official"
        ? { kind: "official", status: "published", cursor }
        : { kind: "personal", cursor }
    );
    if (!builderScopeCurrent(generation, tab, actorId, sessionScope)) return;
    if (!page.templates.every((template) =>
      builderTemplateMatchesScope(template, tab, actorId)
    )) {
      builderPageFailure("模板暂时无法加载，请重试。", page.requestId, initial);
      return;
    }
    const nextCursor = page.nextCursor === "" ? undefined : page.nextCursor;
    if (nextCursor !== undefined && builderSeenCursors.has(nextCursor)) {
      builderPageFailure("分页游标无效，请重试。", page.requestId, initial);
      return;
    }
    const existingIds = new Set(builderTemplates.value.map((template) => template.id));
    const unique = page.templates.filter((template) => {
      if (existingIds.has(template.id)) return false;
      existingIds.add(template.id);
      return true;
    });
    const capacity = BUILDER_CATALOG_MAX_ITEMS - builderTemplates.value.length;
    const truncated = unique.length > Math.max(0, capacity);
    builderTemplates.value = [
      ...builderTemplates.value,
      ...unique.slice(0, Math.max(0, capacity)),
    ];
    builderTotal.value = builderTemplates.value.length;
    builderPageCount.value += 1;
    builderRequestId.value = safeBuilderRequestId(page.requestId);
    const reachedLimit = builderPageCount.value >= BUILDER_CATALOG_MAX_PAGES ||
      builderTotal.value >= BUILDER_CATALOG_MAX_ITEMS;
    builderLimitReached.value = truncated || reachedLimit && nextCursor !== undefined;
    builderNextCursor.value = reachedLimit ? undefined : nextCursor;
    builderCatalogState.value = builderTemplates.value.length ||
      builderNextCursor.value !== undefined || builderLimitReached.value
      ? "ready"
      : "empty";
    if (builderNextCursor.value !== undefined) {
      builderSeenCursors.add(builderNextCursor.value);
    }
  } catch (error) {
    if (!builderScopeCurrent(generation, tab, actorId, sessionScope)) return;
    builderPageFailure(
      "模板暂时无法加载，请重试。",
      error instanceof BuilderApiError ? error.requestId : "",
      initial
    );
  } finally {
    if (builderScopeCurrent(generation, tab, actorId, sessionScope)) {
      builderLoadingMore.value = false;
    }
  }
}

async function loadBuilderTemplates() {
  const generation = ++builderLoadGeneration;
  resetBuilderPagination();
  if (!builderFeatureEnabled) {
    builderCatalogState.value = "unavailable";
    builderCatalogMessage.value = "Builder 功能当前未启用。";
    return;
  }
  if (builderSessionScope.value === "" || builderActorId.value === "") {
    builderCatalogState.value = "unavailable";
    builderCatalogMessage.value = "请先登录，再查看 Builder 模板。";
    return;
  }
  if (!canReadBuilderTemplates.value) {
    builderCatalogState.value = "unavailable";
    builderCatalogMessage.value = "当前账号没有查看 Builder 模板的权限。";
    return;
  }
  builderCatalogState.value = "loading";
  builderCatalogMessage.value = "";
  const tab = builderTab.value;
  const actorId = builderActorId.value;
  const sessionScope = builderSessionScope.value;
  await requestBuilderPage(generation, tab, actorId, sessionScope, undefined, true);
}

function loadMoreBuilderTemplates() {
  const cursor = builderNextCursor.value;
  if (cursor === undefined || builderLoadingMore.value || builderLimitReached.value) return;
  void requestBuilderPage(
    builderLoadGeneration,
    builderTab.value,
    builderActorId.value,
    builderSessionScope.value,
    cursor,
    false
  );
}

function selectBuilderTab(tab: BuilderCatalogTab) {
  if (builderTab.value === tab) return;
  builderTab.value = tab;
}

function handleBuilderTabKeydown(event: KeyboardEvent) {
  const current = event.target instanceof HTMLElement
    ? event.target.closest<HTMLElement>("[data-builder-tab]")?.dataset.builderTab
    : undefined;
  if (current !== "official" && current !== "personal") return;
  let next: BuilderCatalogTab | undefined;
  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    next = current === "official" ? "personal" : "official";
  } else if (event.key === "Home") {
    next = "official";
  } else if (event.key === "End") {
    next = "personal";
  }
  if (next === undefined) return;
  event.preventDefault();
  selectBuilderTab(next);
  void nextTick(() => {
    builderTabList.value
      ?.querySelector<HTMLElement>(`[data-builder-tab="${next}"]`)
      ?.focus();
  });
}

function retryBuilderCatalog() {
  builderRetryGeneration.value += 1;
}

function openStartDialog(template: BuilderTemplateSummary, trigger: EventTarget | null | undefined) {
  if (!builderTemplateStartable(template) || !canEditBuilderTemplates.value) return;
  startTrigger.value = trigger instanceof HTMLElement ? trigger : undefined;
  startTemplate.value = template;
  startDialogOpen.value = true;
}

function selectPreview() {
  if (!previewTemplate.value) return;
  // 预览底栏会随弹窗卸载；取消命名时应返回目录中原来的封面。
  openStartDialog(previewTemplate.value, previewTrigger.value);
  previewTemplate.value = null;
}

function updateStartDialogOpen(show: boolean) {
  startDialogOpen.value = show;
}

async function replaceAfterClone(
  destination: StartTemplateDestination,
  documentId: string
) {
  const result = destination === "edit"
    ? await router.replace({
        name: "builder-editor",
        params: { documentId },
      })
    : await router.replace({ name: "projects" });
  if (isNavigationFailure(result)) {
    throw new Error("BUILDER_TEMPLATE_NAVIGATION_FAILED");
  }
}

watch(
  [
    builderTab,
    builderRetryGeneration,
    builderSessionScope,
    builderActorId,
    canReadBuilderTemplates,
  ],
  () => { void loadBuilderTemplates(); },
  { immediate: true }
);

const builderAuthAvailable = computed(() =>
  builderSessionScope.value !== "" && builderActorId.value !== ""
);

watch(
  [builderActorId, builderAuthAvailable, canEditBuilderTemplates],
  ([actor, authAvailable, canEdit], [previousActor, previousAuthAvailable]) => {
    const scopeInvalidated = actor !== previousActor ||
      (previousAuthAvailable && !authAvailable) || !canEdit;
    if (scopeInvalidated) {
      startSessionIdentity.value += 1;
      startDialogOpen.value = false;
      startTemplate.value = null;
    }
  }
);

const templateFamilyOptions = computed(() => [
  { value: "", label: t("studio.allFamilies") },
  ...templateFamilies.value.map((family) => ({
    label: family.category,
    value: family.id,
  })),
]);

const selectedTemplateFamily = computed(
  () =>
    templateFamilies.value.find(
      (family) => family.id === selectedTemplateFamilyId.value
    ) ?? null
);

const filteredTemplates = computed(() => {
  const templates = catalog.value?.templates ?? [];
  if (!selectedTemplateFamilyId.value) return templates;
  return templates.filter(
    (template) => template.familyId === selectedTemplateFamilyId.value
  );
});

const sourceGroups = computed(() => [
  { label: "sourceProject" as const, items: filteredTemplates.value.filter(template => template.sourceDir) },
  { label: "starterProject" as const, items: filteredTemplates.value.filter(template => !template.sourceDir) },
].filter(group => group.items.length));

const sourceLoadFailed = ref(false);
async function loadSourceCatalog() {
  sourceLoadFailed.value = false;
  try {
    await ensureCatalogLoaded();
  } catch {
    sourceLoadFailed.value = true;
  }
}
watch(() => route.query.type, type => {
  if (type !== "source") closeTemplateDrawer();
  else if (!catalog.value) void loadSourceCatalog();
}, { immediate: true });

const drawerTitle = computed(() => {
  if (!drawerTemplate.value) return t("templateLibrary");
  const label = templateLabel(drawerTemplate.value);
  if (templateDrawerMode.value === "variables") {
    return `${label} · ${t("templateVariables")}`;
  }
  if (templateDrawerMode.value === "files") {
    return `${label} · ${t("templateFileManifest")}`;
  }
  return label;
});

const drawerVariables = computed(() => {
  if (!drawerTemplate.value) return [];
  return [
    ...drawerTemplate.value.variables.map((key) => ({
      key,
      required: true,
    })),
    ...drawerTemplate.value.optionalVariables.map((key) => ({
      key,
      required: false,
    })),
  ];
});

const requiredFileCount = computed(
  () => drawerTemplate.value?.files.filter((file) => file.required).length ?? 0
);

const optionalFileCount = computed(
  () => (drawerTemplate.value?.files.length ?? 0) - requiredFileCount.value
);

const apiOrigin = computed(() => {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL;
  if (typeof apiBaseUrl === "string" && apiBaseUrl.trim()) {
    return apiBaseUrl.replace(/\/api\/?$/, "").replace(/\/$/, "");
  }
  return "http://localhost:8090";
});

function templateLabel(template: TemplateOption) {
  return lc(`template.${template.id}.label`, template.label);
}

function openTemplateDrawer(template: TemplateOption, mode: TemplateDrawerMode) {
  drawerTemplate.value = template;
  templateDrawerMode.value = mode;
}

function closeTemplateDrawer() {
  drawerTemplate.value = null;
  templateDrawerMode.value = "detail";
}

function updateTemplateDrawerOpen(value: boolean) {
  if (!value) {
    closeTemplateDrawer();
  }
}

function templateExampleUrl(template: TemplateOption) {
  if (!template.example) return "";
  return `${apiOrigin.value}${template.example.previewUrl}`;
}

</script>

<template>
  <div class="management-view studio-catalog"><header class="studio-page-head"><div><h1>{{ t('studio.newSite') }}</h1><p>{{ t(route.query.type === 'source' ? 'studio.templateBrowse.sourceHint' : 'studio.templateHint') }}</p></div></header>
    <ProjectTypeSwitch />
    <section
      v-show="route.query.type !== 'source'" class="panel management-panel builder-template-catalog"
      aria-labelledby="builder-templates-title"
    >
      <h2 id="builder-templates-title" class="sr-only">{{ t('studio.visual') }}</h2>
      <p v-if="chosenTheme || chosenPreset" class="studio-choice" role="status">{{ t('studio.selected') }} {{ [chosenPreset?.name, chosenTheme?.name].filter(Boolean).join(' · ') }}</p>
      <p v-if="builderRequestId && (builderCatalogState === 'error' || builderPageError)" class="studio-diagnostic">请求编号：{{ builderRequestId }}</p>
      <div
        ref="builderTabList"
        class="builder-template-catalog__tabs"
        role="tablist"
        aria-label="Builder 模板范围"
        @keydown="handleBuilderTabKeydown"
      >
        <NButton
          id="builder-template-tab-official"
          data-builder-tab="official"
          role="tab"
          aria-controls="builder-template-panel"
          :type="builderTab === 'official' ? 'primary' : 'default'"
          :aria-selected="builderTab === 'official'"
          :tabindex="builderTab === 'official' ? 0 : -1"
          @click="selectBuilderTab('official')"
        >
          官方模板
        </NButton>
        <NButton
          id="builder-template-tab-personal"
          data-builder-tab="personal"
          role="tab"
          aria-controls="builder-template-panel"
          :type="builderTab === 'personal' ? 'primary' : 'default'"
          :aria-selected="builderTab === 'personal'"
          :tabindex="builderTab === 'personal' ? 0 : -1"
          @click="selectBuilderTab('personal')"
        >
          我的模板
        </NButton>
      </div>

      <div
        id="builder-template-panel"
        :key="builderTab"
        class="builder-template-catalog__panel"
        role="tabpanel"
        :aria-labelledby="`builder-template-tab-${builderTab}`"
      >
        <div
          v-if="builderCatalogState === 'loading'"
          class="builder-template-catalog__state"
          aria-live="polite"
        >
          <NSpin size="small" />
          <span>正在加载模板</span>
        </div>
        <NEmpty
          v-else-if="builderCatalogState === 'empty'"
          class="builder-template-catalog__state"
          description="暂无可用模板"
        />
        <div
          v-else-if="builderCatalogState === 'error' || builderCatalogState === 'unavailable'"
          class="builder-template-catalog__state"
          :role="builderCatalogState === 'error' ? 'alert' : 'status'"
        >
          <NButton
            v-if="builderCatalogState === 'error'"
            secondary
            @click="retryBuilderCatalog"
          >
            重试
          </NButton>
          <span>{{ builderCatalogMessage }}</span>
        </div>
        <p v-if="builderCatalogState === 'ready' && !canEditBuilderTemplates"
          class="builder-template-catalog__permission" role="status">
          {{ t('studio.templateBrowse.readOnly') }}
        </p>
        <div v-if="builderCatalogState === 'ready'" class="builder-template-catalog__grid">
          <article
            v-for="{ template, metadata } in builderCards"
            :key="template.id"
            class="builder-template-card"
            :data-builder-template-id="template.id"
          >
            <div v-if="metadata" class="studio-template-cover" :data-cover="metadata.slug">
              <img :src="coverSource(metadata.cover.componentType)" alt="" loading="lazy" />
              <NButton quaternary class="template-browse-preview"
                :aria-label="`${t('studio.preview')} · ${template.name}`" aria-haspopup="dialog"
                @click="previewOfficial(template, $event)">
                <span class="template-browse-preview__label"><IconEye class="template-browse-glyph" aria-hidden="true" />{{ t('studio.preview') }}</span>
              </NButton>
            </div>
            <div class="builder-template-card__copy">
              <h3 class="builder-template-card__name">{{ template.name }}</h3>
              <span class="builder-template-card__description">
                {{ metadata ? lc('studio.description.' + metadata.slug, template.description || template.name) : template.description || t('studio.visual') }}
              </span>
              <small v-if="metadata" class="builder-template-card__meta">{{ metadata.defaultPreset.name }} · {{ t('studio.pagesCount', {count: String(metadata.pages.length)}) }}</small>
            </div>
            <div class="studio-card-actions template-browse-actions">
              <details
                v-if="metadata"
                class="builder-template-card__package-meta"
                :aria-label="`${template.name} 模板能力`"
                data-trusted-package-metadata
              >
                <summary class="template-browse-summary">{{ t('studio.details') }}</summary>
                <span class="builder-template-card__package-detail">{{ metadata.packageId }}@{{ metadata.packageVersion }} · 模板 v{{ metadata.templateVersion }}</span>
                <span class="builder-template-card__package-detail">适合 {{ metadata.audience }}</span>
                <span class="builder-template-card__package-detail">默认预设：{{ metadata.defaultPreset.name }}</span>
                <span class="builder-template-card__package-detail">页面预览：{{ metadata.pages.map((page) => page.title).join('、') }}</span>
                <span class="builder-template-card__package-detail">推荐主题：{{ metadata.recommendedThemes.map((theme) => theme.name).join('、') }}</span>
                <span class="builder-template-card__package-detail">组件：{{ metadata.componentTypes.join('、') }}</span>
                <span class="builder-template-card__package-detail">封面：{{ metadata.cover.alt }}</span>
              </details>
              <NButton
                class="template-browse-select"
                type="primary"
                :disabled="!builderTemplateStartable(template) || !canEditBuilderTemplates"
                :aria-label="`${t('studio.templateBrowse.choose')} · ${template.name}`"
                aria-haspopup="dialog"
                @click="openStartDialog(template, $event.currentTarget)"
              >
                {{ t('studio.templateBrowse.choose') }}
              </NButton>
              <small v-if="!builderTemplateStartable(template)" class="template-browse-note">{{ t('builder.start.noVersion') }}</small>
            </div>
          </article>
        </div>

        <div
          v-if="builderCatalogState === 'ready' && (builderNextCursor || builderPageError || builderLimitReached)"
          class="builder-template-catalog__pagination"
        >
          <p v-if="builderPageError" class="builder-template-catalog__page-error" role="alert">
            {{ builderPageError }}
          </p>
          <p v-if="builderLimitReached" class="builder-template-catalog__limit" role="status">
            仅显示前 {{ builderTotal }} 项，已达到模板加载上限。
          </p>
          <NButton
            v-if="builderNextCursor && !builderLimitReached"
            secondary
            :loading="builderLoadingMore"
            :disabled="builderLoadingMore"
            @click="loadMoreBuilderTemplates"
          >
            {{ builderPageError ? '重试加载更多' : '加载更多' }}
          </NButton>
        </div>

      </div>
    </section>

    <NModal :show="!!previewTemplate" preset="card" class="studio-preview-modal" :title="previewTemplate?.name"
      style="height: min(92dvh, 900px); overflow: hidden"
      :content-style="{ flex: '1 1 0', minHeight: 0, overflow: 'auto', padding: '0' }"
      :segmented="{ content: true, footer: true }" @update:show="value => { if (!value) previewTemplate = null }">
      <DraftSitePreview v-if="previewDocument" class="template-browse-site" :document="previewDocument" :page-id="(previewDocument.pages.find(p => p.routePath === '/') ?? previewDocument.pages[0]).id" />
      <p v-else role="status">{{ t(previewFailed ? 'studio.previewError' : 'studio.loading') }}</p>
      <template #footer>
        <div class="template-browse-footer">
          <small v-if="!canEditBuilderTemplates" class="template-browse-note" role="status">{{ t('studio.templateBrowse.readOnly') }}</small>
          <NButton class="template-browse-control" @click="previewTemplate = null">{{ t('studio.templateBrowse.back') }}</NButton>
          <NButton class="template-browse-select" type="primary" :disabled="!canEditBuilderTemplates" @click="selectPreview">{{ t('studio.templateBrowse.choose') }}</NButton>
        </div>
      </template>
    </NModal>
    <section
      class="panel management-panel"
      v-if="route.query.type === 'source'" aria-labelledby="templates-title"
    >
      <h2 id="templates-title" class="sr-only">{{ t('studio.source') }}</h2>

      <div class="template-library-toolbar">
        <div class="template-family-picker">
          <span><label :for="familyFilterId">{{ t("templateFamily") }}</label></span>
          <ElSelect
            :id="familyFilterId" v-model="selectedTemplateFamilyId" :aria-label="t('templateFamily')"
            filterable default-first-option :clearable="!!selectedTemplateFamilyId"
            value-on-clear=""
            :placeholder="t('studio.allFamilies')" :no-match-text="t('studio.noMatchingFamily')"
            :size="themeVars.heightMedium === '32px' ? 'default' : 'large'"
            :style="familyFilterColors" :popper-style="familyFilterColors"
          >
            <ElOption v-for="family in templateFamilyOptions" :key="family.value" :value="family.value" :label="family.label" />
          </ElSelect>
        </div>
        <article v-if="selectedTemplateFamily" class="template-family-summary">
          <strong>{{ selectedTemplateFamily.category }}</strong>
          <span>{{ selectedTemplateFamily.description }}</span>
          <div class="chip-row">
            <span
              v-for="example in selectedTemplateFamily.examples"
              :key="example"
              class="soft-chip"
            >
              {{ example }}
            </span>
          </div>
        </article>
      </div>

      <div v-if="!catalog" class="builder-template-catalog__state" :role="sourceLoadFailed ? 'alert' : 'status'">
        <span>{{ t(sourceLoadFailed ? 'studio.templateBrowse.loadError' : 'studio.loading') }}</span>
        <NButton v-if="sourceLoadFailed" secondary @click="loadSourceCatalog">{{ t('builder.retry') }}</NButton>
      </div>
      <NEmpty v-else-if="!filteredTemplates.length" :description="t('studio.noTemplates')" />
      <section v-for="group in sourceGroups" :key="group.label" class="template-browse-group" :aria-labelledby="`browse-${group.label}`">
        <h2 :id="`browse-${group.label}`" class="template-browse-group__title">
          {{ t(group.label) }} <small class="template-browse-count">{{ group.items.length }} {{ t('items') }}</small>
        </h2>
        <div class="studio-source-cards">
          <article v-for="template in group.items" :key="template.id" class="asset-card template-browse-source">
            <div class="template-browse-meta">
              <small>{{ template.sourceStack ? [template.sourceStack.frontend, template.sourceStack.backend].join(' / ') : template.compatibility.join(' · ') }}</small>
              <NTag v-if="form.template === template.id" size="small" type="success">{{ t('studio.templateBrowse.selected') }}</NTag>
            </div>
            <div class="template-browse-source-heading">
              <h3>{{ templateLabel(template) }}</h3>
              <NButton class="template-browse-control" quaternary aria-haspopup="dialog" @click="openTemplateDrawer(template, 'detail')">{{ t('viewDetail') }}</NButton>
            </div>
            <p>{{ lc(`template.${template.id}.description`, template.description) }}</p>
            <div class="studio-actions template-browse-source-actions">
              <NButton v-if="template.example" tag="a" :href="templateExampleUrl(template)" target="_blank" rel="noopener noreferrer"
                class="template-browse-control" secondary>
                <template #icon><IconLaunch aria-hidden="true" /></template>{{ t('viewTemplateExample') }}
              </NButton>
              <NButton class="template-browse-select" type="primary" @click="applyTemplate(template.id)">{{ t('studio.templateBrowse.configure') }}</NButton>
            </div>
          </article>
        </div>
      </section>
    </section>

    <NDrawer
      to=".studio-shell"
      :show="Boolean(drawerTemplate)"
      class="theme-editor-dialog"
      placement="right"
      width="min(980px, calc(100vw - 16px))"
      :mask-closable="true"
      @update:show="updateTemplateDrawerOpen"
    >
      <NDrawerContent
        class="theme-editor-drawer template-detail-drawer"
        :title="drawerTitle"
        :native-scrollbar="false"
        closable
      >
        <div v-if="drawerTemplate" class="theme-editor-scroll template-detail-scroll">
          <nav class="studio-type-switch template-browse-sections" :aria-label="t('viewDetail')">
            <button type="button" :aria-pressed="templateDrawerMode === 'detail'" @click="templateDrawerMode='detail'">{{ t('viewDetail') }}</button>
            <button type="button" :aria-pressed="templateDrawerMode === 'variables'" @click="templateDrawerMode='variables'">{{ t('templateVariables') }}</button>
            <button type="button" :aria-pressed="templateDrawerMode === 'files'" @click="templateDrawerMode='files'">{{ t('templateFiles') }}</button>
          </nav>
          <template v-if="templateDrawerMode === 'detail'">
            <p class="eyebrow">{{ drawerTemplate.id }}</p>
            <p class="template-detail-description">
              {{
                lc(
                  `template.${drawerTemplate.id}.description`,
                  drawerTemplate.description
                )
              }}
            </p>

            <dl class="template-detail-grid">
              <div>
                <dt>{{ t("templateFamily") }}</dt>
                <dd>{{ familyLabel(drawerTemplate.familyId) }}</dd>
              </div>
              <div>
                <dt>{{ t("prototype") }}</dt>
                <dd>{{ drawerTemplate.prototype }}</dd>
              </div>
              <div>
                <dt>{{ t("version") }}</dt>
                <dd>{{ drawerTemplate.version }}</dd>
              </div>
              <div>
                <dt>{{ t("owner") }}</dt>
                <dd>{{ drawerTemplate.owner }}</dd>
              </div>
              <div>
                <dt>{{ t("status") }}</dt>
                <dd>{{ statusLabel(drawerTemplate.status) }}</dd>
              </div>
              <div>
                <dt>{{ t("compatibility") }}</dt>
                <dd>{{ drawerTemplate.compatibility.join(" / ") }}</dd>
              </div>
              <div>
                <dt>{{ t("compatibleIndustries") }}</dt>
                <dd>{{ listPreview(drawerTemplate.compatibleIndustries) }}</dd>
              </div>
              <div>
                <dt>{{ t("requiredPresets") }}</dt>
                <dd>
                  {{
                    drawerTemplate.requiredPresets.length
                      ? drawerTemplate.requiredPresets.join(" / ")
                      : "-"
                  }}
                </dd>
              </div>
            </dl>

            <section class="template-detail-section">
              <header>
                <h3>{{ t("qualityChecks") }}</h3>
              </header>
              <div class="template-quality-list">
                <span
                  v-for="quality in drawerTemplate.quality"
                  :key="quality.id"
                  class="status-badge"
                  :data-status="quality.status"
                >
                  {{ quality.label }}
                </span>
              </div>
            </section>

            <section v-if="drawerTemplate.example" class="template-detail-section">
              <header>
                <h3>{{ t("templateExample") }}</h3>
                <span>{{ drawerTemplate.example.openLabel }}</span>
              </header>
              <article class="template-example-card">
                <div>
                  <strong>{{ drawerTemplate.example.path }}</strong>
                  <span>{{ t("templateExampleDescription") }}</span>
                </div>
                <NButton secondary type="primary" tag="a" :href="templateExampleUrl(drawerTemplate)" target="_blank" rel="noopener noreferrer">
                  {{ t("openTemplateExample") }}
                </NButton>
              </article>
            </section>
          </template>

          <template v-else-if="templateDrawerMode === 'variables'">
            <div class="template-detail-section">
              <header>
                <h3>{{ t("variablesFound") }}</h3>
                <span>{{ drawerVariables.length }} {{ t("items") }}</span>
              </header>
              <div v-if="drawerVariables.length" class="template-variable-list">
                <article
                  v-for="variable in drawerVariables"
                  :key="`${variable.key}-${variable.required}`"
                  class="template-variable-item"
                >
                  <code>{{ macroLabel(variable.key) }}</code>
                  <NTag
                    size="small"
                    round
                    :type="variable.required ? 'success' : 'default'"
                  >
                    {{ variable.required ? t("required") : t("optional") }}
                  </NTag>
                </article>
              </div>
              <p v-else class="muted">{{ t("noVariablesDetected") }}</p>
            </div>
          </template>

          <template v-else>
            <div class="template-file-summary">
              <article>
                <span>{{ t("required") }}</span>
                <strong>{{ requiredFileCount }}</strong>
              </article>
              <article>
                <span>{{ t("optional") }}</span>
                <strong>{{ optionalFileCount }}</strong>
              </article>
            </div>
            <div class="template-file-list">
              <article
                v-for="file in drawerTemplate.files"
                :key="file.path"
                class="template-file-item"
              >
                <header>
                  <code>{{ file.path }}</code>
                  <NTag
                    size="small"
                    round
                    :type="file.required ? 'success' : 'default'"
                  >
                    {{ file.required ? t("required") : t("optional") }}
                  </NTag>
                </header>
                <p>{{ file.purpose }}</p>
                <div v-if="file.variables.length" class="chip-row">
                  <code
                    v-for="variable in file.variables"
                    :key="`${file.path}-${variable}`"
                  >
                    {{ macroLabel(variable) }}
                  </code>
                </div>
              </article>
            </div>
          </template>
        </div>

        <template #footer>
          <div class="template-browse-footer">
            <NButton class="template-browse-control" secondary @click="closeTemplateDrawer">
              {{ t("close") }}
            </NButton>
            <NButton
              v-if="drawerTemplate" type="primary" class="template-browse-select"
              @click="applyTemplate(drawerTemplate.id)"
            >
              {{ t('studio.templateBrowse.configure') }}
            </NButton>
          </div>
        </template>
      </NDrawerContent>
    </NDrawer>

    <StartTemplateDialog
      :show="startDialogOpen"
      :template="startTemplate"
      :customization="startCustomization"
      :clone-template="canEditBuilderTemplates ? builderApi.cloneTemplate.bind(builderApi) : undefined"
      :replace-route="replaceAfterClone"
      :session-identity="startSessionIdentity"
      :return-focus="startTrigger"
      @update:show="updateStartDialogOpen"
    />
  </div>
</template>

<style scoped>
.builder-template-catalog {
  min-width: 0;
}

.builder-template-catalog__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 20px;
}

.builder-template-catalog__state {
  display: flex;
  min-height: 112px;
  align-items: center;
  justify-content: center;
  gap: 12px;
  text-align: center;
  overflow-wrap: anywhere;
}

.studio-catalog .builder-template-catalog__grid {
  align-items: stretch;
}

.studio-template-cover { position: relative; }
.studio-template-cover .template-browse-preview {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border-radius: 0;
}
.template-browse-preview__label {
  position: absolute;
  inset-inline-end: 10px;
  bottom: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid var(--line);
  border-radius: var(--wb-radius);
  background: var(--surface);
  color: var(--ink);
  font-family: system-ui, sans-serif;
  font-weight: 600;
  line-height: 1.4;
  font-size: 0.875rem;
}
.template-browse-preview:is(:focus-visible, :hover) .template-browse-preview__label {
  border-color: var(--accent);
  color: var(--accent);
}
.template-browse-glyph { width: 16px; height: 16px; flex: none; }
.template-browse-preview:focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: -4px;
}
.builder-template-card__name { margin: 0; }
.template-browse-actions {
  margin-top: auto;
  justify-content: space-between;
}
.template-browse-actions .template-browse-select { margin-inline-start: auto; }
.builder-template-card__package-meta[open] { flex-basis: 100%; }
.template-browse-summary {
  align-content: center;
  min-height: var(--wb-control);
}
.template-browse-summary:focus-visible { outline: 2px solid var(--focus); }
.template-browse-note { flex-basis: 100%; color: inherit; }
.studio-preview-modal .template-browse-site {
  height: 100%;
  min-height: 0;
}
.template-browse-footer, .template-browse-meta, .template-browse-source-heading {
  display: flex;
  width: 100%;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.template-browse-sections { max-width: 100%; flex-wrap: wrap; }
.template-browse-group { display: grid; gap: 12px; min-width: 0; }
.template-browse-group__title {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: baseline;
  margin: 0;
  font-size: 1.05rem;
}
.template-browse-count { font-size: 0.8rem; font-weight: 500; color: var(--muted); }
.template-browse-source { min-width: 0; overflow-wrap: anywhere; }
.studio-actions.template-browse-source-actions { width: 100%; }
.template-browse-source-actions .template-browse-select { margin-inline-start: auto; }

.builder-template-card__copy {
  display: grid;
  min-width: 0;
  gap: 6px;
  overflow-wrap: anywhere;
}

.builder-template-card__description,
.builder-template-card__meta,
.builder-template-catalog__permission {
  color: var(--muted);
}

.builder-template-card__package-meta {
  display: block;
  gap: 0.35rem 0.75rem;
  color: var(--text-secondary, #667085);
  font-size: 0.75rem;
}

.builder-template-card__package-detail {
  overflow-wrap: anywhere;
}

.builder-template-catalog__permission {
  margin: 0 0 16px;
}

.builder-template-catalog__pagination {
  display: grid;
  justify-items: center;
  gap: 10px;
  margin-top: 18px;
}

.builder-template-catalog__page-error,
.builder-template-catalog__limit {
  margin: 0;
  text-align: center;
  overflow-wrap: anywhere;
}

.builder-template-catalog__page-error {
  color: var(--error-color, #d03050);
}

.builder-template-catalog__limit {
  color: var(--text-secondary, #667085);
}

@media (max-width: 560px) {
  .template-browse-select, .template-browse-control, .template-browse-summary,
  .builder-template-catalog__tabs [role="tab"] {
    min-height: 44px;
  }
}
</style>
