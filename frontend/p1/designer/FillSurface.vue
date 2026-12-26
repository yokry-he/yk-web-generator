<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import type { NodeStyle } from './model'
import { overlayImage } from './appearanceStyle'

const props = defineProps<{ values: NodeStyle; base?: string }>()
const emit = defineEmits<{ commit: [patch: NodeStyle] }>()
const draft = ref<NodeStyle>()
const style = computed(() => ({ ...props.values, ...draft.value }))
const points = computed(() => {
  const s = style.value
  const first = { x: s.overlayX ?? 50, y: s.overlayY ?? 50, color: s.overlayColor, name: '叠加色' }
  return s.overlayEnd ? [first, { x: s.overlayEndX ?? 85, y: s.overlayEndY ?? 80, color: s.overlayEnd, name: '终色' }] : [first]
})
const pad = ref<HTMLElement>()
let drag: { pointer: number; index: number } | undefined
function cancel() {
  drag = undefined
  draft.value = undefined
}
watch(() => props.values, cancel)
function patch(index: number, x: number, y: number) {
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)))
  return index ? { overlayEndX: clamp(x), overlayEndY: clamp(y) } : { overlayX: clamp(x), overlayY: clamp(y) }
}
function start(event: PointerEvent, index: number) {
  if (drag || !event.isPrimary || event.button !== 0) return
  const target = event.currentTarget as HTMLElement
  target.focus({ preventScroll: true })
  target.setPointerCapture(event.pointerId)
  drag = { pointer: event.pointerId, index }
}
function move(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointer || !pad.value) return
  const { left, top, width, height } = pad.value.getBoundingClientRect()
  if (width && height) draft.value = patch(drag.index, (event.clientX - left) * 100 / width, (event.clientY - top) * 100 / height)
}
function end(event: PointerEvent) {
  if (drag?.pointer !== event.pointerId) return
  if (draft.value) emit('commit', draft.value)
  cancel()
}
function key(event: KeyboardEvent, index: number) {
  if (event.key === 'Escape') return cancel()
  if (drag) return
  const step = event.shiftKey ? 10 : 1
  const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
  const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
  if (!dx && !dy) return
  event.preventDefault()
  const p = points.value[index]
  emit('commit', patch(index, p.x + dx, p.y + dy))
}
</script>

<template>
  <div ref="pad" class="fill-pad" :style="{ backgroundColor: values.background || '#ffffff',
    backgroundImage: [overlayImage(style), base].filter(Boolean).join(', '), backgroundBlendMode: values.backgroundBlendMode }">
    <NButton v-for="(p, i) in points" :key="i" circle text native-focus-behavior class="fill-point"
      :style="{ left: p.x + '%', top: p.y + '%', '--ink-point': p.color }"
      :aria-label="p.name + '位置'" :title="p.name + ' · ' + p.x + '% / ' + p.y + '%'"
      @keydown.stop="key($event, i)" @pointerdown.stop="start($event, i)" @pointermove="move"
      @pointerup="end" @pointercancel="cancel" @lostpointercapture="cancel">
      <span class="fill-chip" />
    </NButton>
  </div>
</template>

<style scoped>
.fill-pad { position: relative; height: 104px; margin: 12px; border-radius: 5px; box-shadow: inset 0 0 0 1px var(--line); }
.fill-point.n-button { position: absolute; width: 26px; height: 26px; transform: translate(-50%, -50%); cursor: grab; touch-action: none; }
.fill-chip { width: 14px; height: 14px; border-radius: 50%; background: var(--ink-point); box-shadow: 0 0 0 2px white, 0 0 0 3px #293748; }
.fill-point:focus-visible { outline: 2px solid var(--accent); z-index: 1; }
</style>
