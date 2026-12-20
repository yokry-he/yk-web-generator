import { shallowRef, watch, type Ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import type { DesignNode } from './model'
import { layerDistance, type LayerDistance } from './transformRulers'

export function useLayerDistance(
  sheet: Ref<HTMLElement | undefined>,
  zoom: Readonly<Ref<number>>,
  selection: () => DesignNode | undefined,
) {
  const comparison = shallowRef<LayerDistance>()
  let target: Element | null = null
  function clear() {
    target = null
    comparison.value = undefined
  }
  function compare(el: Element | null) {
    if (el === target) return
    const paper = sheet.value
    const current = paper?.querySelector('.yk-canvas-selected')
    if (!paper || !current || !el || current === el) return clear()
    target = el
    comparison.value = layerDistance(
      paper.getBoundingClientRect(), current.getBoundingClientRect(), el.getBoundingClientRect(), zoom.value / 100,
    )
  }
  // 不接管点击、按键或拖动。只在 Alt 悬停目标改变时读取布局。
  useEventListener(sheet, 'pointermove', (event: PointerEvent) => {
    if (!event.altKey || event.buttons || !(event.target instanceof Element) || !selection()) {
      if (target) clear()
      return
    }
    compare(event.target.closest('.yk-canvas-node'))
  })
  useEventListener(window, 'keydown', (event) => {
    if (event.key !== 'Alt' || event.repeat || !selection()) return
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
