<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NInputNumber, NSelect } from 'naive-ui'
import { IconAlignCenter, IconAlignLeft, IconAlignRight, IconDown, IconUp } from '@arco-design/web-vue/es/icon'
import MultiStyleColor from './MultiStyleColor.vue'
import { lineAt, setLine, type Region } from './referenceDesignRegions'
import { ink, transcriptLines, type ReferenceLine } from './referenceDesignType'

const props = defineProps<{ region: Region; col: number; disabled: boolean }>()
const emit = defineEmits<{ change: [region: Region] }>()
const labels = { heading: '标题', text: '正文', button: '按钮' }
const roles = Object.entries(labels).map(([value, label]) => ({ value, label }))
const weights = [400, 500, 600, 700].map((value) => ({ value, label: String(value) }))
const alignments = [
  { value: 'left', label: '左对齐', icon: IconAlignLeft },
  { value: 'center', label: '居中对齐', icon: IconAlignCenter },
  { value: 'right', label: '右对齐', icon: IconAlignRight },
] as const
const selected = ref(0)
const column = computed(() => props.region.columns[props.col])
const prefix = computed(() => '第 ' + (props.col + 1) + ' 列')
const options = computed(() => transcriptLines(props.region.texts[props.col]).slice(0, 16).map((text, i) => ({
  value: i, label: (i + 1) + ' · ' + labels[lineAt(props.region, props.col, i).role] + ' · ' + text,
})))
watch(() => options.value.length, (count) => {
  if (selected.value >= count) selected.value = Math.max(0, count - 1)
})
const style = computed(() => lineAt(props.region, props.col, selected.value))
const background = computed(() => style.value.role === 'button'
  ? style.value.background ?? ink(column.value.background) : column.value.background)

function move(step: number) {
  const from = selected.value
  const to = from + step
  if (props.disabled || to < 0 || to >= options.value.length) return
  const region = props.region
  const col = props.col
  const texts = region.texts.slice()
  const rows = texts[col].split('\n')
  const indices = rows.flatMap((row, i) => row.trim() ? [i] : [])
  const a = indices[from], b = indices[to]
  ;[rows[a], rows[b]] = [rows[b], rows[a]]
  texts[col] = rows.join('\n')
  const next = setLine({ ...region, texts }, col, to, lineAt(region, col, from))
  emit('change', setLine(next, col, from, lineAt(region, col, to)))
  selected.value = to
}

function edit(patch: Partial<ReferenceLine>) {
  if (props.disabled) return
  const line = { ...style.value, ...patch }
  if (patch.role && patch.role !== style.value.role) {
    if (patch.role === 'button' || style.value.role === 'button') {
      delete line.background
      delete line.color
    }
    line.weight = patch.role === 'heading' ? 700 : patch.role === 'button' ? 600 : 400
  }
  emit('change', setLine(props.region, props.col, selected.value, line))
}
</script>

<template>
  <details v-if="options.length" class="reference-type">
    <summary class="reference-type-summary">{{ prefix }}行样式 · {{ labels[style.role] }} {{ style.fontSize }} px</summary>
    <div class="reference-type-editor">
      <div class="reference-line-order">
        <NSelect size="small" :aria-label="prefix + '校对行'" :disabled="disabled" :options="options"
          :value="selected" @update:value="selected = $event" />
        <NButton size="small" :aria-label="prefix + '上移行'" title="上移行" :disabled="disabled || !selected" @click="move(-1)">
          <template #icon><IconUp /></template>
        </NButton>
        <NButton size="small" :aria-label="prefix + '下移行'" title="下移行" :disabled="disabled || selected >= options.length - 1" @click="move(1)">
          <template #icon><IconDown /></template>
        </NButton>
      </div>
      <div class="reference-type-row">
        <span>类型</span>
        <NSelect size="small" :aria-label="prefix + '文字类型'" :disabled="disabled" :options="roles"
          :value="style.role" @update:value="edit({ role: $event })" />
      </div>
      <div class="reference-type-row">
        <span>字号</span>
        <NInputNumber :key="selected" size="small" :min="10" :max="128" :precision="0" :value="style.fontSize"
          :input-props="{ 'aria-label': prefix + '字号' }" :disabled="disabled" :update-value-on-input="false"
          @update:value="$event !== null && edit({ fontSize: $event })" />
      </div>
      <div class="reference-type-row">
        <span>字重</span>
        <NSelect size="small" :aria-label="prefix + '字重'" :options="weights" :value="style.weight"
          :disabled="disabled" @update:value="edit({ weight: $event })" />
      </div>
      <div class="reference-type-row">
        <span>对齐</span>
        <div class="reference-type-align">
          <NButton v-for="option in alignments" :key="option.value" size="small" :disabled="disabled"
            :aria-pressed="style.textAlign === option.value" :aria-label="prefix + option.label" :title="option.label"
            :type="style.textAlign === option.value ? 'primary' : 'default'" @click="edit({ textAlign: option.value })">
            <template #icon><component :is="option.icon" /></template>
          </NButton>
        </div>
      </div>
      <div v-if="!disabled" class="reference-type-row">
        <span>文字色</span>
        <MultiStyleColor :key="selected" :label="prefix + '文字色'" :value="style.color ?? ink(background)"
          placeholder="#000000" @change="edit({ color: $event })" />
      </div>
      <div v-if="!disabled && style.role === 'button'" class="reference-type-row">
        <span>按钮底色</span>
        <MultiStyleColor :key="selected" :label="prefix + '按钮底色'" :value="background"
          placeholder="#ffffff" @change="edit({ background: $event })" />
      </div>
    </div>
  </details>
  <span v-else-if="column.lines?.length" class="reference-type-hint">
    估测 {{ column.lines.length }} 行 · {{ column.lines.map((line) => labels[line.role] + ' ' + line.fontSize + ' px').join(' / ') }}
  </span>
</template>

<style scoped>
.reference-type { min-width: 0; }
.reference-line-order { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 4px; }
.reference-type-summary { color: var(--accent); cursor: pointer; padding-block: 4px; }
.reference-type-editor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin-top: 6px; }
.reference-type-row { display: grid; grid-template-columns: 58px minmax(0, 1fr); gap: 6px; align-items: center; }
.reference-type-align { display: flex; flex-wrap: wrap; gap: 4px; }
.reference-type-hint { color: var(--muted); }
</style>
