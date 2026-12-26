import { deviceStyle } from './canvasStyle'
import { runFlow } from './flowRuntime'
import { interactions } from './interaction'
import type { indexLayers } from './layerMove'
import type { DesignNode, DesignPage, Device, FlowStep } from './model'
import { componentTitle } from './reusableCatalog'

type Layers = ReturnType<typeof indexLayers>
type Layer = NonNullable<ReturnType<Layers['get']>>

export function previewSteps(node: DesignNode, device: Device): FlowStep[] {
  const style = deviceStyle(node, device)
  if (node.kind === 'button' && style.buttonMode === 'disabled') return []
  for (const action of interactions(node, style)) {
    if (action.action === 'flow') return action.steps
    if (action.action === 'toggle') return [{ action: 'toggle', target: action.sectionId }]
    if (action.action === 'navigate') return [{ action: 'navigate', target: action.pageId }]
  }
  return []
}

export function visibleLayer(layer: Layer, expanded?: ReadonlyMap<string, boolean>): boolean {
  for (let item: Layer | undefined = layer; item; item = item.parent) {
    if (!(expanded?.get(item.node.id) ?? !item.node.hidden)) return false
  }
  return true
}

// 试演只改变显隐，不改变图层顺序。沿原索引复制当前快照的路径，保留上一步与兄弟分支。
function changeVisibility(page: DesignPage, layer: Layer, expanded: boolean): DesignPage {
  const path: number[] = []
  for (let item: Layer | undefined = layer; item; item = item.parent) path.push(item.index)
  function copy(nodes: DesignNode[]): DesignNode[] {
    const index = path.pop()!
    const node = nodes[index]
    const result = nodes.slice()
    result[index] = path.length ? { ...node, children: copy(node.children) } : { ...node, hidden: !expanded }
    return result
  }
  return { ...page, nodes: copy(page.nodes) }
}

interface Rehearsal {
  page: DesignPage
  expanded: ReadonlyMap<string, boolean>
  count: number
  done: boolean
  message: string
  notices: string[]
  focusId?: string
}

export function advancePreview(
  home: DesignPage,
  layers: Layers,
  pages: DesignPage[],
  steps: FlowStep[],
  previous?: Rehearsal,
): Rehearsal {
  if (previous?.done) return previous
  const count = (previous?.count ?? 0) + 1
  const expanded = new Map(previous?.expanded)
  const result: Rehearsal = {
    page: previous?.page ?? home,
    expanded,
    count,
    done: count >= steps.length,
    message: '已跳过：条件未满足或目标不可用',
    notices: previous?.notices ?? [],
    focusId: previous?.focusId,
  }
  // 不向运行时提供浏览器导航或表单能力。跳转即终止，即使目标已失效也不执行后续步骤。
  runFlow([steps[count - 1]], {
    section(id) {
      const layer = layers.get(id)
      if (layer?.node.kind !== 'section') return
      return { expanded: expanded.get(id) ?? !layer.node.hidden, visible: visibleLayer(layer, expanded) }
    },
    setExpanded(id, open) {
      const layer = layers.get(id)!
      expanded.set(id, open)
      result.page = changeVisibility(result.page, layer, open)
      result.message = (open ? '已展开：' : '已收起：') + componentTitle(layer.node)
      if (open && !visibleLayer(layer, expanded)) result.message += '（上层仍隐藏）'
      result.focusId = id
    },
    scroll(id) {
      result.focusId = id
      result.message = '已定位：' + componentTitle(layers.get(id)!.node)
    },
    refresh(id) {
      result.focusId = id
      result.message = '模拟刷新：' + componentTitle(layers.get(id)!.node)
    },
    navigate(id) {
      const page = pages.find((item) => item.id === id)
      result.done = true
      result.focusId = undefined
      result.message = page ? '已跳转：' + page.name : '目标页面不存在'
      if (page && id !== home.id) result.page = page
    },
    notice(text) {
      result.message = '已显示提示'
      result.notices = [...result.notices, text]
    },
  })
  return result
}
