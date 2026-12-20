<script setup lang="ts">
import { nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { intersecting, measureChildren } from './selectionDrag'
import type { Handle } from './transform'
import type { Guide } from './transformRulers'
import type { Command, DesignNode, Device } from './model'

import SelectionTransform from './SelectionTransform.vue'

const group = shallowRef<InstanceType<typeof SelectionTransform>>()
const props = defineProps<{
  viewport: HTMLElement
  sheet: HTMLElement
  selected: DesignNode[]
  sources: ReadonlyMap<string, DesignNode>
  device: Device
  zoom: number
  enabled: boolean
  multi: boolean
  mixed: boolean
  locked?: boolean
  snap?: boolean
  guides?: readonly Guide[]
}>()
const emit = defineEmits<{ select: [ids: string[], extend: boolean]; command: [cmd: Command] }>()
const outline = shallowRef<{
  left: number
  top: number
  width: number
  height: number
  label: string
}>()
let cancel: (() => void) | undefined
let suppress = false
const capture = { capture: true }
function begin(e: PointerEvent, handle?: Handle) {
  suppress = false
  if (
    !props.enabled ||
    cancel ||
    e.defaultPrevented ||
    !e.isPrimary ||
    e.button !== 0 ||
    (!handle && e.pointerType === 'touch')
  )
    return
  const target = e.target
  if (
    !(target instanceof Element) ||
    (!handle && target.closest('button,input,textarea,[contenteditable],.transform-handle,.direct-grip'))
  )
    return
  const { viewport, sheet, selected, zoom } = props
  const surface = sheet.querySelector<HTMLElement>('.yk-canvas-design')
  if (!surface || (!handle && target !== viewport && target !== sheet && !surface.contains(target))) return
  const layer =
    target.closest<HTMLElement>('.yk-instance-scope')?.closest<HTMLElement>('.yk-canvas-node') ??
    target.closest<HTMLElement>('.yk-canvas-node')
  const extend = e.shiftKey || e.metaKey || e.ctrlKey
  const moving =
    !extend && !props.mixed && selected.length > 1 && layer?.matches('.yk-canvas-selected, .yk-canvas-additional')
  if (!moving && layer && !props.multi) return
  const parent = !layer ? surface : !moving && layer.dataset.flow ? layer : layer.parentElement
  if (!parent || parent.closest('[data-locked="true"]')) return
  const bounds = viewport.getBoundingClientRect()
  const right = bounds.left + viewport.clientWidth
  const bottom = bounds.top + viewport.clientHeight
  if (e.clientX >= right || e.clientY >= bottom) return
  const transform = handle || (moving ? 'move' : undefined)
  const cells = transform ? [] : measureChildren(parent)
  const project = transform && group.value?.prepare(transform)
  if (!project && !cells.length) return
  e.preventDefault()
  e.stopPropagation()
  const scale = zoom / 100
  const originX = viewport.scrollLeft
  const originY = viewport.scrollTop
  let keys: PointerEvent | KeyboardEvent = e
  if (handle) {
    const button = e.currentTarget as HTMLElement
    button.focus({ preventScroll: true })
    viewport.setPointerCapture(e.pointerId)
  }
  let clientX = e.clientX,
    clientY = e.clientY
  let raf = 0
  let ids: string[] = []
  let commit: (() => Command | undefined) | undefined
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }

  function draw() {
    const sx = viewport.scrollLeft - originX,
      sy = viewport.scrollTop - originY
    const dx = clientX - e.clientX + sx,
      dy = clientY - e.clientY + sy
    if (project) {
      commit = project(dx / scale, dy / scale, keys)
      return
    }
    const left = e.clientX + Math.min(0, dx),
      top = e.clientY + Math.min(0, dy)
    ids = intersecting(cells, left, top, left + Math.abs(dx), top + Math.abs(dy)).map((c) => c.id)
    outline.value = {
      left: left - sx - bounds.left,
      top: top - sy - bounds.top,
      width: Math.abs(dx),
      height: Math.abs(dy),
      label: ids.length + ' 层',
    }
  }
  function tick() {
    raf = 0
    const edge = (p: number, low: number, high: number) => (p < low + 18 ? -12 : p > high - 18 ? 12 : 0)
    const left = viewport.scrollLeft,
      top = viewport.scrollTop
    viewport.scrollBy(edge(clientX, bounds.left, right), edge(clientY, bounds.top, bottom))
    draw()
    if (left !== viewport.scrollLeft || top !== viewport.scrollTop) raf = requestAnimationFrame(tick)
  }
  function stop() {
    controller.abort()
    if (raf) cancelAnimationFrame(raf)
    outline.value = undefined
    group.value?.reset()
    cancel = undefined
    if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId)
  }
  cancel = stop
  window.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerId !== e.pointerId) return
      clientX = event.clientX
      clientY = event.clientY
      keys = event
      if (!handle && !suppress && Math.hypot(clientX - e.clientX, clientY - e.clientY) < 4) return
      if (!suppress) {
        suppress = true
        viewport.setPointerCapture(e.pointerId)
      }
      if (!raf) raf = requestAnimationFrame(tick)
    },
    options,
  )
  window.addEventListener(
    'pointerup',
    (event) => {
      if (event.pointerId !== e.pointerId) return
      if (!suppress && !handle) return stop()
      clientX = event.clientX
      clientY = event.clientY
      keys = event
      suppress = true
      draw()
      stop()
      const command = commit?.()
      if (command) emit('command', command)
      else if (!project) emit('select', ids, extend)
      if (!handle) nextTick(() => surface?.querySelector<HTMLElement>('.yk-canvas-selected')?.focus({ preventScroll: true }))
    },
    options,
  )
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        suppress = true
        stop()
      }
    },
    options,
  )
  function modifier(event: KeyboardEvent) {
    if (!project || !suppress || !['Shift', 'Alt', 'Control', 'Meta'].includes(event.key)) return
    keys = event
    if (!raf) raf = requestAnimationFrame(tick)
  }
  window.addEventListener('keydown', modifier, options)
  window.addEventListener('keyup', modifier, options)
  window.addEventListener('pointercancel', event => {
    if (event.pointerId === e.pointerId) stop()
  }, options)
  viewport.addEventListener(
    'lostpointercapture',
    (event) => {
      if (event.target === viewport && event.pointerId === e.pointerId) stop()
    },
    options,
  )
  window.addEventListener('blur', stop, { signal: controller.signal })
  window.addEventListener('resize', stop, { signal: controller.signal })
}
useEventListener(() => props.viewport, 'pointerdown', event => begin(event), capture)
useEventListener(
  () => props.viewport,
  'click',
  (event) => {
    if (suppress && event.detail) {
      event.preventDefault()
      event.stopPropagation()
      suppress = false
    }
  },
  capture,
)
watch([() => props.enabled, () => props.zoom, () => props.selected, () => props.device, () => props.multi,
  () => props.locked, () => props.mixed, () => props.sources, () => props.sheet, () => props.viewport], () =>
  cancel?.(),
)
onBeforeUnmount(() => cancel?.())
</script>
<template>
  <SelectionTransform
    v-if="enabled && !locked && !mixed && selected.length > 1"
    ref="group"
    v-bind="props"
    @start="begin"
    @cancel="cancel?.()"
    @command="emit('command', $event)"
  />
  <div v-if="outline" class="pick-mask" data-canvas-key-scope aria-hidden="true">
    <div
      class="pick-box"
      :style="{
        left: outline.left + 'px',
        top: outline.top + 'px',
        width: outline.width + 'px',
        height: outline.height + 'px',
      }"
    >
      <span class="pick-count">{{ outline.label }}</span>
    </div>
  </div>
</template>
<style scoped>
.pick-mask {
  grid-area: 2 / 1;
  position: absolute;
  inset: var(--rail, 0px) 0 0 var(--rail, 0px);
  overflow: hidden;
  pointer-events: none;
  z-index: 9;
}
.pick-box {
  position: absolute;
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.pick-count {
  position: absolute;
  top: 4px;
  left: 4px;
  white-space: nowrap;
  color: var(--surface);
  background: var(--accent);
  padding: 3px 6px;
  font-size: 12px;
  border-radius: 4px;
  font-variant-numeric: tabular-nums;
}
</style>
