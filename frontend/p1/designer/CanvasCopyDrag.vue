<script setup lang="ts">
import { nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { canvasKeysBlocked } from './canvasKeys'
import { constrainCopy, type CopyOffset, type CopyPoint } from './copyPlacement'
import { measureChildren } from './selectionDrag'
import { measureTransform } from './transform'
import { rotateVector } from './transformRotation'
import type { DesignNode } from './model'

const props = defineProps<{
  origin: (id: string, free: boolean) => CopyPoint | undefined
  viewport: HTMLElement
  sheet: HTMLElement
  selected: DesignNode[]
  zoom: number
  mixed: boolean
}>()
const emit = defineEmits<{ duplicate: [ids: string[], offset: CopyOffset] }>()
const ghost = shallowRef<{ left: number; top: number; width: number; height: number; count: number }>()
let cancel: (() => void) | undefined
let suppress = false
let startedWithAlt = false

function begin(event: PointerEvent) {
  const { viewport, sheet, zoom, selected } = props
  const target = event.target
  if (!(target instanceof Element) || !viewport.contains(target)) return
  suppress = false
  startedWithAlt = event.altKey
  // 只在按下时决定是否复制。普通拖动中按 Alt 仍然只暂停吸附，缩放手柄不在此接管。
  if (cancel || event.defaultPrevented || event.button !== 0 || !event.altKey || event.pointerType === 'touch' ||
      event.ctrlKey || event.metaKey || event.shiftKey || canvasKeysBlocked(document)) return
  const layer = target.closest('.transform-move')
    ? sheet.querySelector<HTMLElement>('.yk-canvas-selected')
    : target.closest<HTMLElement>('.yk-canvas-node')
  if (!layer || !sheet.contains(layer) || layer.closest('[data-locked],.yk-instance-scope,[contenteditable]')) return
  const parent = layer.parentElement
  if (!parent || (parent.dataset.flow !== 'free' && layer.style.position !== 'absolute')) return
  const group = selected.length > 1 && layer.matches('.yk-canvas-selected,.yk-canvas-additional')
  event.preventDefault()
  event.stopPropagation()
  if (group && props.mixed) return
  const ids = group ? selected.map((item) => item.id) : [layer.dataset.nodeId!]
  const frame = measureTransform(sheet, layer, zoom, true)
  if (!frame) return
  const free = !!frame.free
  const cells = measureChildren(parent, new Set(ids))
  const points: CopyPoint[] = []
  if (cells.length !== ids.length) return
  for (const id of ids) {
    const point = props.origin(id, free)
    if (!point) return
    points.push(point)
  }
  const scale = zoom / 100
  const unit = free ? 1 : frame.widthBase / 100
  const limit = free ? Math.min(3200, Math.max(0, frame.widthBase - 32)) : 100
  const angle = frame.space?.angle ?? 0
  const view = viewport.getBoundingClientRect()
  const left = Math.min(...cells.map(({ rect }) => rect.left))
  const top = Math.min(...cells.map(({ rect }) => rect.top))
  const width = Math.max(...cells.map(({ rect }) => rect.right)) - left
  const height = Math.max(...cells.map(({ rect }) => rect.bottom)) - top
  const sx = viewport.scrollLeft
  const sy = viewport.scrollTop
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  const pointer = event.pointerId
  let latest = event
  let raf = 0

  function draw() {
    raf = 0
    const scrollX = viewport.scrollLeft - sx
    const scrollY = viewport.scrollTop - sy
    const delta = rotateVector(
      (latest.clientX - event.clientX + scrollX) / scale, (latest.clientY - event.clientY + scrollY) / scale, -angle,
    )
    const offset = constrainCopy(points, {
      free, limit,
      dx: Math.round(delta.x) / unit,
      dy: Math.round(delta.y),
    })
    const projected = rotateVector(offset.dx * unit, offset.dy, angle)
    ghost.value = {
      left: left - view.left + projected.x * scale - scrollX,
      top: top - view.top + projected.y * scale - scrollY,
      width, height, count: ids.length,
    }
    return offset
  }
  function schedule() {
    if (suppress && !raf) raf = requestAnimationFrame(draw)
  }
  function stop() {
    controller.abort()
    cancelAnimationFrame(raf)
    ghost.value = undefined
    cancel = undefined
    if (viewport.hasPointerCapture(pointer)) viewport.releasePointerCapture(pointer)
  }
  cancel = stop
  window.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer) return
    latest = e
    if (!suppress && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) >= 4) {
      suppress = true
      viewport.setPointerCapture(pointer)
    }
    schedule()
  }, options)
  window.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pointer) return
    if (!suppress) return stop()
    latest = e
    cancelAnimationFrame(raf)
    const offset = draw()
    stop()
    if (!sheet.contains(layer) || (!offset.dx && !offset.dy)) return
    emit('duplicate', ids, offset)
    nextTick(() => sheet.querySelector<HTMLElement>('.yk-canvas-selected')?.focus({ preventScroll: true }))
  }, options)
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    suppress = true
    stop()
  }, options)
  viewport.addEventListener('scroll', schedule, options)
  viewport.addEventListener('lostpointercapture', stop, options)
  window.addEventListener('pointercancel', stop, options)
  window.addEventListener('blur', stop, options)
  window.addEventListener('resize', stop, options)
}

// 在视口的框选与移动监听之前判定手势，未命中的事件保持原路径。
useEventListener(() => props.viewport.parentElement, 'pointerdown', begin, { capture: true })
useEventListener(() => props.viewport, 'click', (event) => {
  // 普通拖动中途按 Alt 是暂停吸附，松手合成的 click 不能再穿透选择底层。
  if (!event.detail || (!suppress && (!event.altKey || startedWithAlt))) return
  event.preventDefault()
  event.stopPropagation()
  suppress = false
}, { capture: true })
watch([() => props.selected, () => props.zoom], () => cancel?.())
onBeforeUnmount(() => cancel?.())
</script>

<template>
  <div v-if="ghost" class="copy-mask" aria-hidden="true" data-canvas-key-scope>
    <div class="copy-outline" :style="{
      left: ghost.left + 'px', top: ghost.top + 'px', width: ghost.width + 'px', height: ghost.height + 'px',
    }">
      <span class="copy-count">复制 {{ ghost.count }} 层</span>
    </div>
  </div>
</template>

<style scoped>
.copy-mask {
  position: absolute;
  grid-area: 2 / 1;
  inset: var(--rail, 0px) 0 0 var(--rail, 0px);
  overflow: hidden;
  pointer-events: none;
  z-index: 9;
}
.copy-outline {
  position: absolute;
  border: 1px dashed var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.copy-count {
  display: inline-block;
  padding: 3px 6px;
  font-size: 12px;
  white-space: nowrap;
  color: var(--surface);
  background: var(--accent);
  border-radius: 4px;
}
</style>
