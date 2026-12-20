<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { NButton } from 'naive-ui'
import { IconClose } from '@arco-design/web-vue/es/icon'
import { canvasKeysBlocked } from './canvasKeys'
import { distance, type LayerDistance, type PaperPoint } from './transformRulers'

const props = defineProps<{ sheet: HTMLElement; zoom: number; comparison?: LayerDistance }>()
const emit = defineEmits<{ close: [] }>()
const pad = shallowRef<HTMLElement>()
const anchor = shallowRef<PaperPoint>()
const end = shallowRef<PaperPoint>()
const cursor = shallowRef<PaperPoint>()
const line = computed(() => props.comparison ?? (anchor.value && end.value && { start: anchor.value, end: end.value }))
const readout = computed(() => line.value && distance(line.value.start, line.value.end))
const scale = computed(() => props.zoom / 100)
const pending = ref(false)
const pointer = shallowRef<PointerEvent>()

function limit(x: number, y: number, rect: DOMRect): PaperPoint {
  return {
    x: Math.max(0, Math.min(Math.round(rect.width / scale.value), Math.round(x))),
    y: Math.max(0, Math.min(Math.round(rect.height / scale.value), Math.round(y))),
  }
}
function point(event: PointerEvent) {
  const rect = props.sheet.getBoundingClientRect()
  return limit((event.clientX - rect.left) / scale.value, (event.clientY - rect.top) / scale.value, rect)
}
function down(event: PointerEvent) {
  if (pointer.value || event.button !== 0) return
  pointer.value = event
  pad.value?.focus({ preventScroll: true })
  pad.value?.setPointerCapture(event.pointerId)
  if (!pending.value) anchor.value = point(event)
  end.value = point(event)
}
function move(event: PointerEvent) {
  if (pointer.value && pointer.value.pointerId !== event.pointerId) return
  cursor.value = point(event)
  if (pointer.value) pointer.value = event
  if (pointer.value || pending.value) end.value = cursor.value
}
function release() {
  const id = pointer.value?.pointerId
  pointer.value = undefined
  if (id !== undefined && pad.value?.hasPointerCapture(id)) pad.value.releasePointerCapture(id)
}
function up(event: PointerEvent) {
  if (pointer.value?.pointerId !== event.pointerId) return
  move(event)
  pending.value = !pending.value && !readout.value?.length
  release()
}
function cancel(event?: PointerEvent) {
  if (event && pointer.value?.pointerId !== event.pointerId) return
  if (!pointer.value && !pending.value) return
  release()
  anchor.value = end.value = undefined
  cursor.value = undefined
  pending.value = false
}
function initialCursor(rect: DOMRect) {
  const view = props.sheet.parentElement!.getBoundingClientRect()
  const x = (Math.max(rect.left, view.left) + Math.min(rect.right, view.right)) / 2
  const y = (Math.max(rect.top, view.top) + Math.min(rect.bottom, view.bottom)) / 2
  return limit((x - rect.left) / scale.value, (y - rect.top) / scale.value, rect)
}
function key(event: KeyboardEvent) {
  if (pointer.value || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  const rect = props.sheet.getBoundingClientRect()
  const step = event.shiftKey ? 10 : 1
  const p = cursor.value ?? initialCursor(rect)
  const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0
  const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0
  if (event.key === 'Enter' && !event.repeat) {
    if (!pending.value) anchor.value = end.value = p
    pending.value = !pending.value
  } else if (!dx && !dy) return
  event.preventDefault()
  event.stopPropagation()
  cursor.value = limit(p.x + dx, p.y + dy, rect)
  if (pending.value) end.value = cursor.value
}

onMounted(() => {
  if (!props.comparison) pad.value?.focus({ preventScroll: true })
})
onBeforeUnmount(release)
watch(() => props.zoom, () => cancel())
useEventListener(() => props.sheet.parentElement, 'scroll', () => {
  if (pointer.value) move(pointer.value)
}, { passive: true })
useEventListener(window, 'blur', () => cancel())
useEventListener(window, 'keydown', (event) => {
  if (props.comparison || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  // 设置弹层淡出时仍在 DOM 内；测量面已获焦时第一次 Escape 就应生效。
  if (event.target !== pad.value && canvasKeysBlocked(document, pad.value)) return
  event.preventDefault()
  emit('close')
})
</script>

<template>
  <Teleport :to="sheet">
    <div
      ref="pad" class="measure-pad" :class="{ 'measure-passive': comparison }"
      :tabindex="comparison ? undefined : 0" role="group" aria-label="距离测量"
      :data-canvas-key-scope="pending || pointer ? '' : undefined"
      @pointerdown.stop.prevent="down"
      @pointermove="move"
      @pointerup="up"
      @lostpointercapture="cancel"
      @pointercancel="cancel"
      @keydown="key"
      @click.stop
      @dblclick.stop
    >
      <svg width="100%" height="100%" fill="none" stroke="currentColor" :stroke-width="1.5 / scale" aria-hidden="true">
        <template v-if="line">
          <path :d="'M' + line.start.x + ',' + line.start.y + 'H' + line.end.x + 'V' + line.end.y" stroke-dasharray="4 4" />
          <line :x1="line.start.x" :x2="line.end.x" :y1="line.start.y" :y2="line.end.y" />
          <circle v-for="(p, i) in [line.start, line.end]" :key="i" :cx="p.x" :cy="p.y" :r="3 / scale" fill="white" />
        </template>
        <circle v-if="cursor" :cx="cursor.x" :cy="cursor.y" :r="5 / scale" />
      </svg>
    </div>
  </Teleport>
  <div class="measure-status">
    <span role="status" aria-atomic="true">
      <template v-if="readout">
        横 {{ readout.dx }} · 纵 {{ readout.dy }} · 距离 {{ readout.length }} px
      </template>
      <template v-else>距离测量</template>
    </span>
    <NButton v-if="!comparison" text class="measure-close" aria-label="退出距离测量" title="退出距离测量" @click="emit('close')">
      <IconClose aria-hidden="true" />
    </NButton>
  </div>
</template>

<style scoped>
.measure-pad {
  position: absolute;
  inset: 0;
  z-index: 5;
  color: #d22668;
  cursor: crosshair;
  user-select: none;
  touch-action: none;
  overflow: clip;
}
.measure-pad:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.measure-passive {
  pointer-events: none;
}
.measure-status {
  position: absolute;
  z-index: 5;
  bottom: 14px;
  right: 16px;
  max-width: calc(100% - 54px);
  display: flex;
  align-items: center;
  gap: 6px;
  font: 12px/18px var(--font);
  font-variant-numeric: tabular-nums;
  border-radius: 5px;
  padding-left: 10px;
  background: var(--ink);
  color: var(--surface);
  box-shadow: var(--shadow);
  pointer-events: none;
}
.measure-close.n-button {
  width: 32px;
  height: 32px;
  flex: none;
  color: inherit;
  pointer-events: auto;
}
.measure-status:not(:has(.measure-close)) {
  padding: 6px 10px;
}
@media (max-width: 600px) {
  .measure-status {
    top: calc(var(--rail, 0px) + 8px);
    bottom: auto;
    right: 12px;
  }
}
</style>
