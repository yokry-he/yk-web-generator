<script setup lang="ts">
import { computed, defineAsyncComponent, inject, nextTick, ref, shallowRef, watch } from 'vue'
import { NButton, NCheckbox, NInput, NModal, NSelect } from 'naive-ui'
import { IconLocation, IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { DesignDoc, DesignNode } from './model'
import { instanceOverrides, overrideCount, type OverrideRow } from './instanceOverrides'
import { overrideGroup, overrideGroups, planInstanceReset } from './instanceStateReset'
import { systemEditorKey } from './systemEditor'

const InstanceOverridesPreview = defineAsyncComponent(() => import('./InstanceOverridesPreview.vue'))

const props = defineProps<{ doc: DesignDoc; node: DesignNode; source: DesignNode; locked: boolean; owner?: string }>()
const emit = defineEmits<{ locate: [id: string] }>()
const editor = inject(systemEditorKey, null)
const readOnly = computed(() => !editor || props.locked || !!props.node.locked || editor.locked.value)
const count = computed(() => overrideCount(props.node))
const rows = computed(() => instanceOverrides(props.doc, props.source, props.node))
const search = ref('')
const group = ref('')
const groups = computed(() => {
  const options = [{ value: '', label: '全部覆盖 · ' + rows.value.length }]
  for (const [value, title] of Object.entries(overrideGroups)) {
    const size = rows.value.filter((row) => overrideGroup(row) === value).length
    if (size) options.push({ value, label: title + ' · ' + size })
  }
  return options
})
const matches = computed(() => {
  const term = search.value.trim().toLowerCase()
  return rows.value.filter((row) => (!group.value || group.value === overrideGroup(row)) &&
    (!term || [row.label, row.current, row.restored].some((text) => text.toLowerCase().includes(term))))
})
const checked = ref<string[]>([])
const review = shallowRef<ReturnType<typeof planInstanceReset>>()
const expanded = ref(false)
watch([group, search, readOnly, expanded, () => props.doc, () => props.node, () => props.source], () => {
  checked.value = []
  review.value = undefined
})
watch(() => props.node.id, clearFilter)
watch(count, (size) => { if (!size) clearFilter() })
watch(() => expanded.value && group.value ? groups.value : undefined, (options) => {
  if (options && !options.some((option) => option.value === group.value)) group.value = ''
})
function clearFilter() {
  search.value = ''
  group.value = ''
}
function check(key: string, enabled: boolean) {
  if (readOnly.value) return
  checked.value = enabled ? [...checked.value, key] : checked.value.filter((item) => item !== key)
}
function prepare(keys: string[]) {
  if (readOnly.value || !expanded.value || review.value) return
  const visible = new Set(matches.value.map((row) => row.key))
  if (!keys.every((key) => visible.has(key))) return
  review.value = planInstanceReset(props.doc, props.source, props.node, keys)
}
async function confirm() {
  if (!editor || readOnly.value || !review.value) return
  if (!editor.execute({ type: 'patch', id: props.node.id, patch: review.value.patch })) return
  review.value = undefined
  checked.value = []
  clearFilter()
  await nextTick()
  summary.value?.focus()
}
const summary = ref<HTMLElement>()
const list = ref<HTMLElement>()
async function reset(row: OverrideRow, index: number) {
  if (!editor || readOnly.value || !matches.value.includes(row)) return
  if (props.owner) return prepare([row.key])
  if (!editor.execute({ type: 'patch', id: props.node.id, patch: row.reset() })) return
  // 被移除的按钮不再接收焦点，键盘操作从相邻项继续。
  await nextTick()
  const buttons = list.value?.querySelectorAll<HTMLElement>('.diff-reset')
  const next = buttons?.[index] ?? buttons?.[index - 1] ?? summary.value
  next?.focus()
}
</script>

<template>
  <details class="diff-panel" @toggle="expanded = ($event.target as HTMLDetailsElement).open">
    <summary ref="summary" class="diff-summary">覆盖差异 · {{ count }} 项</summary>
    <template v-if="expanded">
      <div v-if="!count" class="diff-empty" role="status">全部跟随源组件</div>
      <div v-else class="diff-filter">
        <NInput
          v-model:value="search" size="small" clearable placeholder="搜索字段、当前值或还原值"
          :input-props="{ 'aria-label': '搜索覆盖差异' }"
        />
        <NSelect
          v-model:value="group" size="small" aria-label="筛选覆盖类型" :options="groups"
          :node-props="option => ({ role: 'option', 'aria-selected': option.value === group })"
        />
        <div v-if="!matches.length" class="diff-title">
          <span class="diff-label" role="status">无匹配覆盖</span>
          <NButton text type="primary" size="small" @click="clearFilter">清除筛选</NButton>
        </div>
        <div v-else class="diff-title">
          <NCheckbox
            class="diff-label" size="small" :disabled="readOnly" :checked="checked.length === matches.length"
            :indeterminate="checked.length > 0 && checked.length < matches.length"
            @update:checked="checked = $event ? matches.map(item => item.key) : []"
          >全选 {{ matches.length }} 项</NCheckbox>
          <NButton
            size="small" secondary type="primary" aria-haspopup="dialog" :disabled="readOnly || !checked.length"
            @click="prepare(checked)"
          >还原所选（{{ checked.length }}）</NButton>
        </div>
      </div>
      <div v-if="matches.length" ref="list" class="diff-list" role="list" aria-label="实例覆盖差异">
        <div v-for="(row, index) in matches" :key="row.key" class="diff-row" role="listitem">
          <div class="diff-title">
            <NCheckbox
              class="diff-label" size="small" :checked="checked.includes(row.key)" :disabled="readOnly"
              :aria-label="'选择覆盖：' + row.label" @update:checked="check(row.key, $event)"
            >{{ row.label }}</NCheckbox>
            <Tool
              v-if="row.targetId !== source.id" :label="'定位源子层：' + row.label"
              @click="emit('locate', row.targetId)"
            ><IconLocation /></Tool>
            <Tool
              class="diff-reset" :label="'还原：' + row.label" :disabled="readOnly"
              native-focus-behavior @click="reset(row, index)"
            ><IconUndo /></Tool>
          </div>
          <div class="diff-value">当前：{{ row.current }}</div>
          <div class="diff-value diff-after">还原后：{{ row.restored }}</div>
        </div>
      </div>
      <NModal
        :show="!!review" preset="card" size="small" title="确认还原覆盖" aria-label="确认还原覆盖"
        style="width: min(540px, 94%)" :closable="false" @update:show="!$event && (review = undefined)"
      >
        <div v-if="review" class="diff-review">
          <div v-if="owner" class="diff-owner">{{ owner }}</div>
          <div class="diff-empty">还原 {{ review.rows.length }} 项，保留 {{ count - review.rows.length }} 项</div>
          <InstanceOverridesPreview :doc="doc" :source="source" :node="node" :patch="review.patch" />
          <div v-for="row in review.rows" :key="row.key" class="diff-row">
            <strong class="diff-label">{{ row.label }}</strong>
            <div class="diff-value">当前：{{ row.current }}</div>
            <div class="diff-value diff-after">还原后：{{ row.restored }}</div>
          </div>
        </div>
        <template #footer>
          <div class="diff-actions">
            <NButton @click="review = undefined">取消</NButton>
            <NButton type="primary" :disabled="readOnly || !review" @click="confirm">确认还原</NButton>
          </div>
        </template>
      </NModal>
    </template>
  </details>
</template>

<style scoped>
.diff-panel {
  min-width: 0;
  border-block: 1px solid var(--line);
}
.diff-summary {
  padding-block: 8px;
  font-weight: 600;
  cursor: pointer;
}
.diff-summary:focus-visible {
  outline: 2px solid var(--accent);
}
.diff-filter {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  padding-bottom: 6px;
}
.diff-review {
  max-height: max(140px, calc(100dvh - 170px));
  overflow: auto;
  font-size: 13px;
}
.diff-owner {
  overflow-wrap: anywhere;
  color: var(--accent);
}
.diff-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
.diff-list {
  max-height: min(360px, 45vh);
  overflow: auto;
}
.diff-row {
  border-top: 1px solid var(--line);
  padding: 4px 2px 8px;
}
.diff-title {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.diff-label {
  flex: 1 1 80px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.diff-value {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.diff-after, .diff-empty {
  color: var(--muted);
}
.diff-empty {
  padding-block: 0 8px;
}
</style>
