<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, useId, watch } from 'vue'
import { useEventListener, useMutationObserver, useResizeObserver } from '@vueuse/core'
import { NButton } from 'naive-ui'
import { IconDragArrow, IconRotateRight } from '@arco-design/web-vue/es/icon'
import type { DesignNode, Device, NodePatch, StyleToken } from './model'
import { deviceStyle } from './canvasStyle'
import { canvasKeysBlocked } from './canvasKeys'
import { resolveInstance } from './instances'
import { measureTransform, pixelHeight, resizeDirections, transform, transformPatch, type Handle, type TransformFrame } from './transform'
import { rotateVector, rotationAngle, rotationCenter } from './transformRotation'
import { directGrips, directPatch, directRanges, pairGrip, projectGrip, type DirectGrip, type GripPreview } from './transformDirect'
import { projectStyles } from './designSystem'
import DirectHandles from './DirectHandles.vue'
import SmartGapMarks from './smartGapMarks.vue'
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
const absolute = computed(() => style.value.position === 'absolute' || layout.value?.free)
const scale = computed(() => props.zoom / 100)
const description = useId()
const grips = shallowRef<DirectGrip[]>([])

const labels: Record<Handle, string> = {
  move: '移动图层',
  width: '调整宽度',
  height: '调整最小高度',
  resize: '调整宽度和最小高度',
  left: '从左侧调整宽度',
  top: '从上方调整最小高度',
  'top-left': '从左上角调整宽度和最小高度',
  'top-right': '从右上角调整宽度和最小高度',
  'bottom-left': '从左下角调整宽度和最小高度',
}
function handleLabel(handle: Handle) {
  return layout.value && pixelHeight(layout.value) ? labels[handle].replace('最小高度', '高度') : labels[handle]
}
function shortcuts(handle: Handle) {
  if (handle === 'left' || handle === 'width') return 'ArrowLeft ArrowRight'
  if (handle === 'top' || handle === 'height') return 'ArrowUp ArrowDown'
  return 'ArrowLeft ArrowRight ArrowUp ArrowDown'
}
const handles = computed(() => {
  if (absolute.value) return ['move', ...Object.keys(resizeDirections)] as Handle[]
  const result: Handle[] = ['width', 'height']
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
      ? measureTransform(sheet.value, layer.value, props.zoom, style.value.position === 'absolute', collectSiblings)
      : null
  if (frame) {
    frame.guides = props.guides
    // 即使关闭吸附或用键盘调整，预览也应遵守与渲染相同的最大宽度。
    frame.positioned = !!frame.free || style.value.position === 'absolute'
    frame.widthMode = style.value.widthMode
    frame.heightMode = style.value.heightMode
    frame.rotation = style.value.rotation
    frame.originX = style.value.originX
    frame.originY = style.value.originY
    frame.lockAspect = style.value.lockAspect
    frame.resizeAnchor = style.value.resizeAnchor
    const margin = frame.positioned ? 0 : (style.value.marginLeft ?? 0) + (style.value.marginRight ?? 0)
    frame.maxWidth = Math.min(frame.widthBase - margin, style.value.maxWidth || frame.widthBase)
  }
  layout.value = frame
  if (frame && props.direct && layer.value) {
    // 实例的外层仅负责定位；间距属于展开后的真实根图层。
    const content = props.source
      ? layer.value.querySelector<HTMLElement>('.yk-instance-surface > .yk-canvas-node')
      : layer.value
    const bound = props.device === 'desktop' && resolved.value.tokenRefs?.some((ref) => ref.field === 'radius')
    grips.value = content
      ? directGrips(content, frame.box, scale.value, resolved.value.kind, style.value, bound, frame.positioned)
      : []
  } else if (grips.value.length) grips.value = []
}

type Grip = Handle | DirectGrip | 'rotate'
interface Drag {
  button: HTMLElement
  container: HTMLElement
  pointerId: number
  handle: Grip
  startX: number
  startY: number
  frame: TransformFrame
  latest: PointerEvent
  keys: PointerKeys
}
type PointerKeys = Pick<PointerEvent, 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>
let drag: Drag | undefined
let pending = 0
type Preview = Partial<ReturnType<typeof transform>> & {
  box: TransformFrame['box']
  direct?: GripPreview
  angle?: number
  constraint?: string
}
const preview = shallowRef<Preview>()
const box = computed(() => preview.value?.box ?? layout.value?.box)
const px = (n: number) => n + 'px'
const precise = (n: number) => Math.round(n * 100) / 100
const angle = computed(() => preview.value?.angle ?? style.value.rotation ?? 0)
const origin = computed(() => ({ left: (style.value.originX ?? 50) + '%', top: (style.value.originY ?? 50) + '%' }))
const boxStyle = computed(() => {
  const frame = layout.value
  const b = box.value
  if (!frame || !b) return
  const { x, y, ox, oy } = rotationCenter(b, frame, frame.space)
  return {
    left: px(x - ox), top: px(y - oy), width: px(b.width), height: px(b.height),
    rotate: (angle.value + (frame.space?.angle ?? 0)) + 'deg',
    transformOrigin: origin.value.left + ' ' + origin.value.top,
  }
})
const rotationGrip = computed(() => {
  const frame = layout.value
  if (!frame) return
  const s = scale.value
  const b = frame.box
  const gap = 34 + Math.max(0, 24 - b.height * s / 2)
  const { x, y, ox, oy } = rotationCenter(b, frame, frame.space)
  const above = -gap / s
  const below = b.height + gap / s
  const rotation = (frame.rotation ?? 0) + (frame.space?.angle ?? 0)
  const tip = rotateVector(b.width / 2 - ox, above - oy, rotation)
  // 贴纸张顶边时换到底边，短层为上下缩放手柄额外留出命中区。
  const flip = (y + tip.y) * s < 10 || (x + tip.x) * s < 0
  return { top: px(flip ? below : above), '--stem': px(gap - 12), '--side': flip ? '-100%' : '0%' }
})
// 短边不足三个命中区时，向外让出中点和文字双击区；标记尽量留在真实边缘。
function handleStyle(handle: Handle, box: TransformFrame['box']) {
  if (!absolute.value) return
  const s = scale.value
  const width = box.width * s
  const height = box.height * s
  const outX = Math.max(0, 24 - width / 2)
  const outY = Math.max(0, 24 - height / 2)
  if (handle === 'move') {
    const left = width >= 100 ? width - 25 : box.left * s >= 40 + outX ? -26 - outX : width + 26 + outX
    return { left: px(left / s), top: px((-13 - outY) / s) }
  }
  const [x, y] = resizeDirections[handle]
  return {
    left: px(((x + 1) * width / 2 + x * outX) / s),
    top: px(((y + 1) * height / 2 + y * outY) / s),
    '--grip-x': px(-x * Math.min(outX, 9)),
    '--grip-y': px(-y * Math.min(outY, 9)),
  }
}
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
  return `左 ${precise(x)}  上 ${precise(y)}  右 ${precise(right)}  下 ${precise(bottom)}`
})

function reset(keepCapture = false) {
  if (pending) cancelAnimationFrame(pending)
  pending = 0
  const active = drag
  drag = undefined
  preview.value = undefined
  readout.value = undefined
  active?.button.removeAttribute('data-canvas-key-scope')
  if (!keepCapture && active?.button.hasPointerCapture(active.pointerId)) active.button.releasePointerCapture(active.pointerId)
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
  {
    subtree: true,
    childList: true,
    attributeFilter: ['class', 'style', 'data-node-id', 'data-locked', 'data-flow', 'data-columns', 'data-column-span'],
  },
)
onBeforeUnmount(reset)

function start(event: PointerEvent, handle: Grip) {
  if (drag || event.button !== 0) return
  reset()
  measure(typeof handle === 'string' && handle !== 'rotate' && props.snap)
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
    keys: event,
    startX: event.clientX - origin.left,
    startY: event.clientY - origin.top,
  }
}

function project(active: Drag, event: PointerEvent, rect: DOMRect, keys: PointerKeys): Preview {
  // 以纸张为坐标原点，拖动中滚动画布也不会改变抓取点。
  const s = scale.value
  const frame = active.frame
  const screenX = event.clientX - rect.left - active.startX
  const screenY = event.clientY - rect.top - active.startY
  if (active.handle === 'rotate') {
    const center = rotationCenter(frame.box, frame, frame.space)
    const x = active.startX - (center.x + (sheet.value?.clientLeft ?? 0)) * s
    const y = active.startY - (center.y + (sheet.value?.clientTop ?? 0)) * s
    const start = frame.rotation ?? 0
    const angle = rotationAngle(start, x, y, x + screenX, y + screenY, props.snap, keys.shiftKey, keys.altKey)
    return { box: frame.box, angle, changes: angle === start ? {} : { rotation: angle } }
  }
  // 平移按父级坐标结算，缩放和样式直调则沿图层自身的轴。
  const rotation = (frame.space?.angle ?? 0) + (active.handle === 'move' ? 0 : frame.rotation ?? 0)
  const { x: dx, y: dy } = rotateVector(screenX / s, screenY / s, -rotation)
  if (typeof active.handle !== 'string')
    return { box: active.frame.box, direct: pairGrip(projectGrip(active.handle, dx, dy), keys.altKey) }
  const tolerance = props.snap && !keys.altKey && !frame.space && !frame.rotation ? 6 / s : 0
  const resizing = active.handle !== 'move'
  const proportional = resizing && (keys.shiftKey || frame.lockAspect) && frame.box.width > 0 && frame.box.height > 0
  const centered = resizing && active.frame.positioned && (keys.ctrlKey || keys.metaKey)
  const result = transform(active.frame, active.handle, dx, dy, tolerance, { proportional, centered })
  const constraint = [proportional && '等比', (centered || (resizing && frame.positioned && frame.resizeAnchor === 'center')) && '居中'].filter(Boolean).join(' · ')
  return { ...result, constraint }
}

function move(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  drag.latest = event
  drag.keys = event
  schedulePreview()
}

function positionReadout(
  paper: HTMLElement,
  rect: DOMRect,
  viewport: HTMLElement,
  pointer: PointerEvent,
  { box, spanX, spanY, direct, angle, gaps }: Preview,
) {
  const view = viewport.getBoundingClientRect()
  const s = scale.value
  const originX = rect.left + paper.clientLeft * s
  const originY = rect.top + paper.clientTop * s
  const left = view.left + 6
  const top = view.top + 6
  const right = view.left + (viewport.clientWidth || view.width) - 6
  const bottom = view.top + (viewport.clientHeight || view.height) - 6
  const compact = direct || angle !== undefined
  const width = Math.min(compact ? 144 : 284, Math.max(0, right - left))
  // 行高 18，内边距共 10；极窄视口为距离与四边留出折行空间。
  const height = compact ? 28 : (distances.value ? 82 : 64) + (width < 210 ? 36 : 18)
  const vertical = spanX?.gap !== undefined ? spanX : { start: box.top, length: box.height }
  const horizontal = spanY?.gap !== undefined ? spanY : { start: box.left, length: box.width }
  let first = vertical.start
  let last = vertical.start + vertical.length
  for (const gap of gaps ?? []) {
    if (gap.axis !== 'y') continue
    first = Math.min(first, gap.start)
    last = Math.max(last, gap.end)
  }
  const above = Math.min(pointer.clientY - 24, originY + first * s - 30) - height
  const below = Math.max(pointer.clientY + 24, originY + last * s + 24)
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
    preview.value = project(drag, latest, rect, drag.keys)
    readout.value = positionReadout(sheet.value, rect, viewport, latest, preview.value)
  })
}
useEventListener('scroll', schedulePreview, { passive: true, capture: true })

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
      ? project(drag, event, sheet.value.getBoundingClientRect(), event)
      : null
  refresh()
  if (result) commit(result)
}

function cancel(event: PointerEvent) {
  if (drag && event.pointerId === drag.pointerId) refresh()
}

// 只接管自由容器中已选中图层自身的拖动，嵌套子项、加选和文字编辑仍归画布。
useEventListener(layer, 'pointerdown', (event) => {
  if (event.button !== 0 || event.defaultPrevented || event.shiftKey || event.metaKey || event.ctrlKey) return
  if (layer.value?.parentElement?.dataset.flow !== 'free' || !selected()) return
  if (!(event.target instanceof Element) || event.target.closest('.yk-canvas-node') !== layer.value) return
  event.preventDefault()
  start(event, 'move')
})
useEventListener(layer, 'pointermove', move)
useEventListener(layer, 'pointerup', finish)
useEventListener(layer, ['pointercancel', 'lostpointercapture'], cancel)
useEventListener(layer, 'keydown', (event) => {
  if (layout.value?.free && event.target === layer.value && !event.defaultPrevented && selected() && !canvasKeysBlocked(document)) {
    onKey(event, 'move')
  }
})
useEventListener('blur', () => {
  if (drag) refresh()
})
useEventListener(
  ['keydown', 'keyup'],
  (event) => {
    if (!drag) return
    if (['Alt', 'Shift', 'Control', 'Meta'].includes(event.key)) {
      drag.keys = event
      schedulePreview()
    } else if (event.key === 'Escape' && event.type === 'keydown') {
      event.preventDefault()
      event.stopPropagation()
      // 本体或间距手柄可拖出纸张；取消后仍捕获到松手，避免点击穿透到容器或画布背景。
      const spacingGrip = typeof drag.handle !== 'string' && drag.handle.from !== undefined
      reset(drag.button === layer.value || spacingGrip)
      measure()
    }
  },
  { capture: true },
)

function onKey(event: KeyboardEvent, handle: Grip) {
  if (drag || event.isComposing || event.ctrlKey || event.metaKey || (event.altKey && typeof handle === 'string')) return
  const step = event.shiftKey ? 10 : 1
  const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
  const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
  if (handle === 'rotate') {
    if (!dx && !dy && event.key !== 'Home') return
    event.preventDefault()
    event.stopPropagation()
    if (!selected() || !layout.value) return
    const current = style.value.rotation ?? 0
    const value = current + Math.sign(dx || -dy) * (event.shiftKey ? 15 : 1)
    const rotation = event.key === 'Home' ? 0 : value > 360 ? value - 360 : value < -360 ? value + 360 : value
    if (current !== rotation) commit({ box: layout.value.box, changes: { rotation } })
    return
  }
  if (typeof handle !== 'string') {
    if (!dx && !dy && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    event.stopPropagation()
    if (!selected() || !layout.value) return
    const delta = dx || -dy
    const direct = projectGrip(handle, handle.dx * delta, handle.dy * delta)
    if (event.key === 'Home') direct.value = 0
    if (event.key === 'End') direct.value = directRanges[handle.field].max
    commit({ box: layout.value.box, direct: pairGrip(direct, event.altKey) })
    return
  }
  if (!dx && !dy) return
  event.preventDefault()
  event.stopPropagation()
  measure()
  const frame = layout.value
  if (!frame) return
  // 内容可能撑高节点，连续按键应能继续调低实际的最小高度。
  const bottom = handle !== 'move' && resizeDirections[handle][1] === 1
  const height = bottom && !pixelHeight(frame) && !frame.lockAspect && !frame.rotation
    ? (style.value.minHeight ?? frame.box.height) : frame.box.height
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
        }"
        :style="boxStyle"
        role="group"
        aria-label="图层变换"
      >
        <NButton
          text native-focus-behavior class="transform-rotate" :style="rotationGrip"
          title="旋转图层" aria-label="旋转图层" :aria-describedby="description"
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home"
          @pointerdown.stop.prevent="start($event, 'rotate')"
          @lostpointercapture="cancel"
          @click.stop
          @keydown="onKey($event, 'rotate')"
        >
          <IconRotateRight class="transform-icon" aria-hidden="true" />
        </NButton>
        <span class="transform-origin" :class="{ 'transform-origin-active': preview?.angle !== undefined }"
          :style="origin" aria-hidden="true" />
        <DirectHandles
          v-if="direct && !preview?.changes"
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
          :style="handleStyle(handle, box)"
          :title="handleLabel(handle)"
          :aria-label="handleLabel(handle)"
          :aria-describedby="description"
          :aria-keyshortcuts="shortcuts(handle)"
          @pointerdown.stop.prevent="start($event, handle)"
          @lostpointercapture="cancel"
          @click.stop
          @keydown="onKey($event, handle)"
        >
          <IconDragArrow v-if="handle === 'move'" class="transform-icon" aria-hidden="true" />
          <span v-else class="transform-grip" aria-hidden="true" />
        </NButton>
      </div>
      <SmartGapMarks v-if="preview?.gaps?.length" :gaps="preview.gaps" :scale="scale" />
      <div
        :id="description"
        :class="preview ? 'transform-readout' : 'transform-description'"
        :style="preview ? readout : undefined"
        role="status"
        aria-atomic="true"
        :aria-live="preview ? 'off' : 'polite'"
      >
        <strong v-if="preview?.angle !== undefined">旋转 {{ angle }}°</strong>
        <strong v-else-if="preview?.direct">{{ preview.direct.paired ? '联动 · ' : '' }}{{ preview.direct.grip.label }} · {{ preview.direct.value }} px</strong>
        <template v-else>
          <strong>{{ precise(box.width) }} × {{ precise(box.height) }} px</strong>
          <span v-if="!preview">，旋转 {{ angle }}°</span>
          <span v-if="preview?.constraint" class="transform-constraint">{{ preview.constraint }}</span>
          <span v-if="preview && !layout.space" class="transform-coordinates">
            画布 X {{ precise(box.left) }} · Y {{ precise(box.top) }} px
          </span>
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
.transform-box .transform-rotate,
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
.transform-box .transform-rotate {
  left: 50%;
  color: var(--accent);
  background: var(--surface);
  box-shadow: 0 0 0 1px var(--accent);
  border-radius: 50%;
  cursor: grab;
}
.transform-rotate:active {
  cursor: grabbing;
}
.transform-rotate::after {
  content: '';
  position: absolute;
  top: calc(100% + var(--side));
  left: 50%;
  height: var(--stem);
  transform: translateY(var(--side));
  border-left: 1px solid var(--accent);
  pointer-events: none;
}
.transform-origin {
  position: absolute;
  width: 12px;
  height: 12px;
  transform: translate(-50%, -50%) scale(var(--inverse));
  border: 2px solid var(--accent);
  background: var(--surface);
  box-shadow: 0 0 0 1px var(--surface);
  border-radius: 50%;
  visibility: hidden;
  pointer-events: none;
}
.transform-rotate:is(:focus, :hover) + .transform-origin,
.transform-origin-active {
  visibility: visible;
}
.transform-rotate:focus-visible,
.transform-handle:focus-visible {
  outline: 2px solid var(--accent);
  box-shadow: 0 0 0 1px var(--surface);
}
.transform-width,
.transform-left {
  top: 50%;
  left: calc(100% + 6 * var(--unit));
  cursor: ew-resize;
}
.transform-height,
.transform-top {
  left: 50%;
  top: calc(100% + 8 * var(--unit));
  cursor: ns-resize;
}
/* 命中区域偏向外侧，仍将标记对准边缘，短文本中央可双击进入编辑。 */
.transform-width {
  --grip-x: -6px;
}
@media (max-width: 900px) {
  /* 窄屏画布两侧各留 12px，整宽图层的 24px 手柄不能再向外偏移。 */
  .transform-width {
    left: 100%;
    --grip-x: 0px;
  }
}
.transform-height {
  --grip-y: -8px;
}
.transform-narrow .transform-height {
  top: max(calc(100% + 8 * var(--unit)), calc(50% + 27 * var(--unit)));
}
.transform-resize {
  top: 100%;
  left: 100%;
  cursor: nwse-resize;
}
.transform-top-left {
  cursor: nwse-resize;
}
.transform-bottom-left,
.transform-top-right {
  cursor: nesw-resize;
}
.transform-box .transform-move {
  cursor: move;
  background-color: var(--accent);
  color: var(--surface);
  box-shadow:
    0 0 0 1px var(--surface),
    var(--shadow);
}
.transform-icon {
  width: 18px;
  height: 18px;
  flex: none;
}
.transform-grip {
  display: block;
  flex: none;
  transform: translate(var(--grip-x, 0px), var(--grip-y, 0px));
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
.transform-constraint {
  margin-inline-start: 8px;
  white-space: nowrap;
}
.transform-coordinates,
.transform-spacing {
  display: block;
  white-space: pre-wrap;
}
.transform-coordinates {
  font-weight: 600;
}
</style>
