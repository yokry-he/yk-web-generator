import { shallowRef, watch, type Ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import type { DesignNode } from './model'
import { compareBounds, paperRect, readSelection, selectedLayers, type LayerComparison } from './selectionMeasure'

export function useLayerDistance(
  sheet: Ref<HTMLElement | undefined>,
  zoom: Readonly<Ref<number>>,
  selection: () => DesignNode | readonly string[] | readonly DesignNode[] | undefined,
) {
  const comparison = shallowRef<LayerComparison>()
  let target: Element | null = null
  let snapshot: ReturnType<typeof readSelection>
  function clear() {
    target = null
    snapshot = undefined
    comparison.value = undefined
  }
  function compare(el: Element | null) {
    if (el === target) return
    const paper = sheet.value
    if (!paper || !el || el.matches(selectedLayers)) return clear()
    const scale = zoom.value / 100
    // 连续扫过多个参照层时，整组选区只读一次布局。
    snapshot ??= readSelection(paper, scale)
    if (!snapshot) return clear()
    target = el
    const other = paperRect(el.getBoundingClientRect(), snapshot.paper, scale)
    comparison.value = compareBounds(snapshot.bounds, other, snapshot.boxes.length)
  }
  // 不接管点击、按键或拖动。只在 Alt 悬停目标改变时读取布局。
  useEventListener(sheet, 'pointermove', (event: PointerEvent) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.buttons || !(event.target instanceof Element) || !selection()) {
      if (target) clear()
      return
    }
    compare(event.target.closest('.yk-canvas-node'))
  })
  useEventListener(window, 'keydown', (event) => {
    if (event.key !== 'Alt' || event.repeat || event.ctrlKey || event.metaKey || !selection()) return
    if (sheet.value?.querySelector('[data-canvas-key-scope]')) return
    compare(sheet.value?.querySelector('.yk-canvas-node:hover:not(:has(.yk-canvas-node:hover))') ?? null)
  })
  useEventListener(window, 'keyup', (event) => {
    if (event.key === 'Alt') clear()
  })
  useEventListener(sheet, ['pointerleave', 'pointerdown'], clear, { capture: true })
  useEventListener(() => sheet.value?.parentElement, 'scroll', clear, { passive: true })
  useEventListener(window, ['blur', 'resize'], clear)
  // 键盘改选或改字后，即使指针还停在原图层，旧选区的距离也已失效。
  watch([selection, zoom, sheet], clear)
  return comparison
}
