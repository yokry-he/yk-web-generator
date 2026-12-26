<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { NButton } from 'naive-ui'

const props = defineProps<{
  label: string
  short: string
  value?: number
  min?: number
  max: number
  override?: boolean
}>()
const emit = defineEmits<{ commit: [value: number, drag: boolean] }>()
const preview = ref<number>()
let drag: { el: HTMLElement; pointer: number; start: number } | undefined

function limit(value: number) {
  return Math.max(props.min ?? 0, Math.min(props.max, value))
}

function begin(event: PointerEvent) {
  if (drag || event.button !== 0) return
  const el = event.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(event.pointerId)
  drag = { el, pointer: event.pointerId, start: event.clientX }
  window.addEventListener('blur', cancel)
}

function move(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId) return
  const delta = Math.round(event.clientX - drag.start)
  preview.value = delta ? limit((props.value ?? 0) + delta) : undefined
}

function cancel() {
  if (!drag) return
  const { el, pointer } = drag
  drag = undefined
  preview.value = undefined
  window.removeEventListener('blur', cancel)
  if (el.hasPointerCapture(pointer)) el.releasePointerCapture(pointer)
}

function finish(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId) return
  move(event)
  const value = preview.value
  cancel()
  // 仅松手提交，避免每个指针事件都触发整份文档的校验和重排。
  if (value !== undefined && value !== (props.value ?? 0)) emit('commit', value, true)
}

function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Escape' && drag) {
    event.preventDefault()
    event.stopPropagation()
    cancel()
    return
  }
  const current = props.value ?? 0
  const step = event.shiftKey ? 10 : 1
  const values: Record<string, number> = {
    ArrowLeft: current - step, ArrowDown: current - step, ArrowRight: current + step, ArrowUp: current + step,
    Home: 0, End: props.max,
  }
  if (drag || !Object.hasOwn(values, event.key)) return
  event.preventDefault()
  event.stopPropagation()
  const next = limit(values[event.key])
  if (next !== current) emit('commit', next, false)
}

watch(() => props.value, cancel)
onBeforeUnmount(cancel)
</script>

<template>
  <div class="layout-scrub">
    <NButton quaternary size="small" native-focus-behavior class="scrub-grip"
      :type="override || preview !== undefined ? 'primary' : 'default'"
      role="slider" :aria-label="'微调' + label" :title="'左右拖动微调' + label"
      :aria-valuemin="min ?? 0" :aria-valuemax="Math.max(max, value ?? 0)" :aria-valuenow="preview ?? value ?? 0"
      :data-canvas-key-scope="preview !== undefined ? '' : undefined"
      @pointerdown.prevent.stop="begin" @pointermove="move" @pointerup="finish"
      @pointercancel="cancel" @lostpointercapture="cancel" @blur="cancel" @keydown="keydown">
      {{ short }}
    </NButton>
    <slot :value="preview ?? value" />
  </div>
</template>

<style scoped>
.layout-scrub {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 3px;
  min-width: 0;
}
.scrub-grip.n-button {
  min-width: 26px;
  padding-inline: 3px;
  cursor: ew-resize;
  touch-action: none;
  user-select: none;
  font-size: 12px;
  text-decoration: underline dotted;
  text-underline-offset: 4px;
}
.scrub-grip:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>
