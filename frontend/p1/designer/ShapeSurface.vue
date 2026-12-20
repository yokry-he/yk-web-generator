<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { NButton } from 'naive-ui'
import { photoStyle, shapeClip, validShapePoints } from './shape'
import type { NodeStyle, ShapeStyle } from './model'
import { layoutWorkspaceKey } from './layoutWorkspace'

const props = defineProps<{
  values: NodeStyle
  src?: string
  polygon: boolean
  points: number[]
  index: number
}>()
const emit = defineEmits<{ change: [delta: ShapeStyle]; select: [index: number] }>()
const plane = ref<HTMLElement>()
const broken = ref(false)
watch(() => props.src, () => { broken.value = false })
const workspace = inject(layoutWorkspaceKey, null)
const ratio = ref(1.6)
useResizeObserver(() => workspace?.selected(), ([entry]) => {
  const { offsetWidth, offsetHeight } = entry.target as HTMLElement
  if (offsetWidth && offsetHeight) ratio.value = Math.min(3, Math.max(0.65, offsetWidth / offsetHeight))
})
const draft = ref<number[]>()
const points = computed(() => draft.value ?? props.points)
const invalid = computed(() => props.polygon && !validShapePoints(points.value))
const delta = (values: number[]): ShapeStyle => props.polygon
  ? { shapePoints: values }
  : { imageFocusX: values[0], imageFocusY: values[1] }
const sample = computed(() => ({ ...props.values, ...delta(invalid.value ? props.points : points.value) }))
const active = ref<number>()
let drag: { id: number; rect: DOMRect; index: number; grabX: number; grabY: number } | undefined
const clamp = (value: number) => Math.min(100, Math.max(0, Math.round(value)))

function commit(next: number[]) {
  if (next.every((v, i) => v === props.points[i]) || (props.polygon && !validShapePoints(next))) return
  const changes = delta(next)
  if (next[0] === props.points[0]) delete changes.imageFocusX
  if (next[1] === props.points[1]) delete changes.imageFocusY
  emit('change', changes)
}
function move(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return
  const { rect, index, grabX, grabY } = drag
  const next = [...props.points]
  next[index * 2] = clamp((event.clientX - rect.left - grabX) / rect.width * 100)
  next[index * 2 + 1] = clamp((event.clientY - rect.top - grabY) / rect.height * 100)
  draft.value = next
}
function start(event: PointerEvent, index: number) {
  if (event.button !== 0 || drag || !plane.value) return
  const rect = plane.value.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  event.preventDefault()
  const handle = plane.value.querySelector<HTMLElement>('[data-point="' + index + '"]')
  handle?.focus({ preventScroll: true })
  emit('select', index)
  plane.value.setPointerCapture(event.pointerId)
  // 直接点在底图时跳到该处；抓住手柄边缘时保留指针与圆心的偏移。
  const direct = event.currentTarget === plane.value
  drag = {
    id: event.pointerId, rect, index,
    grabX: direct ? 0 : event.clientX - rect.left - props.points[index * 2] * rect.width / 100,
    grabY: direct ? 0 : event.clientY - rect.top - props.points[index * 2 + 1] * rect.height / 100,
  }
  active.value = index
  if (direct) move(event)
}
function reset(event?: PointerEvent) {
  if (!drag || (event && event.pointerId !== drag.id)) return
  const { id } = drag
  drag = undefined
  active.value = undefined
  draft.value = undefined
  if (plane.value?.hasPointerCapture(id)) plane.value.releasePointerCapture(id)
}
function finish(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  if (draft.value) move(event)
  const next = draft.value
  reset()
  if (next) commit(next)
}
function key(event: KeyboardEvent, index: number) {
  if (drag || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return
  const step = event.shiftKey ? 10 : 1
  const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
  const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
  if (!dx && !dy) return
  event.preventDefault()
  event.stopPropagation()
  const next = [...props.points]
  next[index * 2] = clamp(next[index * 2] + dx)
  next[index * 2 + 1] = clamp(next[index * 2 + 1] + dy)
  commit(next)
}
useEventListener('keydown', (event) => {
  if (drag && event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    reset()
  }
}, { capture: true })
useEventListener('blur', () => reset())
watch([() => props.values, () => props.polygon], () => reset())
onBeforeUnmount(() => reset())
</script>

<template>
  <div class="shape-stage">
    <div ref="plane" class="shape-plane" :class="{ 'shape-focal': !polygon }"
      :style="{ aspectRatio: ratio, maxWidth: ratio * 236 + 'px' }"
      @pointerdown="!polygon && start($event, 0)" @pointermove="move" @pointerup="finish"
      @lostpointercapture="reset" @pointercancel="reset">
      <div class="shape-sample" :style="{ clipPath: shapeClip(sample), backgroundColor: values.background || 'var(--accent)' }">
        <img v-if="src && !broken" class="shape-photo" :src="src" :style="photoStyle(sample)" draggable="false" alt=""
          @error="broken = true" />
      </div>
      <NButton v-for="i in points.length / 2" :key="i" text native-focus-behavior class="shape-handle"
        :data-point="i - 1" :aria-pressed="polygon ? index === i - 1 : undefined"
        :aria-label="polygon ? '多边形顶点 ' + i : '图片焦点'"
        :title="points[i * 2 - 2] + '%, ' + points[i * 2 - 1] + '%'"
        :style="{ left: points[i * 2 - 2] + '%', top: points[i * 2 - 1] + '%' }"
        @pointerdown.stop="start($event, i - 1)" @click="emit('select', i - 1)"
        @focus="emit('select', i - 1)" @keydown="key($event, i - 1)">
        <i class="shape-dot" aria-hidden="true" />
      </NButton>
    </div>
    <span v-if="active !== undefined" class="shape-readout" role="status">
      {{ invalid ? '顶点重叠或面积为零' : points[active * 2] + '% · ' + points[active * 2 + 1] + '%' }}
    </span>
  </div>
  <span v-if="broken" role="status">图片加载失败，可更换素材</span>
</template>

<style scoped>
.shape-stage {
  position: relative;
  padding: 14px;
  background: var(--subtle);
  border-radius: 6px;
}
.shape-plane {
  position: relative;
  max-height: 236px;
  margin-inline: auto;
  outline: 1px dashed var(--muted);
}
.shape-focal {
  cursor: crosshair;
  touch-action: none;
}
.shape-sample {
  position: absolute;
  inset: 0;
  overflow: clip;
  pointer-events: none;
}
.shape-photo {
  width: 100%;
  height: 100%;
  object-fit: cover;
  background-color: #eef1f6;
}
.shape-handle.n-button {
  position: absolute;
  width: 24px;
  height: 24px;
  padding: 0;
  transform: translate(-50%, -50%);
  cursor: move;
  touch-action: none;
  transition: none;
}
.shape-dot {
  width: 11px;
  height: 11px;
  border: 2px solid white;
  background: #152b34;
  box-shadow: 0 0 0 1px #152b34;
  border-radius: 50%;
}
.shape-focal .shape-dot,
.shape-handle[aria-pressed='true'] .shape-dot {
  background: var(--accent);
  width: 15px;
  height: 15px;
}
.shape-handle:focus-visible .shape-dot {
  outline: 3px solid var(--accent);
  outline-offset: 3px;
}
.shape-readout {
  position: absolute;
  bottom: 2px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--ink);
  color: var(--surface);
  pointer-events: none;
  white-space: nowrap;
}
</style>
