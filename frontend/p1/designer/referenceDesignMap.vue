<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NInputNumber, NSelect } from 'naive-ui'
import MultiStyleColor from './MultiStyleColor.vue'
import type { sampleReference } from './referenceDesignImage'
import { adjustHeight, columnBounds, gapLimit, heightLimit, maxSpacing, type Region } from './referenceDesignRegions'
import type { Vertical } from './referenceDesignLayout'

const props = defineProps<{
  sample: Awaited<ReturnType<typeof sampleReference>>
  regions: Region[]
  active: number
  offline: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ 'update:active': [index: number]; change: [regions: Region[]] }>()
const bands = computed(() => props.offline ? props.regions : props.sample.layout.bands)
const current = computed(() => props.regions[props.active])
const target = ref(0)
const column = computed(() => current.value.columns[target.value])
const verticalOptions = [
  { value: 'start', label: '顶部' }, { value: 'center', label: '居中' }, { value: 'end', label: '底部' },
]
const options = computed(() => {
  const choices = current.value.columns.map((_, i) => ({ label: '第 ' + (i + 1) + ' 列', value: i }))
  if (choices.length > 1) choices.unshift({ label: '分区底色', value: -1 })
  return choices
})
const boxes = computed(() => {
  let top = 0
  return props.regions.flatMap((region, row) => {
    const cells = columnBounds(region).map(({ left, width }, col) => ({
      row, col, label: '分区 ' + (row + 1) + ' 第 ' + (col + 1) + ' 列',
      style: { top: top + '%', height: region.height + '%', left: left + '%', width: width + '%' },
    }))
    top += region.height
    return cells
  })
})
watch(() => current.value.columns.length, (count) => {
  if (target.value >= count || count === 1) target.value = 0
})

function thumbnail(element: unknown) {
  if (!(element instanceof HTMLElement)) return
  const canvas = props.sample.canvas
  if (canvas.parentNode === element) return
  canvas.className = 'reference-canvas'
  element.replaceChildren(canvas)
}
function select(row: number, col: number) {
  if (props.disabled) return
  emit('update:active', row)
  target.value = col
}
function resize(height: number | null) {
  if (props.disabled || height == null) return
  emit('change', adjustHeight(props.regions, props.active, height))
}
const spacingFields = computed(() => {
  const { padding, gap, columns } = current.value
  const max = Math.min(maxSpacing, Math.floor((100 - columns.length * gap) / 2))
  const fields = [{ key: 'padding', label: '边距', value: padding, max }]
  if (columns.length > 1) fields.push({ key: 'gap', label: '列距', value: gap, max: gapLimit(padding, columns.length) })
  return fields
})
function space(key: string, value: number | null) {
  const field = spacingFields.value.find((item) => item.key === key)
  if (props.disabled || !props.offline || !field || value === null ||
    !Number.isInteger(value) || value < 0 || value > field.max) return
  const next = props.regions.slice()
  next[props.active] = { ...current.value, [field.key]: value }
  emit('change', next)
}
function edit(patch: { background: string } | { width: number | null } | { justify: Vertical }) {
  if (props.disabled || !props.offline) return
  const region = current.value
  const next = props.regions.slice()
  if ('width' in patch && (patch.width === null || !Number.isInteger(patch.width) ||
    patch.width < 1 || patch.width > 100 || !column.value)) return
  if ('background' in patch && !/^#[0-9a-f]{6}$/i.test(patch.background)) return
  const columns = region.columns.map((col, i) => i !== target.value ? col : {
    ...col,
    ...('justify' in patch && { justify: patch.justify }),
    width: 'width' in patch ? patch.width ?? col.width : col.width,
    background: 'background' in patch ? patch.background : col.background,
  })
  next[props.active] = { ...region, columns,
    background: 'background' in patch && (!column.value || columns.length === 1) ? patch.background : region.background,
  }
  emit('change', next)
}
</script>

<template>
  <section class="reference-map" aria-label="参考图分区校正">
    <div class="reference-thumb" :style="{ width: 'min(100%, ' + 216 * sample.width / sample.height + 'px)' }">
      <div :ref="thumbnail" role="img" aria-label="参考图缩略图" />
      <template v-if="offline">
        <NButton v-for="box in boxes" :key="box.label" text class="reference-cell" :style="box.style"
          :disabled="disabled" :title="box.label" :aria-label="box.label"
          :aria-pressed="active === box.row && target === box.col"
          @click="select(box.row, box.col)" />
      </template>
    </div>
    <div class="reference-info">
      <strong role="status">{{ sample.width }} × {{ sample.height }} · {{ bands.length }} 个分区</strong>
      <span>{{ bands.map(band => band.columns.length + ' 列').join(' / ') }}</span>
      <template v-if="offline">
        <div class="reference-field">
          <strong>分区 {{ active + 1 }}</strong>
          <NSelect v-if="current.columns.length > 1" size="small" aria-label="校正目标"
            :options="options" :value="target" :disabled="disabled" @update:value="target = $event" />
          <span v-else>单列</span>
        </div>
        <div v-if="regions.length > 1" class="reference-field">
          <span>区高 %</span>
          <NInputNumber :key="active" size="small" :value="current.height" :precision="0" :min="1"
            :max="heightLimit(regions, active)" :disabled="disabled" :update-value-on-input="false"
            :input-props="{ 'aria-label': '分区高度百分比', inputmode: 'numeric' }" @update:value="resize" />
        </div>
        <div v-if="column && current.columns.length > 1" class="reference-field">
          <span>列宽权重</span>
          <NInputNumber :key="active + ':' + target" size="small" :value="column.width" :precision="0" :min="1"
            :max="100" :disabled="disabled" :update-value-on-input="false"
            :input-props="{ 'aria-label': '列宽权重', inputmode: 'numeric' }" @update:value="edit({ width: $event })" />
        </div>
        <div v-for="field in spacingFields" :key="active + field.key" class="reference-field">
          <span>{{ field.label }} %</span>
          <NInputNumber size="small" :value="field.value" :precision="0" :min="0" :max="field.max"
            :disabled="disabled" :update-value-on-input="false"
            :input-props="{ 'aria-label': '分区' + field.label + '百分比', inputmode: 'numeric' }"
            @update:value="space(field.key, $event)" />
        </div>
        <div v-if="column" class="reference-field">
          <span>列内纵向</span>
          <NSelect size="small" aria-label="列内纵向位置" :options="verticalOptions" :disabled="disabled"
            :value="column.justify ?? (current.columns.length === 1 ? 'center' : 'start')"
            @update:value="edit({ justify: $event })" />
        </div>
        <div v-if="!disabled" class="reference-field">
          <span>背景色</span>
          <MultiStyleColor :key="active + ':' + target" label="参考背景色" placeholder="#ffffff"
            :value="column?.background ?? current.background" @change="edit({ background: $event })" />
        </div>
      </template>
      <div class="reference-colors" role="group" aria-label="参考色板">
        <NButton v-for="color in sample.layout.palette" :key="color" text class="reference-swatch"
          :disabled="disabled || !offline" :aria-label="color" :title="color"
          :style="{ backgroundColor: color }" @click="edit({ background: color })" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.reference-map {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 208px), 1fr));
  gap: 12px;
  align-items: center;
}
.reference-thumb {
  position: relative;
  justify-self: center;
  max-width: 320px;
  border-radius: 5px;
  overflow: hidden;
  outline: 1px solid var(--line);
}
.reference-thumb :deep(.reference-canvas) { display: block; width: 100%; }
.reference-map .reference-cell {
  position: absolute;
  border-radius: 0;
  padding: 0;
  box-shadow: inset 0 0 0 1px #0007, inset 0 0 0 2px #fff9;
}
.reference-cell[aria-pressed="true"], .reference-cell:hover {
  box-shadow: inset 0 0 0 2px white, inset 0 0 0 5px var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.reference-info { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; }
.reference-field { display: grid; grid-template-columns: 60px minmax(0, 1fr); gap: 6px; align-items: center; }
.reference-colors { display: flex; flex-wrap: wrap; gap: 6px; }
.reference-map .reference-swatch {
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 4px;
  border: 1px solid var(--line);
}
.reference-cell:focus-visible, .reference-swatch:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.reference-cell:focus-visible { outline: 2px dashed white; outline-offset: -5px; background: #0005; }
</style>
