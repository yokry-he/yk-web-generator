import { computed, nextTick, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import { canvasKeysBlocked } from './canvasKeys'

type ElementRef = Readonly<Ref<HTMLElement | undefined>>
type Point = { x: number; y: number }

function center(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

function selectionBounds(sheet: HTMLElement) {
  const layers = sheet.querySelectorAll('.yk-canvas-selected,.yk-canvas-additional')
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const layer of layers) {
    const rect = layer.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    left = Math.min(left, rect.left)
    top = Math.min(top, rect.top)
    right = Math.max(right, rect.right)
    bottom = Math.max(bottom, rect.bottom)
  }
  if (right > left && bottom > top) return new DOMRect(left, top, right - left, bottom - top)
}

function fitPercent(ratio: number) {
  return Math.max(5, Math.min(200, Math.floor(ratio * 100)))
}

interface ViewOptions {
  viewport: ElementRef
  sheet: ElementRef
  available: Readonly<Ref<number>>
  paperWidth: Readonly<Ref<number>>
  preview: Readonly<Ref<boolean>>
  selected: Readonly<Ref<boolean>>
}

export function useCanvasView({ viewport, sheet, available, paperWidth, preview, selected }: ViewOptions) {
  const manual = ref(100)
  const fitting = ref(false)
  const fit = computed(() =>
    available.value && paperWidth.value ? fitPercent(available.value / paperWidth.value) : 100,
  )
  const zoom = computed(() => (fitting.value ? fit.value : manual.value))
  const zooms = computed(() => [
    { key: 'fit', label: '适合宽度' },
    ...(!preview.value ? [{ key: 'selection', label: '聚焦选区', disabled: !selected.value }] : []),
    { type: 'divider' as const, key: 'divider' },
    ...[25, 50, 75, 100, 125, 150, 200].map((n) => ({ key: n, label: n + '%' })),
  ])

  // DOMRect 是视口像素。先换算到页面坐标，待 CSS zoom 和自动居中生效后再补偿滚动。
  async function rescale(percent: number | 'fit', cursor?: Point) {
    const box = viewport.value,
      paper = sheet.value
    if (!box || !paper) return
    const rect = paper.getBoundingClientRect()
    const anchor = cursor ?? center(box.getBoundingClientRect())
    const old = zoom.value
    const keepTop = !cursor && box.scrollTop === 0
    fitting.value = percent === 'fit'
    if (percent !== 'fit') manual.value = percent
    const ratio = zoom.value / old
    if (ratio === 1) return
    await nextTick()
    if (sheet.value !== paper) return
    const current = paper.getBoundingClientRect()
    box.scrollBy(
      current.left + (anchor.x - rect.left) * ratio - anchor.x,
      keepTop ? 0 : current.top + (anchor.y - rect.top) * ratio - anchor.y,
    )
  }

  async function changeZoom(key: number | string) {
    stopWheel()
    if (typeof key === 'number' || key === 'fit') return rescale(key)
    const box = viewport.value,
      paper = sheet.value
    if (key !== 'selection' || !paper || !box || preview.value) return
    const rect = selectionBounds(paper)
    if (!rect) return
    // 不按纸张总高度缩小长页，只给选区和控制手柄预留边距。
    const ratio = Math.min((box.clientWidth - 64) / rect.width, (box.clientHeight - 64) / rect.height)
    manual.value = fitPercent((zoom.value / 100) * ratio)
    fitting.value = false
    await nextTick()
    const current = selectionBounds(paper)
    if (!current || paper !== sheet.value) return
    const target = center(current),
      origin = center(box.getBoundingClientRect())
    box.scrollBy(target.x - origin.x, target.y - origin.y)
  }

  let frame = 0,
    delta = 0,
    wheelScale = 0
  function stopWheel() {
    cancelAnimationFrame(frame)
    frame = delta = wheelScale = 0
  }
  useEventListener(
    viewport,
    'wheel',
    (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.deltaY || preview.value || dragging.value || e.buttons) return
      e.preventDefault()
      delta += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1)
      if (frame) return
      frame = requestAnimationFrame(() => {
        // 触控板单帧增量可能不足 1%，保留未显示的小数，避免慢速捏合失效。
        if (Math.round(wheelScale) !== zoom.value) wheelScale = zoom.value
        wheelScale = Math.min(
          200,
          Math.max(5, wheelScale * Math.exp(-Math.max(-160, Math.min(160, delta)) * 0.002)),
        )
        frame = delta = 0
        const percent = Math.round(wheelScale)
        if (percent !== zoom.value) void rescale(percent, { x: e.clientX, y: e.clientY })
      })
    },
    { passive: false },
  )

  const hand = ref(false)
  const space = ref(false)
  const dragging = ref(false)
  const panning = computed(() => !preview.value && (hand.value || space.value || dragging.value))
  let start: { id: number; x: number; y: number } | undefined
  let suppressClick = false
  function end() {
    const id = start?.id
    start = undefined
    dragging.value = false
    if (id !== undefined && viewport.value?.hasPointerCapture(id)) viewport.value.releasePointerCapture(id)
  }
  function reset() {
    end()
    space.value = false
    hand.value = false
    stopWheel()
  }
  watch(preview, reset)
  onScopeDispose(reset)
  useEventListener(window, 'blur', reset)
  useEventListener(
    window,
    'keydown',
    (e) => {
      if (preview.value || e.defaultPrevented || e.isComposing) return
      if (space.value && e.code === 'Space' && e.repeat) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (
        e.repeat ||
        !(e.code === 'Space' || e.key === 'Escape' || (e.shiftKey && (e.code === 'Digit1' || e.code === 'Digit2')))
      )
        return
      if (canvasKeysBlocked(document)) return
      if (e.key === 'Escape' && panning.value) {
        reset()
        e.preventDefault()
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey || !(e.target instanceof HTMLElement)) return
      if (
        e.target !== document.body &&
        e.target !== viewport.value &&
        !(viewport.value?.contains(e.target) && e.target.matches('.yk-canvas-node,.yk-canvas-design'))
      )
        return
      if (e.code === 'Space') {
        space.value = true
        // 未选图层仍以空格键选中；平移不能意外清掉多选。
        if (
          !e.target.matches('.yk-canvas-node') ||
          e.target.matches('.yk-canvas-selected,.yk-canvas-additional')
        ) {
          e.preventDefault()
          e.stopPropagation()
        }
      } else if (e.shiftKey && (e.code === 'Digit1' || e.code === 'Digit2')) {
        e.preventDefault()
        void changeZoom(e.code === 'Digit1' ? 'fit' : 'selection')
      }
    },
    { capture: true },
  )
  useEventListener(
    window,
    'keyup',
    (e) => {
      if (e.code === 'Space') space.value = false
    },
    { capture: true },
  )
  useEventListener(
    viewport,
    'pointerdown',
    (e: PointerEvent) => {
      if (start) return
      suppressClick = false
      const box = viewport.value
      if (
        !box ||
        preview.value ||
        e.pointerType === 'touch' ||
        !(e.button === 1 || (e.button === 0 && panning.value))
      )
        return
      e.preventDefault()
      e.stopPropagation()
      stopWheel()
      box.setPointerCapture(e.pointerId)
      start = { id: e.pointerId, x: box.scrollLeft + e.clientX, y: box.scrollTop + e.clientY }
      dragging.value = true
      suppressClick = true
    },
    { capture: true },
  )
  useEventListener(viewport, 'pointermove', (e: PointerEvent) => {
    if (start?.id === e.pointerId) viewport.value?.scrollTo(start.x - e.clientX, start.y - e.clientY)
  })
  useEventListener(viewport, ['pointerup', 'pointercancel', 'lostpointercapture'], (e: PointerEvent) => {
    if (start?.id === e.pointerId) end()
  })
  useEventListener(
    viewport,
    ['click', 'dblclick', 'auxclick'],
    (e: MouseEvent) => {
      // 触屏保留浏览器原生滚动，但轻触不能改选或清空选区。
      if ((!suppressClick && !panning.value) || !e.detail) return
      e.preventDefault()
      e.stopPropagation()
    },
    { capture: true },
  )
  return { zoom, zooms, fitting, changeZoom, hand, panning, dragging }
}
