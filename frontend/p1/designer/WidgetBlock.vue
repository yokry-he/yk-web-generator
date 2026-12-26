<script setup lang="ts">
import { computed, inject, ref, shallowRef, toRaw, watch } from 'vue'
import { NButton, NConfigProvider, NInput, NTable, type TableProps } from 'naive-ui'
import {
  IconDown,
  IconImage,
  IconLeft,
  IconRight,
  IconSortAscending,
  IconSortDescending,
  IconSearch,
  IconRefresh,
} from '@arco-design/web-vue/es/icon'
import type { WidgetConfig } from './model'
import { assetUrl } from './canvasStyle'
import { useSiteLocale } from './presentation'
import { useWidgetFocus } from './useWidgetFocus'
import { liveSite } from './visitor'
import { feedParentsKey, subscribeFeeds } from './interaction'
import { projectControls, projectSurfaceKey } from './designSystem'

const props = defineProps<{ config: WidgetConfig; assets: Record<string, string>; preview: boolean }>()
const { locale, t } = useSiteLocale()
const id = 'widget-' + crypto.randomUUID()
const focus = useWidgetFocus()
const previewIndex = ref(0)
const live = !!inject(liveSite, null)
const surface = inject(projectSurfaceKey, null)
const controlTheme = computed(() => projectControls(surface?.value))
const remote = shallowRef<WidgetConfig['items']>()
const items = computed(() => remote.value ?? props.config.items)
const loading = ref(false)
const revision = ref(0)
// 预览和关联实例即使复用源配置，也只读取各自的运行状态。
const editing = computed(() => !props.preview && focus?.config.value === toRaw(props.config))
const active = computed(() => {
  if (props.preview) return previewIndex.value
  return editing.value && focus ? Math.min(focus.index.value, items.value.length - 1) : 0
})
const current = computed(() => items.value[active.value])
const maximum = computed(() => Math.max(1, ...items.value.map((item) => Number(item.value))))
const src = computed(() => assetUrl(props.assets, current.value?.asset))
const broken = ref(false)
const query = ref('')
const order = ref(0)
const page = ref(1)
const fields = computed(() => props.config.dataset)
if (live) {
  const parents = inject(feedParentsKey, [])
  watch(() => fields.value?.feed, (feed, _, cleanup) => {
    if (feed) cleanup(subscribeFeeds(parents, () => { revision.value++ }))
  }, { immediate: true })
}
// 只有交付站点读取同源公开数据。切页或销毁实例时取消订阅，过期响应不回写。
if (live) watch([fields, revision], async ([data], previous, cleanup) => {
  if (previous[0] !== data) remote.value = undefined
  if (!data?.feed) {
    loading.value = false
    return
  }
  const ctrl = new AbortController()
  cleanup(() => ctrl.abort())
  loading.value = true
  try {
    const { feedRows } = await import('./feedRows')
    if (ctrl.signal.aborted) return
    const rows = await feedRows(data, props.config.kind, ctrl.signal)
    if (!ctrl.signal.aborted) remote.value = rows
  } catch {
    // 后端和列格式错误统一回退为已发布快照，不显示内部响应。
    if (!ctrl.signal.aborted) remote.value = undefined
  } finally {
    if (!ctrl.signal.aborted) loading.value = false
  }
}, { immediate: true })
const matches = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  const rows = term
    ? items.value.filter(
        ({ label, value }) => label.toLocaleLowerCase().includes(term) || value.toLocaleLowerCase().includes(term),
      )
    : items.value
  if (!order.value) return rows
  const compare = new Intl.Collator('zh-CN', { numeric: true }).compare
  return rows.slice().sort((a, b) => order.value * compare(a.value, b.value))
})
const perPage = computed(() => fields.value?.pageSize ?? 12)
const maxPage = computed(() => Math.max(1, Math.ceil(matches.value.length / perPage.value)))
const currentPage = computed(() =>
  props.preview ? Math.min(page.value, maxPage.value) : Math.floor(active.value / perPage.value) + 1,
)
const offset = computed(() => (currentPage.value - 1) * perPage.value)
const visible = computed(() => matches.value.slice(offset.value, offset.value + perPage.value))
const sortLabel = computed(() =>
  order.value === 0
    ? t('按数值升序', '依數值遞增排序', 'Sort by value, ascending')
    : order.value > 0
      ? t('按数值降序', '依數值遞減排序', 'Sort by value, descending')
      : t('恢复原始顺序', '還原原始順序', 'Restore original order'),
)
const sortText = computed(() =>
  order.value === 0
    ? t('排序', '排序', 'Sort')
    : order.value > 0
      ? t('升序', '遞增', 'Ascending')
      : t('降序', '遞減', 'Descending'),
)
function slideLabel(step: number) {
  return step === -1 ? t('上一张', '上一張', 'Previous slide') : t('下一张', '下一張', 'Next slide')
}
watch([query, order], () => {
  page.value = 1
})

watch([() => props.preview, () => props.config], () => {
  previewIndex.value = 0
  query.value = ''
  order.value = 0
  page.value = 1
})
watch(src, () => {
  broken.value = false
})

function activate(index: number) {
  if (!props.preview) return
  const count = items.value.length
  if (props.config.kind === 'accordion' && active.value === index) previewIndex.value = -1
  else previewIndex.value = (index + count) % count
}

// 问答只移动焦点；页签跟随焦点激活，轮播则保留翻页按钮焦点。
function onKey(event: KeyboardEvent, index: number) {
  if (!props.preview || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  const { kind } = props.config
  const count = items.value.length
  const vertical = kind === 'accordion'
  let to: number
  if (event.key === 'Home') to = 0
  else if (event.key === 'End') to = count - 1
  else if (event.key === (vertical ? 'ArrowDown' : 'ArrowRight')) to = (index + 1) % count
  else if (event.key === (vertical ? 'ArrowUp' : 'ArrowLeft')) to = (index + count - 1) % count
  else return
  event.preventDefault()
  if (!vertical) activate(to)
  if (kind !== 'carousel') document.getElementById(id + '-trigger-' + to)?.focus()
}

const tableTheme: TableProps['themeOverrides'] = {
  thColor: 'var(--widget-tint)',
  tdColor: 'transparent',
  borderColor: 'var(--widget-line)',
  thTextColor: 'currentColor',
  tdTextColor: 'currentColor',
  thFontWeight: '600',
  tdPaddingMedium: '12px',
  thPaddingMedium: '12px',
  fontSizeMedium: 'inherit',
}
</script>

<template>
  <NConfigProvider abstract :theme="null" :theme-overrides="controlTheme">
    <div class="widget-block" :lang="locale" :inert="!preview">
      <div v-if="fields?.feed && live" class="dataset-feed" role="status">
        <span>{{ loading ? t('更新中', '更新中', 'Updating') : remote
          ? t('公开数据', '公開資料', 'Public data')
          : t('更新失败，显示发布快照', '更新失敗，顯示發佈快照', 'Update failed. Showing saved data.') }}</span>
        <NButton size="small" quaternary :loading="loading" :disabled="loading"
          :aria-label="t('刷新数据', '重新整理資料', 'Refresh data')" @click="revision++">
          <template #icon><IconRefresh /></template>
        </NButton>
      </div>
      <div v-if="fields && (fields.searchable || fields.sortable)" class="dataset-controls">
        <NInput
          v-if="fields.searchable"
          v-model:value="query"
          clearable
          size="small"
          :input-props="{ 'aria-label': t('筛选数据', '篩選資料', 'Filter data') }"
          :placeholder="t('搜索', '搜尋', 'Search ') + fields.label + t('或', '或', ' or ') + fields.value"
        >
          <template #prefix><IconSearch aria-hidden="true" /></template>
        </NInput>
        <NButton
          v-if="fields.sortable"
          size="small"
          class="dataset-order"
          :aria-label="sortLabel"
          :title="sortLabel"
          @click="order = order === 0 ? 1 : order > 0 ? -1 : 0"
        >
          <template #icon><IconSortDescending v-if="order < 0" /><IconSortAscending v-else /></template>
          {{ sortText }}
        </NButton>
      </div>
      <template v-if="config.kind === 'tabs'">
        <div class="widget-tabs" role="tablist" :aria-label="t('选项卡', '分頁標籤', 'Tabs')">
          <NButton
            v-for="(item, index) in items"
            :id="id + '-trigger-' + index"
            :key="index"
            text
            native-focus-behavior
            class="widget-trigger widget-tab"
            role="tab"
            :aria-selected="active === index"
            :aria-controls="id + '-panel-' + index"
            :tabindex="active === index ? 0 : -1"
            @click="activate(index)"
            @keydown="onKey($event, index)"
          >
            <span class="widget-label">{{ item.label }}</span>
          </NButton>
        </div>
        <div
          v-for="(item, index) in items"
          v-show="active === index"
          :id="id + '-panel-' + index"
          :key="index"
          class="widget-panel widget-copy"
          role="tabpanel"
          :aria-labelledby="id + '-trigger-' + index"
          tabindex="0"
        >
          {{ item.value }}
        </div>
      </template>

      <template v-else-if="config.kind === 'accordion'">
        <div v-for="(item, index) in items" :key="index" class="widget-faq">
          <div role="heading" aria-level="3">
            <NButton
              :id="id + '-trigger-' + index"
              text
              native-focus-behavior
              class="widget-trigger widget-question"
              :aria-expanded="active === index"
              :aria-controls="id + '-panel-' + index"
              @click="activate(index)"
              @keydown="onKey($event, index)"
            >
              <span class="widget-label">{{ item.label }}</span>
              <IconDown class="widget-icon widget-chevron" aria-hidden="true" />
            </NButton>
          </div>
          <div
            v-show="active === index"
            :id="id + '-panel-' + index"
            role="region"
            :aria-labelledby="id + '-trigger-' + index"
            class="widget-answer widget-copy"
          >
            {{ item.value }}
          </div>
        </div>
      </template>

      <div
        v-else-if="config.kind === 'carousel' && current"
        class="widget-carousel"
        role="group"
        :aria-roledescription="t('轮播', '輪播', 'carousel')"
        :aria-label="t('图片轮播', '圖片輪播', 'Image carousel')"
        @keydown="onKey($event, active)"
      >
        <div class="widget-frame">
          <img
            v-if="src && !broken"
            :key="src"
            class="widget-photo"
            :src="src"
            :alt="current.label"
            :draggable="false"
            decoding="async"
            @error="broken = true"
          />
          <div v-else class="widget-placeholder" role="img" :aria-label="current.label">
            <IconImage class="widget-icon" aria-hidden="true" />
            {{ broken ? t('图片加载失败', '圖片載入失敗', 'Image failed to load') : t('暂无图片', '暫無圖片', 'No image') }}
          </div>
        </div>
        <div class="widget-caption" aria-live="polite" aria-atomic="true">
          <strong class="widget-label">{{ current.label }}</strong>
          <span class="widget-index">{{ active + 1 }} / {{ items.length }}</span>
          <div v-if="current.value" class="widget-description widget-copy">{{ current.value }}</div>
        </div>
        <div v-if="items.length > 1" class="widget-arrows">
          <NButton
            v-for="step in [-1, 1] as const"
            :key="step"
            text
            native-focus-behavior
            class="widget-trigger widget-arrow"
            :aria-label="slideLabel(step)"
            :title="slideLabel(step)"
            @click="activate(active + step)"
          >
            <component :is="step === -1 ? IconLeft : IconRight" class="widget-icon" aria-hidden="true" />
          </NButton>
        </div>
      </div>

      <div v-else-if="fields && !matches.length" role="status" class="dataset-empty">
        {{ remote?.length === 0 ? t('暂无数据', '暫無資料', 'No data yet') : t('没有匹配的数据', '沒有符合的資料', 'No matching data') }}
      </div>
      <NTable
        v-else-if="config.kind === 'table'"
        class="widget-table"
        :aria-label="t('表格', '表格', 'Table')"
        :theme-overrides="tableTheme"
      >
        <colgroup>
          <col class="widget-key" />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" class="widget-copy">{{ fields?.label ?? t('项目', '項目', 'Item') }}</th>
            <th
              scope="col"
              class="widget-copy"
              :aria-sort="
                fields?.sortable ? (order === 0 ? 'none' : order > 0 ? 'ascending' : 'descending') : undefined
              "
            >
              {{ fields?.value ?? t('内容', '內容', 'Content') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(item, index) in visible"
            :key="index"
            :class="{ 'widget-current': editing && active === offset + index }"
          >
            <th scope="row" class="widget-row-label widget-copy">{{ item.label }}</th>
            <td class="widget-copy">{{ item.value }}</td>
          </tr>
        </tbody>
      </NTable>

      <ul
        v-else-if="config.kind === 'chart'"
        class="widget-chart"
        role="list"
        :aria-label="t('条形图', '長條圖', 'Bar chart')"
      >
        <li
          v-for="(item, index) in visible"
          :key="index"
          class="widget-row"
          :class="{ 'widget-current': editing && active === offset + index }"
        >
          <span class="widget-label">{{ item.label }}</span>
          <span class="widget-track" aria-hidden="true">
            <span class="widget-bar" :style="{ width: (Number(item.value) / maximum) * 100 + '%' }" />
          </span>
          <strong class="widget-number">{{ item.value }}</strong>
        </li>
      </ul>
      <div v-if="fields && matches.length" class="dataset-pager">
        <span role="status">
          {{ matches.length }} {{ t('条', '筆', matches.length === 1 ? 'result' : 'results') }} · {{ currentPage }} / {{ maxPage }}
        </span>
        <template v-if="maxPage > 1">
          <NButton
            quaternary
            size="small"
            :disabled="currentPage <= 1"
            :aria-label="t('上一页', '上一頁', 'Previous page')"
            @click="page--"
          >
            <template #icon><IconLeft /></template>
          </NButton>
          <NButton
            quaternary
            size="small"
            :disabled="currentPage >= maxPage"
            :aria-label="t('下一页', '下一頁', 'Next page')"
            @click="page++"
          >
            <template #icon><IconRight /></template>
          </NButton>
        </template>
      </div>
    </div>
  </NConfigProvider>
</template>

<style scoped>
.dataset-feed { display: flex; gap: 8px; align-items: center; justify-content: flex-end; font-size: 13px; }
.dataset-controls,
.dataset-pager {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dataset-controls {
  margin-bottom: 12px;
}
.dataset-order {
  flex: none;
}
.dataset-pager {
  margin-top: 8px;
  justify-content: flex-end;
  flex-wrap: wrap;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.dataset-empty {
  padding: 22px 8px;
  text-align: center;
  background: var(--widget-tint);
}
@container widget (max-width:220px) {
  .dataset-controls {
    flex-wrap: wrap;
  }
}
.widget-block {
  /* 正文仍继承节点文字色，只有组件内部的底纹和边线使用项目默认色。 */
  --widget-line: var(--yk-theme-line, color-mix(in srgb, currentColor 17%, transparent));
  --widget-tint: color-mix(in srgb, var(--yk-theme-primary, currentColor) 6%, var(--yk-theme-surface, transparent));
  container: widget / inline-size;
  /* 容器查询会忽略内容固有宽度，居中排列的 Flex 子项不应因此缩到标题宽度。 */
  contain-intrinsic-inline-size: 720px;
  min-width: 0;
  font-size: 15px;
  font-weight: 400;
  line-height: 1.6;
  text-align: start;
  overflow-wrap: anywhere;
}
.widget-block[inert] {
  pointer-events: none;
}
.widget-trigger {
  min-height: 44px;
  max-width: 100%;
  box-sizing: border-box;
  font: inherit;
  font-weight: 600;
  color: inherit;
  white-space: normal;
}
.widget-trigger:hover {
  color: inherit;
  background: var(--widget-tint);
}
.widget-trigger:focus-visible,
.widget-panel:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -3px;
}
.widget-label,
.widget-copy {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.widget-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  border-bottom: 1px solid var(--widget-line);
}
.widget-tab {
  padding: 8px 14px;
  border-radius: var(--yk-theme-radius, 6px) var(--yk-theme-radius, 6px) 0 0;
}
.widget-tab[aria-selected='true'] {
  background: var(--widget-tint);
  box-shadow: inset 0 -3px var(--yk-theme-primary, currentColor);
}
.widget-panel {
  padding: 16px 12px;
}
.widget-faq {
  border-bottom: 1px solid var(--widget-line);
}
.widget-question {
  position: relative;
  justify-content: flex-start;
  text-align: start;
  width: 100%;
  padding: 12px 34px 12px 6px;
}
.widget-icon {
  flex: none;
  width: 18px;
  height: 18px;
}
.widget-chevron {
  position: absolute;
  right: 8px;
}
.widget-question[aria-expanded='true'] .widget-chevron {
  transform: rotate(180deg);
}
.widget-answer {
  padding: 0 6px 16px;
}
.widget-carousel {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 12px 16px;
}
.widget-frame {
  grid-column: 1 / -1;
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 2;
  max-height: 440px;
  min-height: 112px;
  border-radius: var(--yk-theme-radius, 8px);
  overflow: hidden;
  background: var(--widget-tint);
}
.widget-photo {
  contain: size;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: cover;
}
.widget-placeholder,
.widget-arrows {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.widget-caption {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 4px 12px;
}
.widget-index,
.widget-number {
  font-variant-numeric: tabular-nums;
}
.widget-index {
  color: var(--yk-theme-muted, inherit);
  font-size: 13px;
}
.widget-description {
  grid-column: 1 / -1;
}
.widget-arrow {
  flex: none;
  width: 44px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px var(--widget-line);
}
.widget-table {
  table-layout: fixed;
  width: 100%;
}
.widget-key {
  width: 36%;
}
.widget-table .widget-row-label {
  background: transparent;
}
.widget-current {
  background: var(--widget-tint);
  outline: 1px solid currentColor;
  outline-offset: -1px;
}
.widget-chart {
  display: grid;
  gap: 16px;
  margin: 0;
  padding: 8px 0;
  list-style: none;
}
.widget-row {
  display: grid;
  grid-template-columns: minmax(0, 25%) minmax(0, 1fr) 8ch;
  gap: 12px;
  align-items: center;
}
.widget-track,
.widget-bar {
  display: block;
  height: 12px;
  border-radius: var(--yk-theme-radius, 4px);
  background: var(--widget-tint);
}
.widget-bar {
  background: var(--yk-theme-primary, color-mix(in srgb, currentColor 45%, #268bce));
}
.widget-number {
  text-align: end;
}
@container widget (max-width: 380px) {
  .widget-row,
  .widget-caption {
    grid-template-columns: minmax(0, 1fr) minmax(0, auto);
    gap: 6px 12px;
  }
  .widget-track {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .widget-carousel {
    grid-template-columns: minmax(0, 1fr);
  }
  .widget-tab {
    padding-inline: 9px;
  }
}
</style>
