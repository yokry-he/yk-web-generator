<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { useEventListener, useMutationObserver, useResizeObserver } from '@vueuse/core'
import { NButton } from 'naive-ui'
import { IconClose } from '@arco-design/web-vue/es/icon'

const props = defineProps<{ sheet: HTMLElement; viewport: HTMLElement; zoom: number }>()
const emit = defineEmits<{ close: [] }>()
const track = shallowRef<HTMLElement>()
const canvas = shallowRef<HTMLCanvasElement>()
const focused = shallowRef(false)
const surface = computed(() => props.sheet.querySelector<HTMLElement>('.yk-canvas-design'))
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const percent = (n: number) => n * 100 + '%'

interface Bounds {
  left: number
  top: number
  width: number
  height: number
}

interface Layer extends Bounds {
  selected: boolean
  section: boolean
}

let paper: Bounds | undefined
const view = shallowRef<Bounds>()
const frameStyle = computed(() => {
  const rect = view.value
  if (rect) return {
    '--view-left': percent(rect.left), '--view-top': percent(rect.top),
    width: percent(rect.width), height: percent(rect.height),
  }
})
const location = computed(() => {
  const rect = view.value
  if (!rect) return ''
  const range = (start: number, length: number) =>
    Math.round(start * 100) + '% 至 ' + Math.round((start + length) * 100) + '%'
  return '横向 ' + range(rect.left, rect.width) + '，纵向 ' + range(rect.top, rect.height)
})

// 只使用缩放后的屏幕像素。纸张在滚动内容中的原点包含居中留白、内边距和当前滚动量。
function measure() {
  const { sheet, viewport } = props
  const page = sheet.getBoundingClientRect()
  const port = viewport.getBoundingClientRect()
  const bounds = {
    left: page.left - port.left - viewport.clientLeft + viewport.scrollLeft,
    top: page.top - port.top - viewport.clientTop + viewport.scrollTop,
    width: page.width, height: page.height,
  }
  const layers: Layer[] = []
  const nodes = surface.value?.querySelectorAll<HTMLElement>('.yk-canvas-node[data-node-id]') ?? []
  for (const node of nodes) {
    // 实例只取外壳；自由定位内容可能超出未被撑高的纸张，仍需纳入导航范围。
    if (node.closest('.yk-instance-scope,[hidden]') || node.style.visibility === 'hidden') continue
    const rect = node.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    const left = rect.left - page.left
    const top = rect.top - page.top
    bounds.width = Math.max(bounds.width, left + rect.width)
    bounds.height = Math.max(bounds.height, top + rect.height)
    layers.push({
      left, top, width: rect.width, height: rect.height,
      section: node.classList.contains('yk-canvas-section'),
      selected: node.matches('.yk-canvas-selected,.yk-canvas-additional'),
    })
  }
  paper = bounds.width > 0 && bounds.height > 0 ? bounds : undefined
  paint(layers)
}

function paint(layers: Layer[]) {
  const el = canvas.value
  const ctx = el?.getContext('2d')
  if (!el || !ctx) return
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  const width = el.clientWidth
  const height = el.clientHeight
  el.width = Math.round(width * ratio)
  el.height = Math.round(height * ratio)
  if (!paper || !width || !height) return
  ctx.scale(ratio, ratio)
  const sx = width / paper.width
  const sy = height / paper.height
  // 按页面顺序绘制，最后描出选区。最细的线条也保留一个屏幕像素。
  for (const layer of layers) {
    ctx.fillStyle = layer.section ? '#52688a24' : '#536d91a8'
    ctx.fillRect(layer.left * sx, layer.top * sy, Math.max(1, layer.width * sx), Math.max(1, layer.height * sy))
  }
  ctx.strokeStyle = '#008774'
  ctx.lineWidth = 1.5
  for (const layer of layers) {
    if (layer.selected)
      ctx.strokeRect(layer.left * sx, layer.top * sy, Math.max(1, layer.width * sx), Math.max(1, layer.height * sy))
  }
}

function updateView() {
  if (!paper) {
    view.value = undefined
    return
  }
  const { viewport } = props
  const x = viewport.scrollLeft - paper.left
  const y = viewport.scrollTop - paper.top
  const left = clamp(x / paper.width)
  const top = clamp(y / paper.height)
  view.value = {
    left, top,
    width: clamp((x + viewport.clientWidth) / paper.width) - left,
    height: clamp((y + viewport.clientHeight) / paper.height) - top,
  }
}

let pending = 0
let dirty = false
// 滚动只移动视野框，绝不遍历图层。合并同一帧的布局和内容变更，忽略变换预览等辅助层。
function schedule() {
  if (pending) return
  pending = requestAnimationFrame(() => {
    pending = 0
    if (dirty) measure()
    dirty = false
    updateView()
  })
}
function invalidate() {
  dirty = true
  schedule()
}
onMounted(invalidate)
watch(() => props.zoom, invalidate, { flush: 'post' })
useResizeObserver(() => [props.sheet, props.viewport, track.value], invalidate)
useMutationObserver(surface, invalidate, {
  subtree: true, childList: true, characterData: true,
  attributeFilter: ['style', 'class', 'hidden', 'data-node-id'],
})
useEventListener(surface, 'load', invalidate, { capture: true })
useEventListener(() => props.viewport, 'scroll', schedule, { passive: true })

interface Drag {
  id: number
  offsetX: number
  offsetY: number
}
let drag: Drag | undefined

function point(event: PointerEvent) {
  const rect = track.value?.getBoundingClientRect()
  if (!rect?.width || !rect.height || !paper) return
  return {
    x: paper.left + (event.clientX - rect.left) * paper.width / rect.width,
    y: paper.top + (event.clientY - rect.top) * paper.height / rect.height,
  }
}

function start(event: PointerEvent) {
  if (drag || event.button !== 0 || !track.value) return
  const p = point(event)
  if (!p) return
  const v = props.viewport
  const dx = p.x - v.scrollLeft
  const dy = p.y - v.scrollTop
  // 抓住已有视野框时保留抓点；点击框外直接居中，随后可继续拖动。
  const inside = (event.target instanceof Element && event.target.classList.contains('minimap-view')) ||
    (dx >= 0 && dx <= v.clientWidth && dy >= 0 && dy <= v.clientHeight)
  track.value.focus({ preventScroll: true })
  track.value.setPointerCapture(event.pointerId)
  drag = {
    id: event.pointerId,
    offsetX: inside ? dx : v.clientWidth / 2,
    offsetY: inside ? dy : v.clientHeight / 2,
  }
  if (!inside) move(event)
}

function move(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const p = point(event)
  if (p) props.viewport.scrollTo(p.x - drag.offsetX, p.y - drag.offsetY)
}

function cancel(event?: PointerEvent) {
  if (!drag || (event && event.pointerId !== drag.id)) return
  const id = drag.id
  drag = undefined
  if (track.value?.hasPointerCapture(id)) track.value.releasePointerCapture(id)
}

function finish(event: PointerEvent) {
  move(event)
  cancel(event)
}
useEventListener(window, 'blur', () => cancel())
onBeforeUnmount(() => {
  cancel()
  if (pending) cancelAnimationFrame(pending)
})
function close() {
  cancel()
  emit('close')
  surface.value?.focus({ preventScroll: true })
}

function onKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  const v = props.viewport
  const step = event.shiftKey ? 0.5 : 0.1
  let x = v.scrollLeft
  let y = v.scrollTop
  switch (event.key) {
    case 'ArrowLeft': x -= v.clientWidth * step; break
    case 'ArrowRight': x += v.clientWidth * step; break
    case 'ArrowUp': y -= v.clientHeight * step; break
    case 'ArrowDown': y += v.clientHeight * step; break
    case 'PageUp': y -= v.clientHeight; break
    case 'PageDown': y += v.clientHeight; break
    case 'Home': y = 0; break
    case 'End': y = v.scrollHeight; break
    default: return
  }
  event.preventDefault()
  event.stopPropagation()
  v.scrollTo(x, y)
}
</script>

<template>
  <aside
    class="canvas-minimap" aria-label="画布小地图"
    :data-canvas-key-scope="focused ? '' : undefined"
    @focusin="focused = true" @focusout="focused = false"
    @keydown.esc.stop.prevent="close"
  >
    <strong class="minimap-title">小地图</strong>
    <div
      ref="track" class="minimap-track" tabindex="0" role="group" aria-label="小地图定位"
      :aria-description="location" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown PageUp PageDown Home End Escape"
      @keydown="onKey"
      @pointerdown.stop.prevent="start" @pointermove="move" @pointerup="finish"
      @pointercancel="cancel" @lostpointercapture="cancel"
    >
      <canvas ref="canvas" class="minimap-layers" aria-hidden="true" />
      <div v-if="view" class="minimap-view" :style="frameStyle" aria-hidden="true" />
    </div>
    <NButton quaternary class="minimap-close" aria-label="关闭小地图" title="关闭小地图" @click="close">
      <template #icon><IconClose /></template>
    </NButton>
  </aside>
</template>

<style scoped>
.canvas-minimap {
  grid-area: 2 / 1;
  align-self: end;
  justify-self: end;
  z-index: 7;
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 4px;
  margin: 16px;
  padding: 4px 8px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow);
}
.minimap-title {
  font-size: 12px;
}
.minimap-close.n-button {
  grid-area: 1 / 2;
  width: 28px;
  height: 28px;
  padding: 0;
}
.minimap-track {
  grid-column: 1 / -1;
  position: relative;
  width: 148px;
  height: min(208px, 30dvh);
  background: white;
  box-shadow: 0 0 0 1px var(--line);
  border-radius: 3px;
  overflow: clip;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.minimap-track:focus-visible,
.minimap-close:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.minimap-layers,
.minimap-view {
  position: absolute;
  transition-property: none;
}
.minimap-layers {
  inset: 0;
  width: 100%;
  height: 100%;
}
.minimap-view {
  /* 极长页面的真实视野可能不足 1px，保留可见标记，同时让底边和右边留在地图内。 */
  left: min(100% - 4px, var(--view-left));
  top: min(100% - 4px, var(--view-top));
  min-width: 4px;
  min-height: 4px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  box-shadow: inset 0 0 0 2px var(--accent), 0 0 0 300px #15233d30;
  cursor: grab;
}
.minimap-track:active,
.minimap-track:active .minimap-view {
  cursor: grabbing;
}
/* 窄屏使用独立的第三行，保留工具栏和滚动视口的全部命中区域。 */
@media (max-width: 600px), (max-height: 460px) {
  .canvas-minimap {
    grid-area: 3 / 1;
    justify-self: stretch;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 12px;
    margin: 0;
    padding: 8px 12px max(8px, env(safe-area-inset-bottom));
    border-width: 1px 0 0;
    border-radius: 0;
    box-shadow: none;
  }
  .minimap-track {
    grid-area: 1 / 2;
    width: 100%;
    height: clamp(48px, 14dvh, 112px);
  }
  .minimap-close.n-button {
    grid-area: 1 / 3;
    width: 36px;
    height: 36px;
  }
}
</style>
