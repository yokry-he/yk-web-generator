import { onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import type { TreeDragInfo, TreeInst } from 'naive-ui'
import { layerPosition, type indexLayers, type layerMoves, type LayerMove, type LayerPosition } from './layerMove'

const transferType = 'application/x-yk-tree-layer'

export function useLayerDrag(
  tree: Ref<TreeInst | null>,
  layers: Ref<ReturnType<typeof indexLayers>>,
  moves: (id: string) => ReturnType<typeof layerMoves>,
  collapsed: Ref<Set<string>>,
  submit: (command: LayerMove) => void,
) {
  const area = ref<HTMLElement | null>(null)
  const dragging = ref<string>()
  const tracking = ref(false)
  const hint = ref<{ id: string; position: LayerPosition }>()
  let resolve: ReturnType<typeof layerMoves> | undefined
  let scrollTop = 0
  let scrollTimer: number | undefined
  let expandTimer: number | undefined
  let direction = 0
  let x = 0
  let y = 0

  function preview(target: EventTarget | null) {
    if (!(target instanceof Element)) return null
    const row =
      target === area.value
        ? document
            .elementsFromPoint(x, y)
            .find((el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute('data-layer-id'))
        : target.closest<HTMLElement>('[data-layer-id]')
    const id = row?.dataset.layerId
    if (!row || !id || !area.value?.contains(row) || !resolve) {
      hint.value = undefined
      return null
    }
    const rect = row.getBoundingClientRect()
    const section = layers.value.get(id)?.node.kind === 'section'
    const position = layerPosition(section, y - rect.top, rect.height)
    const command = position && resolve(id, position)
    if (!position || !command) hint.value = undefined
    else if (hint.value?.id !== id || hint.value.position !== position) hint.value = { id, position }
    return command
  }

  watch(hint, (target) => {
    window.clearTimeout(expandTimer)
    if (target?.position === 'inside' && collapsed.value.has(target.id)) {
      expandTimer = window.setTimeout(() => collapsed.value.delete(target.id), 600)
    }
  })

  // 仅使用捕获到的实际滚动位置和 TreeInst，不依赖虚拟列表的内部 DOM。
  function scrolled(event: Event) {
    if (event.target instanceof HTMLElement) scrollTop = event.target.scrollTop
    if (dragging.value) preview(document.elementFromPoint(x, y))
  }
  function scroll(step: number) {
    if (direction === step) return
    direction = step
    window.clearInterval(scrollTimer)
    if (step) {
      scrollTimer = window.setInterval(() => {
        tree.value?.scrollTo({ top: Math.max(0, scrollTop + step * 12) })
      }, 40)
    }
  }

  function leave(event?: DragEvent) {
    if (event?.relatedTarget instanceof Node && area.value?.contains(event.relatedTarget)) return
    scroll(0)
    tracking.value = false
    hint.value = undefined
    window.clearTimeout(expandTimer)
  }
  function end() {
    leave()
    resolve = undefined
    dragging.value = undefined
  }
  function start({ event, node }: TreeDragInfo) {
    end()
    const id = node.key
    const transfer = event.dataTransfer
    if (!transfer || typeof id !== 'string' || !layers.value.get(id)?.movable) {
      event.preventDefault()
      return
    }
    transfer.effectAllowed = 'move'
    transfer.setData(transferType, id)
    resolve = moves(id)
    dragging.value = id
  }

  function over(event: DragEvent) {
    const transfer = event.dataTransfer
    if (!dragging.value || !area.value || !transfer?.types.includes(transferType)) return
    event.preventDefault()
    tracking.value = true
    x = event.clientX
    y = event.clientY
    transfer.dropEffect = preview(event.target) ? 'move' : 'none'
    const { top, bottom, height } = area.value.getBoundingClientRect()
    const edge = Math.min(32, height / 4)
    scroll(y < top + edge ? -1 : y > bottom - edge ? 1 : 0)
  }
  function drop(event: DragEvent) {
    event.preventDefault()
    x = event.clientX
    y = event.clientY
    const command =
      dragging.value && event.dataTransfer?.getData(transferType) === dragging.value ? preview(event.target) : null
    end()
    if (command) submit(command)
  }

  // 虚拟滚动可能卸载源行，不能只依赖该行的 dragend。
  watch([tree, layers], () => {
    end()
    if (!tree.value) scrollTop = 0
  })
  useEventListener(window, ['dragend', 'drop', 'blur', 'pointerdown', 'pointerup'], end)
  useEventListener(window, 'pointermove', (event) => {
    if (dragging.value && !event.buttons) end()
  })
  useEventListener(window, 'keydown', (event) => {
    if (event.key === 'Escape') end()
  })
  onBeforeUnmount(end)
  return { area, dragging, tracking, hint, start, over, leave, drop, end, scrolled }
}
