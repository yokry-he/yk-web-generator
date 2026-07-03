<script setup lang="ts">
import { computed, h, ref, watchEffect } from "vue";
import {
  NButton,
  NDataTable,
  NDrawer,
  NDrawerContent,
  NSelect,
  NSpace,
  NTag,
} from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import TableActionGroup, {
  type TableActionItem,
} from "../components/TableActionGroup.vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import type { TemplateOption } from "../types";

type TemplateDrawerMode = "detail" | "variables" | "files";

const {
  applyTemplate,
  catalog,
  familyLabel,
  form,
  lc,
  listPreview,
  macroLabel,
  riskLabel,
  statusLabel,
  t,
  templateFamilies,
} = useWorkspaceContext();

const selectedTemplateFamilyId = ref("");
const templateDrawerMode = ref<TemplateDrawerMode>("detail");
const drawerTemplate = ref<TemplateOption | null>(null);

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
  </div>
</template>
