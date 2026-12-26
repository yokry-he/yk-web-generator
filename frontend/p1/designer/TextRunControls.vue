<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NInputNumber, NSelect, NTooltip } from 'naive-ui'
import { IconBold, IconClose, IconEraser, IconItalic, IconSelectAll, IconStrikethrough, IconUnderline } from '@arco-design/web-vue/es/icon'
import InspectorColor from './InspectorColor.vue'
import TypeFontPicker from './TypeFontPicker.vue'
import { weights } from './inspector'
import type { DesignNode, NodePatch, TextRunStyle } from './model'
import { maxTextRuns, sameRuns, type TextRange } from './richText'
import { commonStyle, formatRuns } from './textFormatting'

const props = defineProps<{ node: DesignNode; range?: TextRange }>()
const emit = defineEmits<{ format: [patch: NodePatch, mergeKey?: string]; select: [range?: TextRange] }>()
const tools = [
  { label: '选区加粗', icon: IconBold, field: 'weight', value: 700 },
  { label: '选区斜体', icon: IconItalic, field: 'fontStyle', value: 'italic' },
  { label: '选区下划线', icon: IconUnderline, field: 'textDecoration', value: 'underline' },
  { label: '选区删除线', icon: IconStrikethrough, field: 'textDecoration', value: 'line-through' },
] as const
const colors = [{ field: 'color', label: '选区文字色' }, { field: 'background', label: '选区底色' }] as const
const current = computed<TextRunStyle>(() => props.range ? commonStyle(props.node.textRuns ?? [], props.range) : {})
const labels = { fontFamily: '字体', fontSize: '字号', weight: '字重', fontStyle: '字形',
  textDecoration: '装饰', color: '文字色', background: '底色' } satisfies Record<keyof TextRunStyle, string>
const fragments = computed(() => (props.node.textRuns ?? []).map(({ start, end }, value) => ({
  value, label: (value + 1) + ' · ' + props.node.text.slice(start, end).slice(0, 32),
})))
const overrides = computed(() => {
  const range = props.range
  if (!range) return []
  const runs = props.node.textRuns?.filter(run => run.end > range.start && run.start < range.end)
  return (Object.keys(labels) as (keyof TextRunStyle)[]).filter(field => runs?.some(run => run.style[field] != null))
    .map(value => ({ value, label: labels[value] + (current.value[value] == null ? ' · 混合' : '') }))
})
function mixed(field: keyof TextRunStyle) {
  return current.value[field] == null && overrides.value.some(option => option.value === field)
}
const context = computed(() => [props.node.id, props.range?.start, props.range?.end].join(':'))
const snippet = computed(() => props.range && props.node.text.slice(props.range.start, props.range.end))
const error = ref('')
watch([context, () => props.node.textRuns], () => { error.value = '' })
function apply(patch: TextRunStyle | null, field?: keyof TextRunStyle) {
  if (!props.range || props.node.locked) return
  const runs = formatRuns(props.node.textRuns ?? [], props.range, patch)
  if (runs.length > maxTextRuns) {
    error.value = '单层最多 64 个文字片段，请先清除部分格式。'
    return
  }
  error.value = ''
  const textRuns = runs.length ? runs : undefined
  if (!sameRuns(textRuns, props.node.textRuns))
    emit('format', { textRuns }, field ? context.value + ':textRuns:' + field : undefined)
}
function toggle(tool: (typeof tools)[number]) {
  apply({ [tool.field]: current.value[tool.field] === tool.value ? undefined : tool.value })
}
function shortcut(event: KeyboardEvent) {
  if (!props.range || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
  const tool = tools[['b', 'i', 'u'].indexOf(event.key.toLowerCase())]
  if (!tool) return
  event.preventDefault()
  event.stopPropagation()
  toggle(tool)
}
defineExpose({ shortcut })
</script>

<template>
  <div class="run-panel" role="group" aria-label="局部文字样式">
    <div class="run-heading">
      <span class="run-caption">局部样式</span>
      <span class="run-snippet" role="status">{{ snippet ? '「' + snippet + '」' : '未选中文字' }}</span>
    </div>
    <div class="run-tools">
      <NButton size="small" quaternary native-focus-behavior aria-label="全选文字" title="全选文字"
        :disabled="!node.text" @click="emit('select')">
        <template #icon><IconSelectAll /></template>
      </NButton>
      <NTooltip v-for="tool in tools" :key="tool.label" :delay="250">
        <template #trigger>
          <NButton size="small" native-focus-behavior :disabled="!range"
            :type="current[tool.field] === tool.value ? 'primary' : 'default'"
            :secondary="current[tool.field] === tool.value" :quaternary="current[tool.field] !== tool.value"
            :aria-label="tool.label" :aria-pressed="mixed(tool.field) ? 'mixed' : current[tool.field] === tool.value" @click="toggle(tool)">
            <template #icon><component :is="tool.icon" /></template>
          </NButton>
        </template>
        {{ tool.label }}
      </NTooltip>
      <NButton size="small" quaternary native-focus-behavior aria-label="清除选区格式" title="清除选区格式"
        :disabled="!overrides.length" @click="apply(null)">
        <template #icon><IconEraser /></template>
      </NButton>
    </div>
    <div v-if="fragments.length" class="run-font">
      <NSelect size="small" aria-label="定位文字片段" :placeholder="'片段 · ' + fragments.length" :value="null"
        :options="fragments" @update:value="emit('select', node.textRuns?.[$event])" />
      <NSelect size="small" aria-label="恢复选区继承" placeholder="恢复继承" :disabled="!overrides.length"
        :value="null" :options="overrides" @update:value="apply({ [$event]: undefined })" />
    </div>
    <template v-if="range">
      <TypeFontPicker clearable label="选区字体" :placeholder="mixed('fontFamily') ? '字体 · 混合' : '字体 · 继承'"
        :value="current.fontFamily" @change="apply({ fontFamily: $event ?? undefined })" />
      <div class="run-font">
        <NSelect size="small" clearable aria-label="选区字重" :placeholder="mixed('weight') ? '字重 · 混合' : '字重 · 继承'"
          :options="weights" :value="current.weight ?? null" @update:value="apply({ weight: $event ?? undefined })" />
        <NInputNumber size="small" :placeholder="mixed('fontSize') ? '混合' : '字号'" :input-props="{ 'aria-label': '选区字号', inputmode: 'decimal' }"
          :min="10" :max="128" :value="current.fontSize ?? null" :show-button="false" :update-value-on-input="false"
          @update:value="apply({ fontSize: $event ?? undefined }, 'fontSize')">
          <template #suffix>px</template>
        </NInputNumber>
      </div>
      <div v-for="{ field, label } in colors" :key="field" class="run-color">
        <div class="run-heading">
          {{ label }}
          <NButton v-if="current[field]" circle size="tiny" quaternary :aria-label="'清除' + label"
            :title="'清除' + label" @click="apply({ [field]: undefined })">
            <template #icon><IconClose /></template>
          </NButton>
        </div>
        <InspectorColor :label="label" :value="current[field]" :context="context" :placeholder="mixed(field) ? '混合' : '继承'"
          @change="apply({ [field]: $event }, field)" />
      </div>
    </template>
    <span v-if="error" role="alert" class="run-error">{{ error }}</span>
  </div>
</template>

<style scoped>
.run-panel {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: minmax(0, 1fr);
  gap: 7px;
  min-width: 0;
}
.run-heading {
  display: flex;
  align-items: center;
  gap: 4px;
}
.run-caption {
  flex: none;
}
.run-snippet {
  margin-left: auto;
  color: var(--muted);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
}
.run-tools,
.run-font,
.run-color {
  display: grid;
  align-items: center;
  gap: 4px;
}
.run-tools {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.run-font {
  grid-template-columns: minmax(0, 1fr) 100px;
}
.run-tools [aria-pressed="mixed"] { color: var(--primary); border-bottom: 2px dotted currentColor; }
.run-color {
  grid-template-columns: 94px minmax(0, 1fr);
}
.run-error {
  color: var(--ink);
  font-weight: 600;
}
@container (max-width: 268px) {
  .run-color {
    grid-template-columns: minmax(0, 1fr);
  }
}
@container (max-width: 220px) {
  .run-tools {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .run-font {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
