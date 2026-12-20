<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { IconArrowUp, IconLocation, IconSwap } from '@arco-design/web-vue/es/icon'
import { NButton, NTooltip } from 'naive-ui'
import { gradientImage } from './appearanceStyle'
import { appearanceNumbers } from './appearance'
import { ranges } from './inspector'
import type { NodeStyle } from './model'

type Direction = Pick<NodeStyle, 'gradientAngle' | 'gradientX' | 'gradientY'>
const props = defineProps<{ values: NodeStyle; start: string }>()
const emit = defineEmits<{
  change: [patch: Direction, continuous?: keyof Direction]
  swap: []
}>()
const draft = ref<Direction>()
const radial = computed(() => props.values.gradientType === 'radial')
const angle = computed(() => draft.value?.gradientAngle ?? props.values.gradientAngle ?? 135)
const x = computed(() => draft.value?.gradientX ?? props.values.gradientX ?? appearanceNumbers.gradientX.initial)
const y = computed(() => draft.value?.gradientY ?? props.values.gradientY ?? appearanceNumbers.gradientY.initial)
const sample = computed(() => gradientImage({ ...props.values, ...draft.value }, props.start))
const readout = computed(() => radial.value ? x.value + '% / ' + y.value + '%' : angle.value + '°')
const surface = ref<HTMLElement>()
let pointer: number | undefined

function percent(n: number) {
  return Math.min(100, Math.max(0, n))
}
function move(event: PointerEvent) {
  if (pointer !== event.pointerId || !surface.value) return
  const box = surface.value.getBoundingClientRect()
  if (!box.width || !box.height) return
  const dx = event.clientX - box.left
  const dy = event.clientY - box.top
  if (radial.value) {
    draft.value = {
      gradientX: percent(Math.round(dx * 100 / box.width)),
      gradientY: percent(Math.round(dy * 100 / box.height)),
    }
    return
  }
  // CSS 渐变从正上方顺时针计度。中心点没有方向，穿过时保留上一帧。
  const right = dx - box.width / 2
  const up = box.height / 2 - dy
  if (Math.hypot(right, up) < 3) return
  const step = event.shiftKey ? 15 : ranges.gradientAngle.step
  const degrees = Math.atan2(right, up) * 180 / Math.PI
  draft.value = { gradientAngle: (Math.round(degrees / step) * step + 360) % 360 }
}
function begin(event: PointerEvent) {
  if (event.button !== 0 || pointer !== undefined || !surface.value) return
  surface.value.focus({ preventScroll: true })
  surface.value.setPointerCapture(event.pointerId)
  pointer = event.pointerId
  move(event)
}
function cancel() {
  if (pointer !== undefined && surface.value?.hasPointerCapture(pointer)) surface.value.releasePointerCapture(pointer)
  pointer = undefined
  draft.value = undefined
}
watch(() => props.values, cancel)
function end(event: PointerEvent) {
  if (pointer !== event.pointerId) return
  move(event)
  const result = draft.value
  cancel()
  if (result) emit('change', result)
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && pointer !== undefined) {
    event.stopPropagation()
    event.preventDefault()
    cancel()
    return
  }
  if (pointer !== undefined || event.altKey || event.ctrlKey || event.metaKey) return
  const key = event.key
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return
  event.preventDefault()
  event.stopPropagation()
  const step = event.shiftKey ? 10 : 1
  if (radial.value) {
    if (key === 'Home' || key === 'End') emit('change', { gradientX: key === 'Home' ? 0 : 100 })
    else if (key === 'ArrowUp' || key === 'ArrowDown') {
      emit('change', { gradientY: percent(y.value + (key === 'ArrowUp' ? -step : step)) }, 'gradientY')
    } else emit('change', { gradientX: percent(x.value + (key === 'ArrowLeft' ? -step : step)) }, 'gradientX')
    return
  }
  const delta = key === 'ArrowUp' || key === 'ArrowRight' ? step : -step
  const next = key === 'Home' ? 0 : key === 'End' ? 360 : Math.min(360, Math.max(0, angle.value + delta))
  emit('change', { gradientAngle: next }, 'gradientAngle')
}
</script>

<template>
  <div class="gradient-editor">
    <div
      ref="surface"
      class="gradient-surface"
      :style="{ backgroundImage: sample }"
      :role="radial ? 'group' : 'slider'"
      :aria-label="radial ? '渐变中心：' + readout : '渐变方向'"
      :aria-valuemin="radial ? undefined : 0"
      :aria-valuemax="radial ? undefined : 360"
      :aria-valuenow="radial ? undefined : angle"
      :aria-valuetext="radial ? undefined : readout"
      tabindex="0"
      @pointerdown.prevent="begin"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="cancel"
      @lostpointercapture="cancel"
      @blur="cancel"
      @keydown="keydown"
    >
      <span v-if="radial" class="gradient-center" :style="{ left: x + '%', top: y + '%' }" />
      <IconArrowUp v-else class="gradient-arrow" aria-hidden="true" :style="{ transform: 'rotate(' + angle + 'deg)' }" />
    </div>
    <div class="gradient-tools">
      <span class="gradient-readout">{{ readout }}</span>
      <NTooltip v-if="radial" :delay="250">
        <template #trigger>
          <NButton size="small" quaternary class="gradient-action" aria-label="渐变居中" @click="emit('change', { gradientX: 50, gradientY: 50 })">
            <template #icon><IconLocation /></template>
          </NButton>
        </template>
        渐变居中
      </NTooltip>
      <template v-else>
        <NTooltip v-for="value in [0, 90, 180, 270]" :key="value" :delay="250">
          <template #trigger>
            <NButton
              size="small"
              quaternary
              class="gradient-action"
              :aria-label="'渐变方向 ' + value + '°'"
              :aria-pressed="angle % 360 === value"
              @click="emit('change', { gradientAngle: value })"
            >
              <template #icon><IconArrowUp :style="{ transform: 'rotate(' + value + 'deg)' }" /></template>
            </NButton>
          </template>
          {{ value }}°
        </NTooltip>
      </template>
      <NTooltip :delay="250">
        <template #trigger>
          <NButton
            size="small"
            class="gradient-swap"
            aria-label="交换起止色"
            :disabled="start.toLowerCase() === values.gradientEnd?.toLowerCase()"
            @click="emit('swap')"
          >
            <span class="gradient-stop" :style="{ backgroundColor: start }" />
            <IconSwap aria-hidden="true" />
            <span class="gradient-stop" :style="{ backgroundColor: values.gradientEnd }" />
          </NButton>
        </template>
        交换起止色
      </NTooltip>
    </div>
  </div>
</template>

<style scoped>
.gradient-editor {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.gradient-surface {
  position: relative;
  display: grid;
  place-items: center;
  height: 96px;
  border-radius: 6px;
  box-shadow: inset 0 0 0 1px var(--line);
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.gradient-surface:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.gradient-arrow {
  width: 54px;
  height: 54px;
  color: white;
  stroke-width: 2;
  filter: drop-shadow(0 0 2px #0009);
  pointer-events: none;
}
.gradient-center {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 14px;
  height: 14px;
  border: 2px solid white;
  border-radius: 50%;
  box-shadow: 0 0 0 1px #0008, inset 0 0 0 1px #0008;
  pointer-events: none;
}
.gradient-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
}
.gradient-readout {
  flex: 1;
  min-width: 46px;
  font-size: 12px;
  color: var(--body);
  overflow-wrap: anywhere;
}
.gradient-action {
  width: 28px;
  padding: 0;
}
.gradient-action[aria-pressed="true"] {
  color: var(--accent);
  background-color: var(--wash);
}
.gradient-swap {
  padding-inline: 4px;
  margin-left: auto;
}
.gradient-stop {
  width: 14px;
  height: 14px;
  margin-inline: 3px;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px var(--line);
}
</style>
