import { deviceStyle, labels } from './canvasStyle'
import type { CreationTask } from './creationPlan'
import type { indexLayers } from './layerMove'
import { gridTrackKeys, type DesignDoc, type DesignNode, type DesignPage, type Device, type NodeStyle } from './model'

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

function layout(style: NodeStyle) {
  if (style.freeLayout) return '自由布局'
  const columns = style.columns ?? 0
  if (Number.isInteger(columns) && columns > 0 && columns <= 6) return columns + ' 列网格'
  if (style.direction === 'row') return style.wrap ? '横排换行' : '横排'
  return '纵排'
}

// 结构仅取枚举、计数和本轮编号。父层不在改版范围时分配只读 G 编号，不能作为提案目标。
export function selectionStructure(page: DesignPage, device: Device) {
  const groups = new Map<DesignNode, string>()
  return (node: DesignNode, index: number, parent?: DesignNode, parentKey?: string, constrained = false) => {
    const style = deviceStyle(node, device)
    const owner = parent && deviceStyle(parent, device)
    if (parent && !parentKey && !groups.has(parent)) groups.set(parent, 'G' + (groups.size + 1))
    const constraints: string[] = []
    if (constrained || owner?.freeLayout || owner?.heightMode === 'fixed') constraints.push('父级约束')
    if (owner?.widthMode === 'fixed') constraints.push('父级定宽')
    if (owner?.heightMode === 'fixed') constraints.push('父级定高')
    if (owner?.columns && gridTrackKeys.some((key) => owner[key] !== undefined)) constraints.push('父级自定义轨道')
    if (style.position === 'absolute') constraints.push('绝对定位')
    if (style.position === 'sticky') constraints.push('吸顶')
    if (style.widthMode === 'fixed') constraints.push('定宽')
    if (style.heightMode === 'fixed') constraints.push('定高')
    if (style.lockAspect) constraints.push('锁定比例')
    if (style.columnSpan || style.rowSpan) constraints.push('跨格')
    if (gridTrackKeys.some((key) => style[key] !== undefined)) constraints.push('自定义轨道')
    if (node.tokenRefs?.length) constraints.push('令牌绑定')
    return Object.freeze({
      parent: parent ? parentKey ?? groups.get(parent)! : null,
      parentLayout: owner ? layout(owner) : '页面',
      order: index + 1,
      siblings: parent ? parent.children.length : page.nodes.length,
      ...(node.kind === 'section' ? { layout: layout(style), children: node.children.length } : {}),
      ...(constraints.length ? { constraints: Object.freeze(constraints) } : {}),
    })
  }
}
export type SelectionStructure = ReturnType<ReturnType<typeof selectionStructure>>

// 编号可以紧邻中文，不能把颜色、英文单词的一部分误判为编号。
export function invalidSelectionRef(input: string, entries: readonly { key: string }[]) {
  const refs = input.normalize('NFKC').toUpperCase().match(/(?<![A-Z0-9_])[LTSPG]\d+(?![A-Z0-9_])/g)
  if (!refs) return false
  const allowed = new Set(entries.map((item) => item.key))
  return refs.some((key) => !allowed.has(key))
}

// 只在本机校验自由输入。按白名单收集项目私有词，不遍历媒体二进制内容。
export function selectionPrivateTerms(pages: DesignPage[], doc?: DesignDoc) {
  const terms = new Set<string>()
  function collect(value: unknown) {
    if (typeof value === 'string') {
      const term = value.normalize('NFKC').toLowerCase().trim()
      if (term && term !== '#' && term.length <= 1200) terms.add(term)
    } else if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object') Object.values(value).forEach(collect)
  }
  function visit(node: DesignNode) {
    collect([
      node.id,
      node.name,
      node.text,
      node.asset,
      node.href,
      node.sourceId,
      node.customText,
      node.toggleTarget,
      node.textOverrides,
      node.tokenRefs?.map((ref) => ref.tokenId),
      node.variantId,
      node.variants?.map((v) => [v.id, v.name]),
      node.componentProps,
      node.propValues,
      node.style.backgroundImage,
      node.mobile?.backgroundImage,
      node.tablet?.backgroundImage,
      node.steps?.map((step) => [step.target, step.condition?.sectionId]),
      node.widget?.items,
      node.widget?.dataset?.label,
      node.widget?.dataset?.value,
      node.form?.records?.name,
      node.form?.fields.map((field) => [field.id, field.label]),
      node.form?.submit,
      node.form?.success,
    ])
    node.children.forEach(visit)
  }
  for (const page of pages) {
    collect([page.id, page.name])
    page.nodes.forEach(visit)
  }
  collect([
    doc?.media?.map(({ id, name }) => [id, name]),
    doc?.styleTokens?.map(({ id, name }) => [id, name]),
    doc?.styleThemes?.map(({ name }) => name),
    doc?.variables,
  ])
  return terms
}

export function containsPrivateTerm(text: string, terms: ReadonlySet<string>) {
  const words = new Set(text.match(/[a-z0-9_]+/g))
  for (const term of terms) {
    // 短标识只匹配整个单词，避免把 p、x 等误判成 px 或匿名编号的一部分。
    if (/^[a-z0-9_]{1,3}$/.test(term) ? words.has(term) : text.includes(term)) return true
  }
  return false
}
