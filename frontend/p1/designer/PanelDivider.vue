<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import type { PanelSide, PanelSize } from './useDesignerPanels'

const props = defineProps<{ side: PanelSide; size: PanelSize }>()
const emit = defineEmits<{ resize: [side: PanelSide, width?: number, temporary?: boolean] }>()
const drag = ref<{ id: number; x: number; width: number }>()
const handle = ref<HTMLElement>()
const sign = props.side === 'left' ? 1 : -1

function adjust(width: number, temporary = false) {
  const next = Math.max(props.size.min, Math.min(props.size.max, Math.round(width)))
  if (next !== props.size.width) emit('resize', props.side, next, temporary)
}
function begin(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || drag.value || !handle.value) return
  event.preventDefault()
  handle.value.focus({ preventScroll: true })
  handle.value.setPointerCapture(event.pointerId)
  drag.value = { id: event.pointerId, x: event.clientX, width: props.size.width }
}
function move(event: PointerEvent) {
  const start = drag.value
  if (start?.id === event.pointerId) adjust(start.width + sign * (event.clientX - start.x), true)
}
function end(event?: PointerEvent) {
  const start = drag.value
  if (!start || (event && start.id !== event.pointerId)) return
  drag.value = undefined
  if (handle.value?.hasPointerCapture(start.id)) handle.value.releasePointerCapture(start.id)
  // 取消、未移动及双击前的单击都不把当前受限宽度当成用户偏好。
  if (event?.type === 'pointerup' && props.size.width !== start.width) emit('resize', props.side, props.size.width)
  else emit('resize', props.side, undefined, true)
}
function key(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
  if (drag.value) {
    if (event.key !== 'Escape') return
    end()
  } else if (event.key === 'Enter') emit('resize', props.side)
  else if (event.key === 'Home') adjust(props.size.min)
  else if (event.key === 'End') adjust(props.size.max)
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const step = (event.shiftKey ? 32 : 8) * (event.key === 'ArrowRight' ? 1 : -1)
    adjust(props.size.width + sign * step)
  } else return
  event.preventDefault()
  event.stopPropagation()
}
useEventListener(window, 'blur', () => end())
onBeforeUnmount(() => end())
</script>

<template>
  <div
    ref="handle"
    role="separator"
    class="design-divider"
    tabindex="0"
    aria-orientation="vertical"
    :aria-label="side === 'left' ? '页面与图层面板宽度' : '属性面板宽度'"
    :aria-controls="'design-' + side"
    :aria-valuemin="size.min"
    :aria-valuemax="size.max"
    :aria-valuenow="size.width"
    :aria-valuetext="size.width + ' 像素'"
    :data-canvas-key-scope="drag ? '' : undefined"
    title="拖动调整宽度，双击重置"
    @pointerdown="begin"
    @pointermove="move"
    @pointerup="end"
    @lostpointercapture="end"
    @pointercancel="end"
    @dblclick="emit('resize', side)"
    @keydown="key"
  />
</template>
