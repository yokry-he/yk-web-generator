<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  NAlert,
  NButton,
  NCheckbox,
  NCheckboxGroup,
  NDataTable,
  NEmpty,
  NInput,
  NPagination,
  NPopover,
  NSelect,
  NSpace,
} from "naive-ui";
import type { DataTableColumns, DataTableRowKey, SelectOption } from "naive-ui";
import { formatResourceTableTotalText } from "./resourceTableSummary";

type TableRow = any;
type SearchPlacement = "inline" | "popover";
type MobileListMode = "primary" | "preview";
type MobilePaginationMode = "load-more" | "prev-next" | "hidden";
type SelectionBehavior = "none" | "explicit" | "always";

interface ColumnControlOption {
  label: string;
  value: string;
  disabled?: boolean;
}

interface SearchColumnOption {
  label: string;
  value: string;
  placeholder?: string;
}

interface MobileFieldOption {
  label: string;
  value: string;
}

const props = withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    columns: DataTableColumns<any>;
    data: TableRow[];
    rowKey: (row: TableRow) => DataTableRowKey;
    columnOptions?: ColumnControlOption[];
    defaultVisibleColumnKeys?: string[];
    searchOptions?: SearchColumnOption[];
    searchPlacement?: SearchPlacement;
    pageSize?: number;
    pageSizes?: number[];
    checkedRowKeys?: DataTableRowKey[];
    loading?: boolean;
    error?: string;
    emptyText?: string;
    clickableRows?: boolean;
    mobileTitleKey?: string;
    mobileSubtitleKey?: string;
    mobileFields?: MobileFieldOption[];
    mobileShowFields?: boolean;
    mobileListMode?: MobileListMode;
    mobilePagination?: MobilePaginationMode;
    mobileSelectionBehavior?: SelectionBehavior;
    maxPreviewRows?: number;
    virtualScrollThreshold?: number;
    virtualScrollMaxHeight?: number;
  }>(),
  {
    subtitle: "",
    pageSize: 8,
    pageSizes: () => [5, 8, 10, 20, 50, 100, 200, 500],
    searchPlacement: "popover",
    columnOptions: () => [],
    defaultVisibleColumnKeys: () => [],
    searchOptions: () => [],
    checkedRowKeys: undefined,
    loading: false,
    error: "",
    emptyText: "暂无数据",
    clickableRows: false,
    mobileTitleKey: "",
    mobileSubtitleKey: "",
    mobileFields: () => [],
    mobileShowFields: false,
    mobileListMode: "primary",
    mobilePagination: "load-more",
    mobileSelectionBehavior: "explicit",
    maxPreviewRows: 5,
    virtualScrollThreshold: 100,
    virtualScrollMaxHeight: 520,
  }
);

const emit = defineEmits<{
  "update:checkedRowKeys": [keys: DataTableRowKey[]];
  "update:checked-row-keys": [keys: DataTableRowKey[]];
  rowClick: [row: TableRow];
}>();

const keyword = ref("");
const searchColumn = ref("");
const visibleColumnKeys = ref<string[]>([]);
const currentPage = ref(1);
const currentPageSize = ref(props.pageSize);
const internalCheckedRowKeys = ref<DataTableRowKey[]>([]);
const mobileSelectionMode = ref(false);
const mobilePreviewExpanded = ref(false);

const normalizedColumnOptions = computed(() => {
  if (props.columnOptions.length) return props.columnOptions;

  return props.columns
    .map((column) => {
      const key = "key" in column ? column.key : undefined;
      const title = "title" in column ? column.title : undefined;
      if (typeof key !== "string" || typeof title !== "string") return null;
      return { label: title, value: key };
    })
    .filter((option): option is ColumnControlOption => Boolean(option));
});

const selectableColumnOptions = computed(() =>
  normalizedColumnOptions.value.map((option) => ({
    label: option.label,
    value: option.value,
    disabled: option.disabled,
  }))
);

const normalizedSearchOptions = computed(() => {
  const explicitOptions = props.searchOptions;
  const explicitByValue = new Map(explicitOptions.map((option) => [option.value, option]));
  const explicitByLabel = new Map(explicitOptions.map((option) => [option.label, option]));
  const matchedExplicitValues = new Set<string>();
  const mergedOptions: SearchColumnOption[] = [];
  const usedValues = new Set<string>();

  normalizedColumnOptions.value.forEach((columnOption) => {
    if (columnOption.value === "actions") return;

    const explicitOption =
      explicitByValue.get(columnOption.value) ?? explicitByLabel.get(columnOption.label);
    const searchOption = explicitOption ?? {
      label: columnOption.label,
      value: columnOption.value,
      placeholder: `搜索${columnOption.label}`,
    };

    if (explicitOption) matchedExplicitValues.add(explicitOption.value);
    if (usedValues.has(searchOption.value)) return;

    mergedOptions.push(searchOption);
    usedValues.add(searchOption.value);
  });

  explicitOptions.forEach((option) => {
    if (matchedExplicitValues.has(option.value) || usedValues.has(option.value)) return;
    mergedOptions.push(option);
    usedValues.add(option.value);
  });

  return mergedOptions;
});
const shouldShowInlineSearch = computed(
  () => props.searchPlacement === "inline" && normalizedSearchOptions.value.length > 0
);
const shouldShowPopoverSearch = computed(
  () => props.searchPlacement === "popover" && normalizedSearchOptions.value.length > 0
);

const searchSelectOptions = computed<SelectOption[]>(() =>
  normalizedSearchOptions.value.map((option) => ({
    label: option.label,
    value: option.value,
  }))
);

watch(
  normalizedColumnOptions,
  (options) => {
    const defaultKeys = props.defaultVisibleColumnKeys.length
      ? props.defaultVisibleColumnKeys
      : options.map((option) => option.value);

    visibleColumnKeys.value = defaultKeys.filter((key) =>
      options.some((option) => option.value === key)
    );
  },
  { immediate: true }
);

watch(
  normalizedSearchOptions,
  (options) => {
    searchColumn.value = options[0]?.value ?? "";
  },
  { immediate: true }
);

watch(
  () => props.pageSize,
  (pageSize) => {
    currentPageSize.value = pageSize;
    currentPage.value = 1;
  }
);

const visibleColumnSet = computed(() => new Set(visibleColumnKeys.value));

const visibleColumns = computed(() =>
  props.columns.filter((column) => {
    if ("type" in column && column.type === "selection") return true;
    const key = "key" in column ? column.key : undefined;
    if (typeof key !== "string") return true;
    const option = normalizedColumnOptions.value.find((item) => item.value === key);
    return option?.disabled || visibleColumnSet.value.has(key);
  })
);

const selectedSearchOption = computed(() =>
  normalizedSearchOptions.value.find((option) => option.value === searchColumn.value)
);

const effectiveCheckedRowKeys = computed(
  () => props.checkedRowKeys ?? internalCheckedRowKeys.value
);

const selectedCount = computed(() => effectiveCheckedRowKeys.value.length);

const searchPlaceholder = computed(
  () => selectedSearchOption.value?.placeholder ?? "输入关键词搜索"
);

const filteredData = computed(() => {
  const trimmedKeyword = keyword.value.trim().toLowerCase();
  if (!trimmedKeyword || !searchColumn.value) return props.data;

  return props.data.filter((row) => {
    const value = row[searchColumn.value];
    const text = Array.isArray(value) ? value.join(" ") : String(value ?? "");
    return text.toLowerCase().includes(trimmedKeyword);
  });
});

const isFiltered = computed(() => Boolean(keyword.value.trim() && searchColumn.value));

const totalText = computed(() => {
  return formatResourceTableTotalText({
    total: props.data.length,
    filteredTotal: filteredData.value.length,
    filtered: isFiltered.value,
  });
});

const pageCount = computed(() =>
  Math.max(1, Math.ceil(filteredData.value.length / currentPageSize.value))
);

const hasPagination = computed(() => filteredData.value.length > currentPageSize.value);

const shouldUseVirtualTable = computed(
  () => filteredData.value.length > props.virtualScrollThreshold
);

const tableMaxHeight = computed(() =>
  shouldUseVirtualTable.value ? props.virtualScrollMaxHeight : undefined
);

const pagedData = computed(() => {
  if (!hasPagination.value) return filteredData.value;
  const start = (currentPage.value - 1) * currentPageSize.value;
  return filteredData.value.slice(start, start + currentPageSize.value);
});

const hasSelectionColumn = computed(() =>
  props.columns.some((column) => "type" in column && column.type === "selection")
);

const mobileCanSelect = computed(
  () => hasSelectionColumn.value && props.mobileSelectionBehavior !== "none"
);

const mobileSelectionVisible = computed(
  () =>
    mobileCanSelect.value &&
    (props.mobileSelectionBehavior === "always" || mobileSelectionMode.value)
);

const showMobileSelectEntry = computed(
  () =>
    mobileCanSelect.value &&
    props.mobileSelectionBehavior === "explicit" &&
    props.mobileListMode === "primary"
);

const shouldShowSettings = computed(
  () => normalizedColumnOptions.value.length > 0 || normalizedSearchOptions.value.length > 0
);

const pageSizeSelectOptions = computed<SelectOption[]>(() =>
  props.pageSizes.map((size) => ({
    label: `${size} / 页`,
    value: size,
  }))
);

const pageRangeText = computed(() => {
  if (!filteredData.value.length) return "0 条";
  const start = (currentPage.value - 1) * currentPageSize.value + 1;
  const end = Math.min(currentPage.value * currentPageSize.value, filteredData.value.length);
  return `${start}-${end} / ${filteredData.value.length} 条`;
});

const mobileFieldOptions = computed(() => {
  if (props.mobileFields.length) return props.mobileFields;
  return normalizedColumnOptions.value
    .filter((option) => !option.disabled)
    .slice(0, 3)
    .map((option) => ({ label: option.label, value: option.value }));
});

const mobileVisibleLimit = computed(() => currentPage.value * currentPageSize.value);

const mobileListData = computed(() => {
  if (props.mobileListMode === "preview" && !mobilePreviewExpanded.value) {
    return filteredData.value.slice(0, props.maxPreviewRows);
  }

  if (props.mobilePagination === "prev-next") return pagedData.value;
  if (props.mobilePagination === "hidden") return filteredData.value;

  return filteredData.value.slice(0, mobileVisibleLimit.value);
});

const mobileHasMore = computed(() => mobileListData.value.length < filteredData.value.length);

const mobileListSummary = computed(() => {
  if (!filteredData.value.length) return "0 条";
  return `已显示 ${mobileListData.value.length} / ${filteredData.value.length} 条`;
});

const mobilePageKeys = computed(() => mobileListData.value.map((row) => props.rowKey(row)));

const isMobilePageAllSelected = computed(
  () =>
    mobilePageKeys.value.length > 0 &&
    mobilePageKeys.value.every((key) => effectiveCheckedRowKeys.value.includes(key))
);

watch(filteredData, () => {
  currentPage.value = 1;
  mobilePreviewExpanded.value = false;
});

watch(pageCount, (nextPageCount) => {
  if (currentPage.value > nextPageCount) currentPage.value = nextPageCount;
});

watch(selectedCount, (count) => {
  if (!count && props.mobileSelectionBehavior === "explicit") {
    mobileSelectionMode.value = false;
  }
});

function updateCheckedRowKeys(keys: DataTableRowKey[]) {
  internalCheckedRowKeys.value = keys;
  emit("update:checkedRowKeys", keys);
  emit("update:checked-row-keys", keys);
}

function updatePageSize(pageSize: number) {
  currentPageSize.value = pageSize;
  currentPage.value = 1;
}

function clearSelection() {
  updateCheckedRowKeys([]);
  mobileSelectionMode.value = false;
}

function toggleMobileSelectionMode() {
  mobileSelectionMode.value = !mobileSelectionMode.value;
  if (!mobileSelectionMode.value) updateCheckedRowKeys([]);
}

function toggleMobilePageSelection() {
  if (isMobilePageAllSelected.value) {
    updateCheckedRowKeys(
      effectiveCheckedRowKeys.value.filter((key) => !mobilePageKeys.value.includes(key))
    );
    return;
  }

  updateCheckedRowKeys(Array.from(new Set([...effectiveCheckedRowKeys.value, ...mobilePageKeys.value])));
}

function resolveRowValue(row: TableRow, key: string) {
  const value = row[key];
  if (Array.isArray(value)) return value.join("、");
  return String(value ?? "-");
}

function resolveMobileTitle(row: TableRow) {
  const key = props.mobileTitleKey || normalizedColumnOptions.value[0]?.value || "id";
  return resolveRowValue(row, key);
}

function resolveMobileSubtitle(row: TableRow) {
  if (!props.mobileSubtitleKey) return "";
  return resolveRowValue(row, props.mobileSubtitleKey);
}

function isRowSelected(row: TableRow) {
  return effectiveCheckedRowKeys.value.includes(props.rowKey(row));
}

function updateMobileRowSelection(row: TableRow, checked: boolean) {
  const rowKey = props.rowKey(row);
  const nextKeys = checked
    ? Array.from(new Set([...effectiveCheckedRowKeys.value, rowKey]))
    : effectiveCheckedRowKeys.value.filter((key) => key !== rowKey);
  updateCheckedRowKeys(nextKeys);
}

function handleMobileItemClick(row: TableRow) {
  if (mobileSelectionVisible.value) {
    updateMobileRowSelection(row, !isRowSelected(row));
    return;
  }

  if (props.clickableRows) emit("rowClick", row);
}

function rowProps(row: TableRow) {
  return {
    class: props.clickableRows ? "resource-table-row-clickable" : "",
    onClick: (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("button, input, textarea, select, a, .n-checkbox, .n-select")) {
        return;
      }
      if (props.clickableRows) emit("rowClick", row);
    },
  };
}
</script>

<template>
  <article
    class="panel-card resource-table"
    :data-mobile-mode="mobileListMode"
    :data-selection-mode="mobileSelectionVisible"
  >
    <header class="section-header section-header-row resource-table-heading">
      <div>
        <h2>{{ title }}</h2>
        <p v-if="subtitle">{{ subtitle }}</p>
      </div>
      <div class="resource-table-header-actions">
        <slot name="actions" />
        <NButton
          v-if="showMobileSelectEntry"
          secondary
          class="resource-table-mobile-select-entry"
          @click="toggleMobileSelectionMode"
        >
          {{ mobileSelectionMode ? "取消选择" : "选择" }}
        </NButton>
        <NPopover
          v-if="shouldShowSettings"
          trigger="click"
          placement="bottom-end"
        >
          <template #trigger>
            <NButton
              secondary
              circle
              class="resource-table-settings-button"
              aria-label="列表设置"
              title="列表设置"
            >
              <svg
                class="resource-table-settings-icon"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </NButton>
          </template>
          <div class="resource-table-popover-panel">
            <section
              v-if="shouldShowPopoverSearch"
              class="resource-table-popover-section"
            >
              <strong>按列搜索</strong>
              <div class="resource-table-search resource-table-popover-search">
                <NSelect
                  v-model:value="searchColumn"
                  :options="searchSelectOptions"
                  class="resource-table-search__select"
                />
                <NInput
                  v-model:value="keyword"
                  :placeholder="searchPlaceholder"
                  clearable
                />
              </div>
            </section>

            <section class="resource-table-popover-section">
              <strong>显示列</strong>
              <NCheckboxGroup v-model:value="visibleColumnKeys">
                <NSpace vertical>
                  <NCheckbox
                    v-for="option in selectableColumnOptions"
                    :key="option.value"
                    :value="option.value"
                    :disabled="option.disabled"
                  >
                    {{ option.label }}
                  </NCheckbox>
                </NSpace>
              </NCheckboxGroup>
            </section>
          </div>
        </NPopover>
      </div>
    </header>

    <div
      v-if="shouldShowInlineSearch"
      class="resource-table-toolbar"
      :data-search-placement="searchPlacement"
    >
      <div class="resource-table-search">
        <NSelect
          v-model:value="searchColumn"
          :options="searchSelectOptions"
          class="resource-table-search__select"
        />
        <NInput
          v-model:value="keyword"
          :placeholder="searchPlaceholder"
          clearable
        />
      </div>
    </div>

    <div v-if="$slots['toolbar-extra']" class="resource-table-toolbar-extra">
      <slot name="toolbar-extra" />
    </div>

    <slot name="after-toolbar" />

    <div class="resource-table-summary" aria-live="polite">
      <span>{{ totalText }}</span>
    </div>

    <NAlert
      v-if="error"
      type="error"
      class="resource-table-alert"
      :show-icon="false"
    >
      {{ error }}
    </NAlert>

    <div v-if="selectedCount" class="batch-strip resource-table-batch-strip">
      <span>已选择 {{ selectedCount }} 项</span>
      <NSpace>
        <slot
          name="batch-actions"
          :selected-row-keys="effectiveCheckedRowKeys"
          :selected-count="selectedCount"
        />
      </NSpace>
    </div>

    <NDataTable
      :checked-row-keys="effectiveCheckedRowKeys"
      :columns="visibleColumns"
      :data="pagedData"
      :bordered="false"
      :single-line="false"
      :row-key="rowKey"
      :pagination="false"
      :loading="loading"
      :row-props="rowProps"
      :virtual-scroll="shouldUseVirtualTable"
      :virtual-scroll-header="shouldUseVirtualTable"
      :max-height="tableMaxHeight"
      @update:checked-row-keys="updateCheckedRowKeys"
      class="admin-data-table"
      :class="{ 'admin-data-table--virtual': shouldUseVirtualTable }"
    >
      <template #empty>
        <NEmpty :description="emptyText" />
      </template>
    </NDataTable>

    <div v-if="!loading && !error" class="mobile-resource-list">
      <NEmpty
        v-if="!mobileListData.length"
        :description="emptyText"
        class="mobile-resource-empty"
      />

      <article
        v-for="row in mobileListData"
        :key="rowKey(row)"
        class="mobile-resource-item"
        role="button"
        tabindex="0"
        :data-clickable="clickableRows || mobileSelectionVisible"
        :data-selected="isRowSelected(row)"
        @click="handleMobileItemClick(row)"
        @keydown.enter.prevent="handleMobileItemClick(row)"
        @keydown.space.prevent="handleMobileItemClick(row)"
      >
        <span
          v-if="mobileSelectionVisible"
          class="mobile-resource-check"
          :data-selected="isRowSelected(row)"
          aria-hidden="true"
        />
        <span class="mobile-resource-body">
          <span class="mobile-resource-main">
            <strong>{{ resolveMobileTitle(row) }}</strong>
            <small v-if="resolveMobileSubtitle(row)">{{ resolveMobileSubtitle(row) }}</small>
          </span>
          <span v-if="mobileShowFields && mobileFieldOptions.length" class="mobile-resource-fields">
            <span
              v-for="field in mobileFieldOptions"
              :key="field.value"
            >
              <small>{{ field.label }}</small>
              <strong>{{ resolveRowValue(row, field.value) }}</strong>
            </span>
          </span>
        </span>
        <span
          v-if="!mobileSelectionVisible"
          class="mobile-resource-actions"
          @click.stop
          @keydown.stop
        >
          <slot
            name="mobile-card-actions"
            :row="row"
          >
            <NButton
              v-if="clickableRows"
              size="small"
              secondary
              @click.stop="emit('rowClick', row)"
            >
              查看
            </NButton>
          </slot>
        </span>
      </article>

      <div
        v-if="mobileListMode === 'preview' && mobileHasMore && !mobilePreviewExpanded"
        class="mobile-resource-preview-footer"
      >
        <span>{{ mobileListSummary }}</span>
        <NButton size="small" secondary @click="mobilePreviewExpanded = true">
          查看全部
        </NButton>
      </div>
    </div>

    <div v-if="hasPagination" class="resource-table-pagination">
      <div class="resource-table-pagination__desktop">
        <NPagination
          v-model:page="currentPage"
          :page-size="currentPageSize"
          :item-count="filteredData.length"
          :page-sizes="pageSizes"
          show-size-picker
          @update:page-size="updatePageSize"
        />
      </div>

      <div
        v-if="mobileListMode === 'primary' && mobilePagination === 'prev-next'"
        class="resource-table-pagination__mobile resource-table-pagination__mobile--prev-next"
      >
        <NButton
          secondary
          :disabled="currentPage <= 1"
          @click="currentPage -= 1"
        >
          上一页
        </NButton>
        <div>
          <strong>第 {{ currentPage }} / {{ pageCount }} 页</strong>
          <small>{{ pageRangeText }}</small>
        </div>
        <NButton
          secondary
          :disabled="currentPage >= pageCount"
          @click="currentPage += 1"
        >
          下一页
        </NButton>
        <NSelect
          :value="currentPageSize"
          :options="pageSizeSelectOptions"
          class="resource-table-page-size"
          @update:value="(value) => updatePageSize(Number(value))"
        />
      </div>

      <div
        v-else-if="mobileListMode === 'primary' && mobilePagination === 'load-more'"
        class="resource-table-pagination__mobile resource-table-pagination__mobile--load-more"
      >
        <span>{{ mobileListSummary }}</span>
        <NButton
          v-if="mobileHasMore"
          secondary
          block
          @click="currentPage += 1"
        >
          加载更多
        </NButton>
      </div>
    </div>

    <div
      v-if="selectedCount && mobileSelectionVisible"
      class="mobile-bulk-action-bar"
    >
      <div>
        <strong>已选 {{ selectedCount }} 项</strong>
        <small>{{ mobileListSummary }}</small>
      </div>
      <NButton size="small" quaternary @click="toggleMobilePageSelection">
        {{ isMobilePageAllSelected ? "取消本页" : "全选本页" }}
      </NButton>
      <NButton size="small" quaternary @click="clearSelection">取消</NButton>
      <slot
        name="batch-actions"
        :selected-row-keys="effectiveCheckedRowKeys"
        :selected-count="selectedCount"
      />
    </div>
  </article>
</template>
