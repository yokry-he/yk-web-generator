import { labels } from './canvasStyle'
import type { CreationTask } from './creationPlan'
import type { indexLayers } from './layerMove'
import type { DesignDoc, DesignNode, DesignPage, Device } from './model'

export type QuickTask = Extract<CreationTask, 'redesign' | 'writing' | 'flow'>
export const quickTasks: { key: QuickTask; label: string }[] = [
  { key: 'redesign', label: '局部重设计' },
  { key: 'writing', label: '改写文案' },
  { key: 'flow', label: '交互编排' },
]

export interface QuickSelection {
  doc: DesignDoc
  page: DesignPage
  device: Device
  selection: string[]
  label: string
}

// 只在执行快捷操作时沿已有索引检查根和祖先。容器内部仍由各任务的目标筛选器裁定。
export function selectionIssue(selected: DesignNode[], index: ReturnType<typeof indexLayers>) {
  if (!selected.length) return '请先在画布中选择图层'
  for (const item of selected) {
    const root = index.get(item.id)
    if (root?.node !== item) return '选区已变化，请重新选择图层'
    if (root.locked) return '选区包含锁定图层，请先解锁图层或其上级'
    for (let layer: typeof root | undefined = root; layer; layer = layer.parent) {
      const node = layer.node
      if (node.hidden) return '选区包含初始隐藏的图层，请先取消隐藏'
      if (node.reusable || node.sourceId || node.kind === 'instance')
        return '选区包含共享组件或关联实例，请选择独立图层'
    }
  }
  return ''
}

export function selectionLabel(selected: DesignNode[]) {
  const names = selected.slice(0, 2).map((node) => {
    const name = node.name?.trim() || node.text.trim()
    if (!name || name === labels[node.kind]) return labels[node.kind]
    const chars = Array.from(name.slice(0, 72))
    return labels[node.kind] + '「' + chars.slice(0, 28).join('') + (chars.length > 28 ? '…' : '') + '」'
  })
  return names.join('、') + (selected.length > 1 ? '（共 ' + selected.length + ' 层）' : '')
}

// 抽屉是异步加载的，必须和按下菜单项时的快照比较，不能只看抽屉挂载时的选区。
export function sameSelection(original: QuickSelection, current: Omit<QuickSelection, 'label'>) {
  return original.doc === current.doc && original.page === current.page && original.device === current.device &&
    original.selection.length > 0 && original.selection.length === current.selection.length &&
    original.selection.every((id, i) => current.selection[i] === id)
}
