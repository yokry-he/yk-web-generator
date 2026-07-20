<script setup lang="ts">
/**
 * Theme Studio P0-3：主题库表格（纯展示组件）。
 *
 * 行操作：克隆（全部主题）、编辑 / 删除（仅本人 custom 主题）、加入/移出项目。
 * 加载 / 错误 / 空态由 status + error 驱动；所有变更动作通过 emit 交给容器。
 */
import { computed, h } from "vue";
import { NTag } from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import PaginatedDataTable from "../../components/PaginatedDataTable.vue";
import TableActionGroup, {
  type TableActionItem,
} from "../../components/TableActionGroup.vue";
import type { ThemeLibraryOption, ThemeLibraryStatus } from "./library";
import type { WorkspaceLc, WorkspaceT } from "../workspace/localization";

const props = defineProps<{
  themes: ThemeLibraryOption[];
  status: ThemeLibraryStatus;
  error: string;
  currentUserId: string;
  formThemeIds: string[];
  migrationNoticeVisible: boolean;
  t: WorkspaceT;
  lc: WorkspaceLc;
  themeTypeLabel: (type: string) => string;
  componentLibraryLabel: (libraryId: string) => string;
}>();

const emit = defineEmits<{
  clone: [id: string];
  edit: [id: string];
  remove: [id: string];
  toggleProject: [id: string];
  createNew: [];
  retry: [];
}>();

function canManage(theme: ThemeLibraryOption): boolean {
  return theme.type === "custom" && theme.ownerId === props.currentUserId;
}

const columns = computed<DataTableColumns<ThemeLibraryOption>>(() => [
  {
    title: props.t("themeName"),
    key: "label",
    width: 300,
    render(theme) {
      return h("div", { class: "theme-list-name" }, [
        h("div", { class: "theme-list-swatch-strip", "aria-hidden": "true" }, [
          h("span", { style: { backgroundColor: theme.tokens.accent } }),
          h("span", { style: { backgroundColor: theme.tokens.surface } }),
          h("span", { style: { backgroundColor: theme.tokens.ink } }),
        ]),
        h("strong", props.lc(`theme.${theme.id}.name`, theme.label)),
        h("small", props.lc(`theme.${theme.id}.description`, theme.description)),
      ]);
    },
  },
  {
    title: props.t("themeType"),
    key: "type",
    width: 130,
    render(theme) {
      return h("div", { class: "theme-table-tags" }, [
        h(
          NTag,
          {
            size: "small",
            round: true,
            type: theme.type === "custom" ? "success" : "default",
          },
          { default: () => props.themeTypeLabel(theme.type) }
        ),
        props.formThemeIds.includes(theme.id)
          ? h(
              NTag,
              { size: "small", round: true, type: "primary" },
              { default: () => props.t("selected") }
            )
          : null,
      ]);
    },
  },
  {
    title: props.t("componentLibrary"),
    key: "componentLibraries",
    width: 220,
    render(theme) {
      if (!theme.componentLibraries?.length) return h("span", { class: "muted" }, "-");
      return h(
        "div",
        { class: "theme-table-tags" },
        theme.componentLibraries.map((libraryId) =>
          h(
            NTag,
            { size: "small", round: true, type: "success" },
            { default: () => props.componentLibraryLabel(libraryId) }
          )
        )
      );
    },
  },
  {
    title: props.t("themeTokens"),
    key: "tokens",
    width: 400,
    render(theme) {
      const tokens = [
        [props.t("background"), theme.tokens.bg],
        [props.t("surface"), theme.tokens.surface],
        [props.t("accent"), theme.tokens.accent],
        [props.t("textColor"), theme.tokens.ink],
      ];
      return h(
        "div",
        { class: "theme-token-list" },
        tokens.map(([label, value]) =>
          h("span", { class: "theme-token-chip" }, [
            h("i", { style: { backgroundColor: value } }),
            h("span", `${label} ${value}`),
          ])
        )
      );
    },
  },
  {
    title: props.t("actions"),
    key: "actions",
    width: 240,
    fixed: "right",
    render(theme) {
      const inProject = props.formThemeIds.includes(theme.id);
      const manageable = canManage(theme);
      const actions: TableActionItem[] = [
        {
          key: "toggle-project",
          label: inProject ? props.t("removeFromProject") : props.t("addToProject"),
          type: inProject ? "default" : "primary",
        },
        { key: "clone", label: props.t("cloneThemeAction") },
        {
          key: "edit",
          label: props.t("editThemeAction"),
          disabled: !manageable,
        },
        {
          key: "delete",
          label: props.t("removeTheme"),
          type: "error",
          disabled: !manageable,
          confirm: props.t("confirmDeleteLibraryTheme"),
        },
      ];
      return h(TableActionGroup, {
        actions,
        negativeText: props.t("cancel"),
        onAction: (key: string) => {
          if (key === "toggle-project") emit("toggleProject", theme.id);
          else if (key === "clone") emit("clone", theme.id);
          else if (key === "edit") emit("edit", theme.id);
          else if (key === "delete") emit("remove", theme.id);
        },
      });
    },
  },
]);
</script>

<template>
  <div class="theme-library-panel">
    <p v-if="migrationNoticeVisible" class="theme-library-notice" role="status">
      {{ t("themeMigrationDone") }}
    </p>
    <div v-if="status === 'loading' && !themes.length" class="theme-library-state">
      <span>{{ t("themeLibraryLoading") }}</span>
    </div>
    <div v-else-if="status === 'error' && !themes.length" class="theme-library-state">
      <span>{{ error || t("themeLibraryLoadError") }}</span>
      <button class="ghost-action" type="button" @click="emit('retry')">
        {{ t("retryAction") }}
      </button>
    </div>
    <div v-else-if="!themes.length" class="theme-library-state">
      <span>{{ t("themeLibraryEmpty") }}</span>
      <button class="ghost-action" type="button" @click="emit('createNew')">
        {{ t("createTheme") }}
      </button>
    </div>
    <div v-else class="theme-list-table">
      <PaginatedDataTable
        :columns="columns"
        :data="themes"
        :scroll-x="1200"
        :row-key="(theme: ThemeLibraryOption) => theme.id"
        :item-label="t('items')"
      />
    </div>
  </div>
</template>

<style scoped>
.theme-library-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.theme-library-notice {
  margin: 0;
  padding: 0.625rem 0.875rem;
  border-radius: 0.625rem;
  background: var(--yk-surface-accent, #eef6ff);
  color: var(--yk-text-muted, #475569);
  font-size: 0.875rem;
}

.theme-library-state {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 6rem;
  padding: 1rem;
  color: var(--yk-text-muted, #475569);
}
</style>
