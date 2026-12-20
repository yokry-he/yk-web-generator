<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useEventListener, useMutationObserver, useResizeObserver } from '@vueuse/core'
import { canvasKeysBlocked } from './canvasKeys'
import { measureChildren } from './selectionDrag'
import { selectionTransform } from './selectionTransform'
import SmartGapMarks from './smartGapMarks.vue'
import { measureTransform, type Handle, type TransformFrame } from './transform'
import type { Command, DesignNode, Device } from './model'
import type { Guide } from './transformRulers'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  viewport: HTMLElement
  sheet: HTMLElement
  selected: DesignNode[]
  sources: ReadonlyMap<string, DesignNode>
  device: Device
  zoom: number
  snap?: boolean
  guides?: readonly Guide[]
}>()
const emit = defineEmits<{ start: [event: PointerEvent, handle: Handle]; cancel: []; command: [cmd: Command] }>()
// 框选完成后可能立刻开始拖动。手势与预览同步就绪，只延迟加载缩放手柄。
const SelectionHandles = defineAsyncComponent(() => import('./SelectionHandles.vue'))
const scale = computed(() => props.zoom / 100)
type Projection = ReturnType<NonNullable<ReturnType<typeof selectionTransform>>>
const preview = shallowRef<Projection>()
const label = shallowRef('')
const origin = shallowRef({ x: 0, y: 0, viewLeft: 0, viewTop: 0, height: 0 })
const observed = shallowRef<HTMLElement[]>([])
const layout = shallowRef<TransformFrame['box']>()
const box = computed(() => preview.value?.box ?? layout.value)
const px = (v: number) => v + 'px'
const precise = (v: number) => Math.round(v * 100) / 100
const left = (v: number) => origin.value.x + v * scale.value
const top = (v: number) => origin.value.y + v * scale.value
const size = computed(() => box.value ? precise(box.value.width) + ' × ' + precise(box.value.height) + ' px' : '')
const readoutTop = computed(() => {
  const p = preview.value
  if (!p) return
  let first = p.box.top
  let last = first + p.box.height
  for (const gap of p.gaps) {
    if (gap.axis !== 'y') continue
    first = Math.min(first, gap.start)
    last = Math.max(last, gap.end)
  }
  const above = top(first) - 88
  const below = top(last) + 26
  return px(above >= 4 || below + 64 > origin.value.height ? Math.max(4, above) : below)
})

function locate() {
  const { sheet, viewport } = props
  const view = viewport.getBoundingClientRect()
  const paper = sheet.getBoundingClientRect()
  origin.value = {
    x: paper.left - view.left + sheet.clientLeft * scale.value,
    y: paper.top - view.top + sheet.clientTop * scale.value,
    viewLeft: view.left, viewTop: view.top, height: view.height,
  }
  return { x: paper.left + sheet.clientLeft * scale.value, y: paper.top + sheet.clientTop * scale.value }
}
function measure(snap = false) {
  const { x: ox, y: oy } = locate()
  const { sheet, selected, zoom } = props
  const first = sheet.querySelector<HTMLElement>('.yk-canvas-selected')
  const parent = first?.parentElement
  if (!first || !parent || parent.closest('[data-locked="true"],.yk-instance-scope')) return
  const frame = measureTransform(sheet, first, zoom, true)
  // 旋转父级的局部坐标轴与视口不同，不能把屏幕上的位移当成父级的偏移。
  if (!frame || frame.space) return
  const ids = new Set(selected.map(n => n.id))
  const cells = measureChildren(parent, ids)
  if (cells.length !== selected.length || !ids.has(first.dataset.nodeId ?? '')) return
  const s = scale.value
  const x = Math.min(...cells.map(c => c.rect.left))
  const y = Math.min(...cells.map(c => c.rect.top))
  frame.box = {
    left: (x - ox) / s, top: (y - oy) / s,
    width: (Math.max(...cells.map(c => c.rect.right)) - x) / s,
    height: (Math.max(...cells.map(c => c.rect.bottom)) - y) / s,
  }
  const targets = [sheet, parent]
  let selectedIndex = 0
  const peers: TransformFrame['box'][] = []
  for (const el of parent.children) {
    if (!(el instanceof HTMLElement) || !el.dataset.nodeId) continue
    if (ids.has(el.dataset.nodeId)) {
      const cell = cells[selectedIndex++]
      if (cell?.id !== el.dataset.nodeId) return
      // 旋转层的外接矩形仅用于画选框。用原布局宽高乘等比倍率，不写回外接矩形。
      if (parseFloat(el.style.rotate)) {
        const css = getComputedStyle(el)
        cell.layoutSize = { width: parseFloat(css.width), height: parseFloat(css.height) }
      }
      targets.push(el)
    } else if (snap && !el.hidden && el.style.visibility !== 'hidden' && el.style.opacity !== '0') {
      const rect = el.getBoundingClientRect()
      if (rect.width && rect.height)
        peers.push({ left: (rect.left - ox) / s, top: (rect.top - oy) / s, width: rect.width / s, height: rect.height / s })
    }
  }
  if (targets.length !== observed.value.length || targets.some((n, i) => n !== observed.value[i])) observed.value = targets
  frame.siblings = peers
  frame.guides = props.guides
  return { frame, cells }
}

function plan(handle: Handle, snap: boolean) {
  const snapshot = measure(snap)
  if (!snapshot) return
  const { frame, cells } = snapshot
  const make = (centered: boolean) =>
    selectionTransform(props.selected, cells, props.device, props.sources, frame, scale.value, handle, centered)
  const normal = make(false)
  if (!normal) return
  const center = handle === 'move' ? normal : make(true)
  return { frame, normal, center, uniform: cells.some(c => c.layoutSize) }
}
let replay: (() => void) | undefined
function prepare(handle: Handle) {
  const p = plan(handle, props.snap !== false)
  if (!p) return
  const move = handle === 'move'
  const start = origin.value
  const { viewport } = props
  const draw = (dx: number, dy: number, keys: PointerEvent | KeyboardEvent) => {
    // CanvasSelection 已计入画布自身滚动，只需补偿窗口滚动造成的视口位移。
    dx += (start.viewLeft - origin.value.viewLeft) / scale.value
    dy += (start.viewTop - origin.value.viewTop) / scale.value
    const centered = !move && (keys.metaKey || keys.ctrlKey)
    const project = centered && p.center ? p.center : p.normal
    const proportional = !move && (p.uniform || keys.shiftKey)
    const result = project(move ? Math.round(dx) : dx, move ? Math.round(dy) : dy, {
      proportional,
      tolerance: props.snap !== false && !keys.altKey ? 6 / scale.value : 0,
    })
    preview.value = result
    label.value = move
      ? '位移 X ' + precise(result.box.left - p.frame.box.left) + ' · Y ' + precise(result.box.top - p.frame.box.top) + ' px'
      : [proportional && '等比', centered && '居中'].filter(Boolean).join(' · ')
    return result.command
  }
  return (dx: number, dy: number, keys: PointerEvent | KeyboardEvent) => {
    const { scrollLeft, scrollTop } = viewport
    replay = () => draw(dx + (viewport.scrollLeft - scrollLeft) / scale.value,
      dy + (viewport.scrollTop - scrollTop) / scale.value, keys)
    return draw(dx, dy, keys)
  }
}
function reset() {
  replay = undefined
  preview.value = undefined
}
defineExpose({ prepare, reset })

function key(event: KeyboardEvent, handle: Exclude<Handle, 'move'>) {
  if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || canvasKeysBlocked(document)) return
  const step = event.shiftKey ? 10 : 1
  const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
  const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
  if (!dx && !dy) return
  event.preventDefault()
  event.stopPropagation()
  const p = plan(handle, false)
  const cmd = p?.normal(dx, dy, { proportional: p.uniform }).command()
  if (cmd) emit('command', cmd)
}
let raf = 0
function refresh() {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  if (preview.value) return
  layout.value = plan('move', false)?.frame.box
}
function schedule() {
  if (!raf && !preview.value) raf = requestAnimationFrame(refresh)
}
watch([() => props.selected, () => props.device, () => props.zoom, () => props.sheet, () => props.sources],
  refresh, { flush: 'post', immediate: true })
useEventListener('scroll', event => {
  if (event.target instanceof Element && !event.target.contains(props.viewport)) return
  locate()
  replay?.()
}, { passive: true, capture: true })
useResizeObserver(observed, schedule)
useMutationObserver(() => props.sheet, (records) => {
  const parent = observed.value[1]
  if (preview.value && records.some(({ target }) =>
    target === parent || target === props.sheet || target.parentElement === parent)) emit('cancel')
  schedule()
}, { subtree: true, childList: true, attributeFilter: ['data-node-id', 'data-flow', 'data-locked', 'style'] })
onBeforeUnmount(() => cancelAnimationFrame(raf))

</script>

<template>
  <div v-if="box" class="selection-mask" :data-canvas-key-scope="preview ? '' : undefined">
    <div class="selection-bounds" :class="{ 'pick-box pick-moving': preview }" role="group"
      :aria-label="'多选图层变换，' + size"
      :style="{ left: px(left(box.left)), top: px(top(box.top)), width: px(box.width * scale), height: px(box.height * scale) }">
      <SelectionHandles :box="box" :scale="scale" @start="(event, handle) => emit('start', event, handle)" @resize-key="key" />
    </div>
    <template v-if="preview">
      <div v-for="line in preview.lines" :key="line.axis" class="selection-line"
        :style="line.axis === 'x'
          ? { left: px(left(line.at)), top: px(top(line.start)), height: px(line.length * scale) }
          : { left: px(left(line.start)), top: px(top(line.at)), width: px(line.length * scale) }" />
      <SmartGapMarks v-if="preview.gaps.length" :gaps="preview.gaps" :origin="origin" :scale="scale" />
      <span class="selection-readout"
        :style="{ left: 'clamp(4px,' + px(left(box.left)) + ',100% - 208px)',
          top: 'clamp(4px,' + readoutTop + ',100% - 68px)' }">
        <strong>{{ size }}</strong>
        <span>画布 X {{ precise(box.left) }} · Y {{ precise(box.top) }} px</span>
        <span v-if="label">{{ label }}</span>
      </span>
    </template>
  </div>
</template>

<style scoped>
.selection-mask {
  grid-area: 2 / 1;
  position: absolute;
  inset: var(--rail, 0px) 0 0 var(--rail, 0px);
  overflow: clip;
  pointer-events: none;
  z-index: 9;
}
.selection-bounds {
  position: absolute;
  outline: 1px solid var(--accent);
}
.pick-moving {
  outline-style: dashed;
  background: color-mix(in srgb, var(--accent) 5%, transparent);
}
.selection-line {
  position: absolute;
  min-width: 1px;
  min-height: 1px;
  background: var(--accent);
}
.selection-readout {
  position: absolute;
  display: grid;
  text-align: center;
  padding: 4px 6px;
  background: var(--ink);
  color: var(--surface);
  border-radius: 4px;
  font: 12px/18px var(--font);
  font-variant-numeric: tabular-nums;
  max-width: min(200px, 100% - 8px);
  overflow-wrap: anywhere;
}
</style>
