import { useEventListener } from '@vueuse/core'
import type { Ref } from 'vue'
import type { Command, DesignNode, Device } from './model'
import { nudge } from './nudge'
import { measureTransform } from './transform'
import { canvasKeysBlocked } from './canvasKeys'
import { measureChildren, translation } from './selectionDrag'

type ReadRef<T> = Readonly<Ref<T>>

export interface NudgeOptions {
  viewport: ReadRef<HTMLElement | undefined>
  selected: ReadRef<readonly DesignNode[]>
  multiple: ReadRef<readonly string[]>
  locked: ReadRef<boolean>
  preview: ReadRef<boolean>
  inline: ReadRef<boolean>
  device: ReadRef<Device>
  zoom: ReadRef<number>
  sources: ReadRef<ReadonlyMap<string, DesignNode>>
  blocked?: () => boolean
  execute: (command: Command, mergeKey?: string) => boolean
}

const busy =
  '.yk-canvas-dropping,.yk-instance-scope,.yk-canvas-editing,[data-locked="true"],[inert],[contenteditable]'
const selectedLayer = '.yk-canvas-node:is(.yk-canvas-selected,.yk-canvas-additional)'

function sameSelection(target: HTMLElement, nodes: readonly DesignNode[], multiple: readonly string[]) {
  const parent = target.parentElement
  if (!parent || !target.matches(selectedLayer) || target.closest(busy)) return false
  if (!multiple.length) return nodes.length === 1 && target.dataset.nodeId === nodes[0].id

  // 跨容器、残缺选区、过渡中的 DOM 均不能退化成部分移动。
  const ids = new Set(multiple)
  if (nodes.length !== multiple.length || ids.size !== nodes.length) return false
  if (nodes.some((node) => !ids.has(node.id))) return false
  for (const child of parent.children) {
    if (!(child instanceof HTMLElement) || !child.matches(selectedLayer)) continue
    if (child.matches(busy) || !child.dataset.nodeId || !ids.delete(child.dataset.nodeId)) return false
  }
  return ids.size === 0
}

export function useNudge(options: NudgeOptions) {
  const { viewport, selected, multiple, locked, preview, inline, device, zoom, sources, execute } = options
  useEventListener(viewport, 'keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    const { key, target } = event
    const step = event.shiftKey ? 10 : 1
    const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0
    const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0
    if ((!dx && !dy) || preview.value || inline.value || locked.value || options.blocked?.()) return
    // Tab 只移动焦点，不改变选区。手柄、图层内控件和实例投影都不代理外层的方向键。
    if (!(target instanceof HTMLElement) || target.ownerDocument.activeElement !== target) return
    const nodes = selected.value
    if (!sameSelection(target, nodes, multiple.value)) return
    const surface = target.closest('.yk-canvas-surface')
    const sheet = surface?.closest<HTMLElement>('.design-sheet')
    if (!surface?.classList.contains('yk-canvas-design') || !sheet || !viewport.value?.contains(sheet)) return
    if (canvasKeysBlocked(target.ownerDocument)) return

    const frame = measureTransform(sheet, target, zoom.value, true)
    if (!frame) return
    if (frame.free && nodes.length > 1) {
      const cells = measureChildren(target.parentElement!, new Set(multiple.value))
      const shift = translation(nodes, cells, device.value, sources.value, true, frame.widthBase)
      if (!shift) return
      event.preventDefault()
      const command = shift(dx, dy).command()
      if (command) execute(command, 'nudge:' + JSON.stringify([device.value, ...nodes.map((node) => node.id)]))
      return
    }
    const selection = { nodes, sources: sources.value, device: device.value, widthBase: frame.widthBase }
    const command = nudge(selection, dx ? 'x' : 'y', dx || dy)
    if (command === undefined) return
    event.preventDefault()
    if (command) {
      // 引擎按页面和键合并；方向和步长可变，但不同设备、不同加选集合必须拆开。
      execute(command, 'nudge:' + JSON.stringify([device.value, ...nodes.map((node) => node.id)]))
    }
  })
}
