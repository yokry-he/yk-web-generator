import { computed, ref, watch, type Ref } from 'vue'
import type { NodeStyle } from './model'

// 只投影布局，不写回图层。内容自适应宽度依赖子项排布，不能再用它反向决定排布。
export function useContainerLayout(
  layer: Ref<HTMLElement | undefined>,
  base: Readonly<Ref<NodeStyle>>,
  threshold: () => number | undefined,
) {
  const limit = computed(() => {
    const at = threshold()
    if (!at) return
    const { freeLayout, widthMode, columns, direction } = base.value
    if (!freeLayout && widthMode !== 'hug' && (columns ? columns > 1 : direction === 'row')) return at
  })
  const compact = ref(false)
  watch([layer, limit], ([element, at], _, cleanup) => {
    compact.value = false
    if (!element || !at || typeof ResizeObserver === 'undefined') return
    // contentRect 以布局像素计，不受画布缩放、边框和内边距影响。
    const observer = new ResizeObserver(([entry]) => {
      compact.value = entry.contentRect.width <= at
    })
    observer.observe(element)
    cleanup(() => observer.disconnect())
  }, { flush: 'post' })
  return computed<NodeStyle>(() => compact.value && limit.value
    ? { ...base.value, columns: 0, direction: 'column', wrap: false }
    : base.value)
}
