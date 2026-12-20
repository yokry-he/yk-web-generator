import { computed, inject, provide, ref, toRaw, watch, type InjectionKey, type Ref } from 'vue'
import type { DesignNode, WidgetConfig } from './model'

interface WidgetFocus {
  config: Readonly<Ref<WidgetConfig | undefined>>
  index: Ref<number>
}

const widgetFocusKey: InjectionKey<WidgetFocus> = Symbol('widgetFocus')

// 由设计器持有，属性抽屉关闭或切换设备时仍保留选择。预览、锁定或多选时不传图层。
export function provideWidgetFocus(pageId: () => string | undefined, layer: () => DesignNode | undefined) {
  const config = computed(() => toRaw(layer()?.widget))
  const index = ref(0)
  let positions = new WeakMap<WidgetConfig, number>()

  // 组件项没有 ID。只在同一选区内按不可变快照恢复撤销、重做前的位置。
  // 引擎同步替换文档，须在编辑器提交新位置之前记录旧位置。
  watch(
    [pageId, () => layer()?.id, config],
    ([page, id, next], [previousPage, previousId, previous]) => {
      if (page !== previousPage || id !== previousId || next?.kind !== previous?.kind) {
        positions = new WeakMap()
      } else if (previous) {
        positions.set(previous, index.value)
      }
      index.value = next ? (positions.get(next) ?? 0) : 0
    },
    { flush: 'sync' },
  )
  provide(widgetFocusKey, { config, index })
}

export function useWidgetFocus() {
  return inject(widgetFocusKey, null)
}
