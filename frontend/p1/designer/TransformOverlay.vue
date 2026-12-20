<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, useId, watch } from 'vue'
import { useEventListener, useMutationObserver, useResizeObserver } from '@vueuse/core'
import { NButton } from 'naive-ui'
import { IconDragArrow } from '@arco-design/web-vue/es/icon'
import type { DesignNode, Device, NodePatch, StyleToken } from './model'
import { deviceStyle } from './canvasStyle'
import { resolveInstance } from './instances'
import { measureTransform, transform, transformPatch, type Handle, type TransformFrame } from './transform'
import { directGrips, directPatch, directRanges, projectGrip, type DirectGrip, type GripPreview } from './transformDirect'
import { projectStyles } from './designSystem'
import DirectHandles from './DirectHandles.vue'
import type { Guide } from './transformRulers'

const props = withDefaults(
  defineProps<{
    node: DesignNode
    source?: DesignNode
    device: Device
    zoom: number
    snap?: boolean
    direct?: boolean
    tokens?: ReadonlyMap<string, StyleToken>
    guides?: readonly Guide[]
  }>(),
  { snap: true },
)
const emit = defineEmits<{ patch: [patch: NodePatch] }>()
const root = shallowRef<HTMLElement>()
const sheet = computed(() => root.value?.closest<HTMLElement>('.design-sheet'))
const layer = shallowRef<HTMLElement>()
const layout = shallowRef<TransformFrame | null>(null)
const resolved = computed(() => props.source ? resolveInstance(props.node, props.source) : props.node)
const style = computed(() => {
  const current = resolved.value
  // 仅投影当前根的令牌，不能把源图层或继承来的值直接写入补丁。
  const root = props.tokens && current.tokenRefs?.length
    ? projectStyles([{ ...current, children: [] }], props.tokens)[0]
    : current
  return deviceStyle(root, props.device)
})
const absolute = computed(() => style.value.position === 'absolute')
const scale = computed(() => props.zoom / 100)
const description = useId()
const grips = shallowRef<DirectGrip[]>([])

const labels = {
  move: '移动图层',
  width: '调整宽度',
  height: '调整最小高度',
  resize: '调整宽度和最小高度',
}
const shortcuts = {
  width: 'ArrowLeft ArrowRight',
  height: 'ArrowUp ArrowDown',
  move: 'ArrowLeft ArrowRight ArrowUp ArrowDown',
  resize: 'ArrowLeft ArrowRight ArrowUp ArrowDown',
}
const handles = computed(() => {
  const result: Handle[] = absolute.value ? ['move', 'width', 'height'] : ['width', 'height']
  const box = layout.value?.box
  if (box && Math.min(box.width, box.height) * scale.value >= 52) result.push('resize')
  return result
})

function selected() {
  const el = sheet.value?.querySelector<HTMLElement>('.yk-canvas-selected')
  if (!el || props.node.locked || el.closest('[data-locked="true"], .yk-canvas-editing')) return
  if (el.dataset.nodeId !== undefined && el.dataset.nodeId !== props.node.id) return
  return el
}

function measure(collectSiblings = false) {
  layer.value = selected()
  const frame =
    sheet.value && layer.value
      ? measureTransform(sheet.value, layer.value, props.zoom, absolute.value, collectSiblings)
      : null
  if (frame) {
    frame.guides = props.guides
    // 即使关闭吸附或用键盘调整，预览也应遵守与渲染相同的最大宽度。
    const remaining = absolute.value ? frame.parent.width - (frame.box.left - frame.parent.left) : frame.widthBase
    frame.maxWidth = Math.min(remaining, style.value.maxWidth || frame.widthBase)
  }
  layout.value = frame
  if (frame && props.direct && layer.value) {
    // 实例的外层仅负责定位；间距属于展开后的真实根图层。
    const content = props.source
      ? layer.value.querySelector<HTMLElement>('.yk-instance-surface > .yk-canvas-node')
      : layer.value
    const bound = props.device === 'desktop' && resolved.value.tokenRefs?.some((ref) => ref.field === 'radius')
    grips.value = content
      ? directGrips(content, frame.box, scale.value, resolved.value.kind, style.value, bound)
      : []
  } else if (grips.value.length) grips.value = []
}

interface Drag {
  button: HTMLElement
  container: HTMLElement
  pointerId: number
  handle: Handle | DirectGrip
  startX: number
  startY: number
  frame: TransformFrame
  latest: PointerEvent
  alt: boolean
}
let drag: Drag | undefined
let pending = 0
type Preview = Partial<ReturnType<typeof transform>> & {
  box: TransformFrame['box']
  direct?: GripPreview
}
const preview = shallowRef<Preview>()
const box = computed(() => preview.value?.box ?? layout.value?.box)
const px = (n: number) => n + 'px'
const readout = shallowRef<{ left: string; top: string; width: string }>()
const distances = computed(() => {
  const horizontal = preview.value?.spanY?.gap
  const vertical = preview.value?.spanX?.gap
  const parts = []
  if (horizontal !== undefined) parts.push('横距 ' + Math.round(horizontal * 10) / 10)
  if (vertical !== undefined) parts.push('纵距 ' + Math.round(vertical * 10) / 10)
  return parts.length ? '同级 ' + parts.join(' · ') + ' px' : ''
})
const spacing = computed(() => {
  if (!layout.value || !box.value) return ''
  const { parent } = layout.value
  const { left, top, width, height } = box.value
  const x = left - parent.left
  const y = top - parent.top
  const right = parent.width - x - width
  const bottom = parent.height - y - height
  return `左 ${Math.round(x)}  上 ${Math.round(y)}  右 ${Math.round(right)}  下 ${Math.round(bottom)}`
})

function reset() {
  if (pending) cancelAnimationFrame(pending)
  pending = 0
  const active = drag
  drag = undefined
  preview.value = undefined
  readout.value = undefined
  active?.button.removeAttribute('data-canvas-key-scope')
  if (active?.button.hasPointerCapture(active.pointerId)) active.button.releasePointerCapture(active.pointerId)
}

function refresh() {
  reset()
  measure()
}

function scheduleMeasure() {
  if (pending || drag) return
  pending = requestAnimationFrame(() => {
    pending = 0
    measure()
  })
}

watch(
  [sheet, () => props.node, () => props.source, () => props.node.locked,
    () => props.device, () => props.zoom, () => props.direct, () => props.guides, style],
  refresh,
  { flush: 'post' },
)
watch(() => props.snap, schedulePreview)
useResizeObserver(() => [sheet.value, layer.value, layer.value?.parentElement], scheduleMeasure)
// 兄弟节点重排或切入文字编辑时，选区可能只换位置或状态，不触发 ResizeObserver。
useMutationObserver(
  sheet,
  (records) => {
    const container = drag?.container
    // 同级布局或归属改变后快照失效，不能按原来的坐标提交。
    if (
      container &&
      records.some(
        ({ target }) =>
          target === container ||
          (target instanceof HTMLElement &&
            target.parentElement === container &&
            target.dataset.nodeId !== undefined),
      )
    )
      return refresh()
    if (records.some(({ target }) => !root.value?.contains(target))) scheduleMeasure()
  },
  { subtree: true, childList: true, attributeFilter: ['class', 'style', 'data-node-id', 'data-locked'] },
)
onBeforeUnmount(reset)

function start(event: PointerEvent, handle: Handle | DirectGrip) {
  if (drag || event.button !== 0) return
  reset()
  measure(typeof handle === 'string' && props.snap)
  const container = layer.value?.parentElement
  if (!layout.value || !sheet.value || !container) return
  const button = event.currentTarget as HTMLElement
  const origin = sheet.value.getBoundingClientRect()
  if (typeof handle !== 'string' && !grips.value.some((g) => g.field === handle.field)) return
  button.setPointerCapture(event.pointerId)
  button.setAttribute('data-canvas-key-scope', '')
  button.focus({ preventScroll: true })
  drag = {
    button,
    container,
    handle,
    pointerId: event.pointerId,
    frame: layout.value,
    latest: event,
    alt: event.altKey,
    startX: event.clientX - origin.left,
    startY: event.clientY - origin.top,
  }
}

function project(active: Drag, event: PointerEvent, rect: DOMRect, alt: boolean): Preview {
  // 以纸张为坐标原点，拖动中滚动画布也不会改变抓取点。
  const s = scale.value
  const dx = (event.clientX - rect.left - active.startX) / s
  const dy = (event.clientY - rect.top - active.startY) / s
  if (typeof active.handle !== 'string')
    return { box: active.frame.box, direct: projectGrip(active.handle, dx, dy) }
  const tolerance = props.snap && !alt ? 6 / s : 0
  return transform(active.frame, active.handle, dx, dy, tolerance)
}

function move(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  drag.latest = event
  drag.alt = event.altKey
  schedulePreview()
}

function positionReadout(
  paper: HTMLElement,
  rect: DOMRect,
  viewport: HTMLElement,
  pointer: PointerEvent,
  { box, spanX, spanY, direct }: Preview,
) {
  const view = viewport.getBoundingClientRect()
  const s = scale.value
  const originX = rect.left + paper.clientLeft * s
  const originY = rect.top + paper.clientTop * s
  const left = view.left + 6
  const top = view.top + 6
  const right = view.left + (viewport.clientWidth || view.width) - 6
  const bottom = view.top + (viewport.clientHeight || view.height) - 6
  const width = Math.min(direct ? 144 : 224, Math.max(0, right - left))
  // 行高 18，内边距共 10；极窄视口为距离与四边留出折行空间。
  const height = direct ? 28 : (distances.value ? 64 : 46) + (width < 210 ? 36 : 0)
  const vertical = spanX?.gap !== undefined ? spanX : { start: box.top, length: box.height }
  const horizontal = spanY?.gap !== undefined ? spanY : { start: box.left, length: box.width }
  const above = Math.min(pointer.clientY - 24, originY + vertical.start * s - 30) - height
  const below = Math.max(pointer.clientY + 24, originY + (vertical.start + vertical.length) * s + 24)
  let x = pointer.clientX - width / 2
  let y = above >= top ? above : below
  if (y + height > bottom) {
    // 高图层优先把提示放在侧边；实在放不下时仍避开指针。
    const after = originX + (horizontal.start + horizontal.length) * s + 24
    const before = originX + horizontal.start * s - width - 24
    if (after + width <= right || before >= left) {
      x = after + width <= right ? after : before
      y = pointer.clientY - height / 2
    } else {
      y = pointer.clientY - height - 24 >= top ? pointer.clientY - height - 24 : pointer.clientY + 24
    }
  }
  return {
    left: px(Math.max(left, Math.min(x, right - width)) - originX),
    top: px(Math.max(top, Math.min(y, bottom - height)) - originY),
    width: px(width),
  }
}

function schedulePreview() {
  if (!drag || pending) return
  pending = requestAnimationFrame(() => {
    pending = 0
    // 拖动过程中仅刷新视口与纸张原点，不重新搜索选区或测量同级。
    if (!drag || !sheet.value?.parentElement || layer.value?.parentElement !== drag.container) return refresh()
    const rect = sheet.value.getBoundingClientRect()
    const viewport = sheet.value.parentElement
    const { latest } = drag
    preview.value = project(drag, latest, rect, drag.alt)
    readout.value = positionReadout(sheet.value, rect, viewport, latest, preview.value)
  })
}
useEventListener(() => sheet.value?.parentElement, 'scroll', schedulePreview, { passive: true })

function commit(result: Preview) {
  const patch = result.direct
    ? directPatch(props.node, props.device, result.direct)
    : transformPatch(props.node, props.device, result.changes ?? {}, style.value)
  if (patch) emit('patch', patch)
}

function finish(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  // 松手可能早于下一帧，必须用 pointerup 的坐标结算。
  const result =
    sheet.value && layer.value?.parentElement === drag.container && selected() === layer.value
      ? project(drag, event, sheet.value.getBoundingClientRect(), event.altKey)
      : null
  refresh()
  if (result) commit(result)
}

function cancel(event: PointerEvent) {
  if (drag && event.pointerId === drag.pointerId) refresh()
}
useEventListener('blur', () => {
  if (drag) refresh()
})
useEventListener(
  ['keydown', 'keyup'],
  (event) => {
    if (!drag) return
    if (event.key === 'Alt') {
      drag.alt = event.type === 'keydown'
      schedulePreview()
    } else if (event.key === 'Escape' && event.type === 'keydown') {
      event.preventDefault()
      refresh()
    }
  },
  { capture: true },
)

function onKey(event: KeyboardEvent, handle: Handle | DirectGrip) {
  if (drag || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  const step = event.shiftKey ? 10 : 1
  const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
  const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
  if (typeof handle !== 'string') {
    if (!dx && !dy && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    event.stopPropagation()
    if (!selected() || !layout.value) return
    const delta = dx || -dy
    const direct = projectGrip(handle, handle.dx * delta, handle.dy * delta)
    if (event.key === 'Home') direct.value = 0
    if (event.key === 'End') direct.value = directRanges[handle.field].max
    commit({ box: layout.value.box, direct })
    return
  }
  if (!dx && !dy) return
  event.preventDefault()
  event.stopPropagation()
  measure()
  const frame = layout.value
  if (!frame) return
  // 内容可能撑高节点，连续按键应能继续调低实际的最小高度。
  const height = handle === 'move' ? frame.box.height : (style.value.minHeight ?? frame.box.height)
  commit(transform({ ...frame, box: { ...frame.box, height } }, handle, dx, dy, 0))
}
</script>

<template>
  <div
    ref="root"
    class="transform-overlay"
    :style="{ '--inverse': 1 / scale }"
    @pointermove="move"
    @pointerup="finish"
    @pointercancel="cancel"
  >
    <template v-if="layout && box">
      <div
        v-if="preview?.spanX && preview.guideX !== undefined"
        class="transform-guide transform-guide-x"
        :class="{ 'transform-peer-guide': preview.spanX.gap !== undefined }"
        :style="{ left: px(preview.guideX), top: px(preview.spanX.start), height: px(preview.spanX.length) }"
        aria-hidden="true"
      />
      <div
        v-if="preview?.spanY && preview.guideY !== undefined"
        class="transform-guide transform-guide-y"
        :class="{ 'transform-peer-guide': preview.spanY.gap !== undefined }"
        :style="{ top: px(preview.guideY), left: px(preview.spanY.start), width: px(preview.spanY.length) }"
        aria-hidden="true"
      />
      <div
        class="transform-box"
        :class="{
          'transform-preview': preview && !preview.direct,
          'transform-narrow': box.width * scale < 52,
          'transform-move-left': box.width * scale < 84 && box.left * scale >= 30,
        }"
        :style="{ left: px(box.left), top: px(box.top), width: px(box.width), height: px(box.height) }"
        role="group"
        aria-label="图层变换"
      >
        <DirectHandles
          v-if="direct"
          :grips="grips"
          :preview="preview?.direct"
          :scale="scale"
          @start="start"
          @cancel="cancel"
          @keydown="onKey"
        />
        <NButton
          v-for="handle in handles"
          :key="handle"
          text
          native-focus-behavior
          class="transform-handle"
          :class="'transform-' + handle"
          :title="labels[handle]"
          :aria-label="labels[handle]"
          :aria-describedby="description"
          :aria-keyshortcuts="shortcuts[handle]"
          @pointerdown.stop.prevent="start($event, handle)"
          @lostpointercapture="cancel"
          @click.stop
          @keydown="onKey($event, handle)"
        >
          <IconDragArrow v-if="handle === 'move'" class="transform-icon" aria-hidden="true" />
          <span v-else class="transform-grip" aria-hidden="true" />
        </NButton>
      </div>
      <div
        :id="description"
        :class="preview ? 'transform-readout' : 'transform-description'"
        :style="preview ? readout : undefined"
        role="status"
        aria-atomic="true"
        :aria-live="preview ? 'off' : 'polite'"
      >
        <strong v-if="preview?.direct">{{ preview.direct.grip.label }} · {{ preview.direct.value }} px</strong>
        <template v-else>
          <strong>{{ Math.round(box.width) }} × {{ Math.round(box.height) }} px</strong>
          <span class="transform-spacing">{{ spacing }}</span>
          <span v-if="distances" class="transform-spacing">{{ distances }}</span>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.transform-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
  user-select: none;
  --unit: calc(1px * var(--inverse));
}
.transform-box,
.transform-guide,
.transform-description,
.transform-readout {
  position: absolute;
  transition-property: none;
}
.transform-preview {
  outline: max(1px, var(--unit)) solid var(--accent);
  background: color-mix(in srgb, var(--accent) 9%, transparent);
}
.transform-guide {
  background: var(--accent);
  box-shadow: 0 0 0 var(--unit) color-mix(in srgb, var(--surface) 65%, transparent);
}
.transform-guide-x {
  width: var(--unit);
  transform: translateX(-50%);
}
.transform-guide-y {
  height: var(--unit);
  transform: translateY(-50%);
}
.transform-peer-guide::before,
.transform-peer-guide::after {
  content: '';
  position: absolute;
  width: calc(5 * var(--unit));
  height: calc(5 * var(--unit));
  transform: translate(-50%, -50%);
  background: var(--accent);
  box-shadow: 0 0 0 var(--unit) var(--surface);
}
.transform-peer-guide::before {
  top: 0;
  left: 0;
}
.transform-peer-guide::after {
  top: 100%;
  left: 100%;
}
.transform-guide-x.transform-peer-guide::before,
.transform-guide-x.transform-peer-guide::after {
  left: 50%;
}
.transform-guide-y.transform-peer-guide::before,
.transform-guide-y.transform-peer-guide::after {
  top: 50%;
}
/* 仅手柄参与命中，命中区和提示在不同画布缩放下保持屏幕尺寸。 */
.transform-box .transform-handle {
  position: absolute;
  transform: translate(-50%, -50%) scale(var(--inverse));
  width: 24px;
  height: 24px;
  padding: 0;
  pointer-events: auto;
  touch-action: none;
  border-radius: 5px;
  outline-offset: 1px;
}
.transform-handle:focus-visible {
  outline: 2px solid var(--accent);
  box-shadow: 0 0 0 1px var(--surface);
}
.transform-width {
  top: 50%;
  left: calc(100% + 6 * var(--unit));
  cursor: ew-resize;
}
.transform-height {
  left: 50%;
  top: calc(100% + 8 * var(--unit));
  cursor: ns-resize;
}
/* 命中区域偏向外侧，仍将标记对准边缘，短文本中央可双击进入编辑。 */
.transform-width .transform-grip {
  transform: translateX(-6px);
}
@media (max-width: 900px) {
  /* 窄屏画布两侧各留 12px，整宽图层的 24px 手柄不能再向外偏移。 */
  .transform-width {
    left: 100%;
  }
  .transform-width .transform-grip {
    transform: none;
  }
}
.transform-height .transform-grip {
  transform: translateY(-8px);
}
.transform-narrow .transform-height {
  top: max(calc(100% + 8 * var(--unit)), calc(50% + 27 * var(--unit)));
}
.transform-resize {
  top: 100%;
  left: 100%;
  cursor: nwse-resize;
}
.transform-box .transform-move {
  top: calc(-13 * var(--unit));
  left: max(calc(12 * var(--unit)), calc(100% - 19 * var(--unit)));
  cursor: move;
  background-color: var(--accent);
  color: var(--surface);
  box-shadow:
    0 0 0 1px var(--surface),
    var(--shadow);
}
.transform-move-left .transform-move {
  left: calc(-15 * var(--unit));
}
.transform-icon {
  width: 18px;
  height: 18px;
  flex: none;
}
.transform-grip {
  display: block;
  flex: none;
  box-sizing: border-box;
  width: 10px;
  height: 10px;
  border: 2px solid var(--accent);
  border-radius: 2px;
  background: var(--surface);
  box-shadow: 0 0 0 1px var(--surface);
}
.transform-handle:is(:hover, :focus-visible, :active) .transform-grip {
  background: var(--accent);
}
.transform-description {
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.transform-readout {
  box-sizing: border-box;
  /* 抵消纸张 zoom，避免 transform 缩小后未缩放的布局盒撑大滚动区域。 */
  zoom: var(--inverse);
  overflow-wrap: anywhere;
  padding: 5px 6px;
  background: var(--ink);
  color: var(--surface);
  box-shadow: var(--shadow);
  border-radius: 5px;
  text-align: center;
  font: 12px/18px var(--font);
  font-variant-numeric: tabular-nums;
}
.transform-spacing {
  display: block;
  white-space: pre-wrap;
}
</style>
