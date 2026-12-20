<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NButton, NTooltip } from 'naive-ui'
import { IconClose, IconDelete, IconPlus, IconUndo } from '@arco-design/web-vue/es/icon'
import type { GradientStop, NodeStyle } from './model'
import { appearanceNumbers, isHexColor, type LayerMergeKey } from './appearance'
import { useAppearanceDrag } from './appearanceDrag'
import { gradientImage } from './appearanceStyle'
import { insertStop, maxGradientStops, validGradientStops } from './gradientLayers'
import { replaceField } from './inspector'
import AppearanceNumber from './AppearanceNumber.vue'
import InspectorColor from './InspectorColor.vue'

const props = defineProps<{ values: NodeStyle; start: string; local?: NodeStyle; inherited: boolean }>()
const emit = defineEmits<{
  change: [next: NodeStyle, key?: LayerMergeKey | 'gradientStop']
  preview: [patch?: NodeStyle]
}>()
const id = useId()
const index = ref(0)
const stops = computed(() => props.values.gradientStops ?? [])
const current = computed(() => stops.value[index.value])
const track = ref<HTMLElement>()
type Handle = number | 'middle'
type Position = { handle: Handle; position: number }
const { draft, start, cancel } = useAppearanceDrag<Position>((point) => moveStop(point, false))
const middle = computed(() => props.values.gradientStop ?? appearanceNumbers.gradientStop.initial)
const handles = computed(() => {
  const list: { handle: Handle; color: string; position: number }[] = stops.value.map((stop, i) => ({ ...stop, handle: i }))
  if (isHexColor(props.values.gradientMiddle))
    list.unshift({ handle: 'middle', color: props.values.gradientMiddle, position: middle.value })
  return list.map((item) => ({
    ...item, ...limits(item.handle),
    position: item.handle === draft.value?.handle ? draft.value.position : item.position,
  }))
})
const patch = computed(() => draft.value ? positionPatch(draft.value) : undefined)
watch(patch, (value) => emit('preview', value), { flush: 'sync' })
watch(() => props.values, cancel)
const resetLabel = computed(() => (props.inherited ? '恢复继承：' : '清除') + '附加色标')
const strip = computed(() => gradientImage({
  ...props.values, ...patch.value, gradientAngle: 90, gradientType: 'linear', gradientOpacity: 100,
}, props.start))
const range = computed(() => ({
  ...limits(index.value),
  step: 0.1,
  unit: '%',
}))
watch(() => stops.value.length, n => { index.value = Math.max(0, Math.min(index.value, n - 1)) })

function limits(handle: Handle) {
  // 旧中间色与有序附加色标独立，附加色标可重合形成硬边，但不能相互穿越。
  if (handle === 'middle') return { min: 0, max: 100 }
  return { min: stops.value[handle - 1]?.position ?? 0, max: stops.value[handle + 1]?.position ?? 100 }
}
function positionPatch({ handle, position }: Position): NodeStyle | undefined {
  if (!Number.isFinite(position)) return
  if (handle === 'middle') {
    if (props.values.gradientMiddle && position !== middle.value) return { gradientStop: position }
    return
  }
  const stop = stops.value[handle]
  if (!stop || position === stop.position) return
  const next = stops.value.slice()
  next[handle] = { ...stop, position }
  if (validGradientStops(next)) return { gradientStops: next }
}
function moveStop(point: Position, continuous: boolean) {
  const change = positionPatch(point)
  if (!change) return
  const key = point.handle === 'middle' ? 'gradientStop' : `gradientStops:${point.handle}:position` as const
  emit('change', { ...props.local, ...change }, continuous ? key : undefined)
}
function begin(event: PointerEvent, handle: Handle, position: number) {
  const width = track.value?.getBoundingClientRect().width
  if (!width) return
  const { min, max } = limits(handle)
  // 用位移保留手柄内的抓取点，点选不会导致高精度位置被取整。
  start(event, (e) => {
    const delta = e.clientX - event.clientX
    const next = delta ? Math.round((position + delta * 100 / width) * 10) / 10 : position
    return { handle, position: Math.max(min, Math.min(max, next)) }
  })
}
function keydown(event: KeyboardEvent, handle: Handle, position: number) {
  if (event.ctrlKey || event.metaKey || event.altKey || draft.value) return
  const { min, max } = limits(handle)
  const step = event.shiftKey ? 10 : 1
  let next: number
  switch (event.key) {
    case 'Home': next = min; break
    case 'End': next = max; break
    case 'ArrowLeft': case 'ArrowDown': next = position - step; break
    case 'ArrowRight': case 'ArrowUp': next = position + step; break
    default: return
  }
  event.preventDefault()
  event.stopPropagation()
  moveStop({ handle, position: Math.max(min, Math.min(max, next)) }, true)
}

function commit(next?: GradientStop[], key?: LayerMergeKey) {
  if (next && !validGradientStops(next)) return
  // 继承态删除最后一项需显式写 []，清除覆盖才移除键。
  const value = next?.length || props.inherited ? next : undefined
  emit('change', replaceField(props.local, 'gradientStops', value), key)
  if (!key) nextTick(() => document.getElementById(id + (current.value ? '-' + index.value : '-add'))?.focus())
}
function add() {
  const result = insertStop(props.values, props.start)
  if (!result) return
  index.value = result.index
  commit(result.next)
}
function update<K extends keyof GradientStop>(field: K, value: GradientStop[K]) {
  if (!current.value || current.value[field] === value) return
  const next = stops.value.slice()
  next[index.value] = { ...current.value, [field]: value }
  commit(next, `gradientStops:${index.value}:${field}`)
}
</script>

<template>
  <div class="stop-editor" role="group" aria-label="附加色标">
    <div class="stop-actions">
      <span class="stop-title">
        <template v-if="draft">{{ draft.handle === 'middle' ? '中间色' : '色标 ' + (draft.handle + 1) }} · {{ draft.position }}%</template>
        <template v-else>附加色标 {{ stops.length }} / {{ maxGradientStops }}</template>
      </span>
      <NTooltip :delay="250">
        <template #trigger>
          <NButton :id="id + '-add'" size="small" quaternary circle aria-label="添加色标"
            :disabled="stops.length >= maxGradientStops" @click="add">
            <template #icon><IconPlus /></template>
          </NButton>
        </template>
        添加色标
      </NTooltip>
      <NTooltip v-if="current" :delay="250">
        <template #trigger>
          <NButton size="small" quaternary circle aria-label="删除色标"
            @click="commit(stops.filter((_, i) => i !== index))">
            <template #icon><IconDelete /></template>
          </NButton>
        </template>
        删除色标
      </NTooltip>
      <NTooltip v-if="local?.gradientStops" :delay="250">
        <template #trigger>
          <NButton size="small" quaternary circle :aria-label="resetLabel" @click="commit()">
            <template #icon><IconUndo v-if="inherited" /><IconClose v-else /></template>
          </NButton>
        </template>
        {{ resetLabel }}
      </NTooltip>
    </div>
    <div v-if="handles.length" ref="track" class="stop-strip" :style="{ backgroundImage: strip }">
      <span v-for="item in handles" :key="item.handle" class="stop-handle"
        :class="{ 'stop-middle': item.handle === 'middle', 'stop-active': item.handle === index }"
        :style="{ left: item.position + '%', '--stop-color': item.color }"
        role="slider" tabindex="0"
        :aria-label="item.handle === 'middle' ? '渐变中间色位置' : '附加色标 ' + (item.handle + 1) + ' 位置'"
        :aria-valuemin="item.min" :aria-valuemax="item.max" :aria-valuenow="item.position"
        :aria-valuetext="item.position + '%'"
        @focus="item.handle !== 'middle' && (index = item.handle)"
        @pointerdown="begin($event, item.handle, item.position)"
        @keydown="keydown($event, item.handle, item.position)"
      />
    </div>
    <template v-if="current">
      <div class="stop-picker">
        <NButton v-for="(stop, i) in stops" :id="id + '-' + i" :key="i" size="small"
          class="stop-chip" :aria-label="'色标 ' + (i + 1) + '，位置 ' + stop.position + '%'"
          :type="i === index ? 'primary' : 'default'" :secondary="i === index"
          :aria-pressed="i === index" @click="index = i">
          <span class="stop-color" :style="{ backgroundColor: stop.color }" />{{ i + 1 }}
        </NButton>
      </div>
      <div class="stop-paint">
        色标颜色
        <InspectorColor :key="index" label="色标颜色" :value="current.color" placeholder="颜色"
          @change="update('color', $event)" />
      </div>
      <span :id="id + '-position'">色标位置</span>
      <AppearanceNumber :key="index" :spec="range" label="色标位置" :value="current.position"
        :slider-label="range.max > range.min ? id + '-position' : undefined"
        @change="update('position', $event)" @clear="update('position', (range.min + range.max) / 2)" />
    </template>
  </div>
</template>

<style scoped>
.stop-editor, .stop-paint {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.stop-paint {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
}
.stop-actions, .stop-picker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.stop-title {
  margin-inline-end: auto;
  color: var(--ink);
}
.stop-strip {
  position: relative;
  height: 24px;
  margin: 12px;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px var(--line);
}
.stop-handle {
  position: absolute;
  top: 100%;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  transform: translate(-50%, -50%);
  cursor: ew-resize;
  touch-action: none;
  user-select: none;
  outline: none;
  scroll-margin-block: 90px 16px;
}
.stop-middle { top: 0; }
.stop-handle::before {
  content: '';
  width: 12px;
  height: 14px;
  background: var(--stop-color);
  border: 2px solid white;
  border-radius: 3px;
  box-shadow: 0 0 0 1px #0008;
}
.stop-middle::before { border-radius: 50%; height: 12px; }
.stop-active { z-index: 1; }
.stop-active::before { box-shadow: 0 0 0 2px var(--accent); }
.stop-handle:focus { z-index: 2; }
.stop-handle:focus-visible::before {
  outline: 2px solid var(--ink);
  outline-offset: 3px;
}
.stop-chip {
  flex: 1 0 42px;
  padding: 0 4px;
  scroll-margin-block: 90px 16px;
}
.stop-color {
  width: 12px;
  height: 12px;
  margin-right: 4px;
  flex: none;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px var(--line);
}
@container (max-width: 220px) {
  .stop-paint {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
