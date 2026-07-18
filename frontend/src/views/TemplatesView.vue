<script setup lang="ts">
import { computed, h, nextTick, ref, watch, watchEffect } from "vue";
import {
  NButton,
  NDataTable,
  NDrawer,
  NDrawerContent,
  NEmpty,
  NSelect,
  NSpace,
  NSpin,
  NTag,
} from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import { isNavigationFailure } from "vue-router";
import TableActionGroup, {
  type TableActionItem,
} from "../components/TableActionGroup.vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { createBuilderApiClient } from "../features/builder/api/client";
import { BuilderApiError } from "../features/builder/api/types";
import StartTemplateDialog, {
  type StartTemplateDestination,
} from "../features/builder/views/StartTemplateDialog.vue";
import { getTrustedOfficialTemplateViewMetadata } from "../features/builder/packages/personal-site";
import { PERSONAL_PRESETS } from "../features/builder/packages/personal-site/catalog/presets";
import { PERSONAL_THEMES } from "../features/builder/packages/personal-site/catalog/themes";
import type { BuilderTemplateSummary, TemplateOption } from "../types";

type TemplateDrawerMode = "detail" | "variables" | "files";

const {
  applyTemplate,
  catalog,
  familyLabel,
  form,
  lc,
  listPreview,
  macroLabel,
  platformSession,
  riskLabel,
  route,
  router,
  statusLabel,
  t,
  templateFamilies,
} = useWorkspaceContext();

const selectedTemplateFamilyId = ref("");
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
const startCustomization = computed(() => {
  const selected = startTemplate.value;
  if (selected === null) return undefined;
  const metadata = trustedOfficialMetadata(selected);
  if (metadata === undefined) return undefined;
  return {
    presets: PERSONAL_PRESETS.map(({ id, name }) => ({ id, name })),
    themes: PERSONAL_THEMES.map(({ id, name }) => ({ id, name })),
    defaultPresetId: metadata.defaultPreset.id,
    defaultThemeId: metadata.recommendedThemes[0]?.id,
  };
});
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
  () => builderPermissionCodes.value.has("builder.read") || builderPermissionCodes.value.has("builder.edit")
);
const canEditBuilderTemplates = computed(
  () => builderPermissionCodes.value.has("builder.edit")
);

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

function openStartDialog(template: BuilderTemplateSummary, event: MouseEvent) {
  if (!builderTemplateStartable(template) || !canEditBuilderTemplates.value) return;
  startTrigger.value = event.currentTarget instanceof HTMLElement
    ? event.currentTarget
    : undefined;
  startTemplate.value = template;
  startDialogOpen.value = true;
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

const templateFamilyOptions = computed(() =>
  templateFamilies.value.map((family) => ({
    label: family.category,
    value: family.id,
  }))
);

const selectedTemplateFamily = computed(
  () =>
    templateFamilies.value.find(
      (family) => family.id === selectedTemplateFamilyId.value
    ) ?? null
);

const filteredTemplates = computed(() => {
  const templates = catalog.value?.templates ?? [];
  if (!selectedTemplateFamilyId.value) return [];
  return templates.filter(
    (template) => template.familyId === selectedTemplateFamilyId.value
  );
});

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

const templateTableColumns = computed<DataTableColumns<TemplateOption>>(() => [
  {
    title: t("templateLibrary"),
    key: "label",
    width: 320,
    render(template) {
      return h("div", { class: "theme-list-name" }, [
        h("strong", templateLabel(template)),
        h("small", [
          h("code", template.id),
          h("span", " · "),
          h("span", lc(`template.${template.id}.description`, template.description)),
        ]),
      ]);
    },
  },
  {
    title: t("status"),
    key: "status",
    width: 190,
    render(template) {
      return h("div", { class: "theme-table-tags" }, [
        h(
          NTag,
          {
            size: "small",
            round: true,
            type: template.status === "published" ? "success" : "warning",
          },
          { default: () => statusLabel(template.status) }
        ),
        h(
          NTag,
          {
            size: "small",
            round: true,
            type: template.riskLevel === "low" ? "success" : "warning",
          },
          { default: () => riskLabel(template.riskLevel) }
        ),
      ]);
    },
  },
  {
    title: t("prototype"),
    key: "prototype",
    width: 150,
    render(template) {
      return h("span", template.prototype);
    },
  },
  {
    title: t("variableCoverage"),
    key: "variables",
    width: 170,
    render(template) {
      return h("div", { class: "template-table-counts" }, [
        h("strong", String(template.variables.length)),
        h("span", t("required")),
        template.optionalVariables.length
          ? h("small", `${template.optionalVariables.length} ${t("optional")}`)
          : null,
      ]);
    },
  },
  {
    title: t("templateFiles"),
    key: "files",
    width: 160,
    render(template) {
      const required = template.files.filter((file) => file.required).length;
      return h("div", { class: "template-table-counts" }, [
        h("strong", String(template.files.length)),
        h("span", t("files")),
        h("small", `${required} ${t("required")}`),
      ]);
    },
  },
  {
    title: t("compatibility"),
    key: "compatibility",
    width: 180,
    render(template) {
      return h(
        "div",
        { class: "theme-table-tags" },
        template.compatibility.map((stack) =>
          h(
            NTag,
            { key: stack, size: "small", round: true },
            { default: () => stack }
          )
        )
      );
    },
  },
  {
    title: t("actions"),
    key: "actions",
    width: 260,
    fixed: "right",
    render(template) {
      const isCurrent = form.template === template.id;
      const actions: TableActionItem[] = [
        template.example
          ? { key: "example", label: t("viewTemplateExample"), type: "primary" }
          : { key: "detail", label: t("viewDetail") },
        {
          key: "use",
          label: isCurrent ? t("currentTemplate") : t("useTemplate"),
          type: template.example ? "default" : isCurrent ? "default" : "primary",
          disabled: isCurrent,
        },
        ...(template.example ? [{ key: "detail", label: t("viewDetail") }] : []),
        { key: "variables", label: t("templateVariables") },
        { key: "files", label: t("templateFiles") },
      ];

      return h(TableActionGroup, {
        actions,
        negativeText: t("cancel"),
        onAction: (key: string) => handleTemplateAction(key, template),
      });
    },
  },
]);

watchEffect(() => {
  if (
    selectedTemplateFamilyId.value &&
    templateFamilies.value.some(
      (family) => family.id === selectedTemplateFamilyId.value
    )
  ) {
    return;
  }

  const activeFamilyId = catalog.value?.templates.find(
    (template) => template.id === form.template
  )?.familyId;
  selectedTemplateFamilyId.value =
    activeFamilyId ?? templateFamilies.value[0]?.id ?? "";
});

function templateLabel(template: TemplateOption) {
  return lc(`template.${template.id}.label`, template.category);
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

function handleTemplateAction(actionKey: string, template: TemplateOption) {
  if (actionKey === "use") {
    applyTemplate(template.id);
    return;
  }
  if (actionKey === "example") {
    openTemplateExample(template);
    return;
  }
  if (actionKey === "variables" || actionKey === "files") {
    openTemplateDrawer(template, actionKey);
    return;
  }
  openTemplateDrawer(template, "detail");
}

function templateExampleUrl(template: TemplateOption) {
  if (!template.example) return "";
  return `${apiOrigin.value}${template.example.previewUrl}`;
}

function openTemplateExample(template: TemplateOption) {
  const url = templateExampleUrl(template);
  if (!url) return;
  window.open(url, "_blank", "noopener,noreferrer");
}
</script>

<template>
  <div class="management-view">
    <section
      class="panel management-panel builder-template-catalog"
      aria-labelledby="builder-templates-title"
    >
      <div class="panel-heading">
        <div>
          <p class="eyebrow">个人站点 Builder</p>
          <h2 id="builder-templates-title">从模板开始</h2>
        </div>
        <span v-if="builderRequestId">请求编号：{{ builderRequestId }}</span>
      </div>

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
        <div v-else class="builder-template-catalog__grid">
          <article
            v-for="template in builderTemplates"
            :key="template.id"
            class="builder-template-card"
            :data-builder-template-id="template.id"
          >
            <div class="builder-template-card__copy">
              <strong class="builder-template-card__name">{{ template.name }}</strong>
              <span class="builder-template-card__description">
                {{ template.description || '可视化个人站点模板' }}
              </span>
              <small class="builder-template-card__meta">
                {{ template.status }} ·
                {{ template.currentVersionNumber ? `v${template.currentVersionNumber}` : '暂无可用版本' }}
              </small>
              <div
                v-if="trustedOfficialMetadata(template)"
                class="builder-template-card__package-meta"
                :aria-label="`${template.name} 模板能力`"
                data-trusted-package-metadata
              >
                <span class="builder-template-card__package-detail">{{ trustedOfficialMetadata(template)!.packageId }}@{{ trustedOfficialMetadata(template)!.packageVersion }} · 模板 v{{ trustedOfficialMetadata(template)!.templateVersion }}</span>
                <span class="builder-template-card__package-detail">适合 {{ trustedOfficialMetadata(template)!.audience }}</span>
                <span class="builder-template-card__package-detail">默认预设：{{ trustedOfficialMetadata(template)!.defaultPreset.name }}</span>
                <span class="builder-template-card__package-detail">页面预览：{{ trustedOfficialMetadata(template)!.pages.map((page) => page.title).join('、') }}</span>
                <span class="builder-template-card__package-detail">推荐主题：{{ trustedOfficialMetadata(template)!.recommendedThemes.map((theme) => theme.name).join('、') }}</span>
                <span class="builder-template-card__package-detail">组件：{{ trustedOfficialMetadata(template)!.componentTypes.join('、') }}</span>
                <span class="builder-template-card__package-detail">封面：{{ trustedOfficialMetadata(template)!.cover.alt }}</span>
              </div>
            </div>
            <NButton
              type="primary"
              :disabled="!builderTemplateStartable(template) || !canEditBuilderTemplates"
              :aria-label="`开始使用 ${template.name}`"
              @click="openStartDialog(template, $event)"
            >
              开始使用
            </NButton>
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

        <p
          v-if="builderCatalogState === 'ready' && !canEditBuilderTemplates"
          class="builder-template-catalog__permission"
          role="status"
        >
          当前账号为只读权限，不能创建项目。
        </p>
      </div>
    </section>

    <section
      class="panel management-panel"
      aria-labelledby="templates-title"
    >
      <div class="panel-heading">
        <div>
          <p class="eyebrow">{{ t("assetManagement") }}</p>
          <h2 id="templates-title">{{ t("templateLibrary") }}</h2>
        </div>
        <span>
          {{ catalog?.templates.length ?? 0 }} {{ t("items") }} ·
          {{ templateFamilies.length }} {{ t("templateFamilies") }}
        </span>
      </div>

      <div class="template-library-toolbar">
        <label class="template-family-picker">
          <span>{{ t("templateFamily") }}</span>
          <NSelect
            v-model:value="selectedTemplateFamilyId"
            :options="templateFamilyOptions"
            filterable
          />
        </label>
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

      <div class="theme-list-table">
        <NDataTable
          class="template-list-table"
          :columns="templateTableColumns"
          :data="filteredTemplates"
          :bordered="false"
          :single-line="false"
          :row-key="(template) => template.id"
          :scroll-x="1440"
          table-layout="fixed"
        />
      </div>
    </section>

    <NDrawer
      :show="Boolean(drawerTemplate)"
      class="theme-editor-dialog"
      placement="right"
      :width="'min(980px, calc(100vw - 72px))'"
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
                <NButton secondary type="primary" @click="openTemplateExample(drawerTemplate)">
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
          <NSpace class="modal-actions">
            <NButton secondary @click="closeTemplateDrawer">
              {{ t("close") }}
            </NButton>
            <NButton
              v-if="drawerTemplate && form.template !== drawerTemplate.id"
              type="primary"
              @click="applyTemplate(drawerTemplate.id)"
            >
              {{ t("useTemplate") }}
            </NButton>
            <NButton
              v-if="drawerTemplate?.example"
              secondary
              type="primary"
              @click="openTemplateExample(drawerTemplate)"
            >
              {{ t("openTemplateExample") }}
            </NButton>
          </NSpace>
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

.builder-template-catalog__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: 16px;
}

.builder-template-card {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 18px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 14px;
  background: var(--surface-color, #fff);
}

.builder-template-card__copy {
  display: grid;
  min-width: 0;
  gap: 6px;
  overflow-wrap: anywhere;
}

.builder-template-card__description,
.builder-template-card__meta,
.builder-template-catalog__permission {
  color: var(--text-secondary, #667085);
}

.builder-template-card__package-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.75rem;
  color: var(--text-secondary, #667085);
  font-size: 0.75rem;
}

.builder-template-card__package-detail {
  overflow-wrap: anywhere;
}

.builder-template-catalog__permission {
  margin: 16px 0 0;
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
  .builder-template-card {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
