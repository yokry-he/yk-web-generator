import { corners, isHexColor, sameShadows, typography } from './appearance'
import { deviceStyle } from './canvasStyle'
import { projectStyles } from './designSystem'
import { applyCommand } from './engine'
import { sameGradientStops } from './gradientLayers'
import { resolveInstance } from './instances'
import { indexLayers } from './layerMove'
import { spacingParts } from './layout'
import { gridTrackKeys } from './model'
import { selectionIssue } from './selectionQuickAi'
import type { Command, DesignDoc, DesignNode, Device, NodePatch, NodeStyle, StyleToken } from './model'

export type LinkField = keyof NodeStyle
export type LinkSource = Device | 'inherit'

function sameValue(field: LinkField, a: NodeStyle, b: NodeStyle) {
  if (field === 'shadows') return sameShadows(a.shadows, b.shadows)
  if (field === 'gradientStops') return sameGradientStops(a.gradientStops, b.gradientStops)
  if (field === 'shapePoints' && a.shapePoints && b.shapePoints)
    return a.shapePoints.length === b.shapePoints.length && a.shapePoints.every((v, i) => v === b.shapePoints?.[i])
  const left = a[field]
  const right = b[field]
  return left === right || (isHexColor(left) && isHexColor(right) && left.toLowerCase() === right.toLowerCase())
}

// 定位、尺寸模式与父容器的坐标系关联，不能当作普通外观批量覆写或清除。
const placement = new Set<LinkField>([
  'position', 'x', 'y', 'freeLayout', 'freeX', 'freeY', 'stickyTop', 'columnSpan', 'rowSpan',
  'widthMode', 'heightMode', 'widthPx', 'heightPx', 'lockAspect', 'aspectRatio', 'resizeAnchor', ...gridTrackKeys,
])
const text = new Set<LinkField>(['color', 'fontFamily', 'fontSize', 'weight', 'lineHeight', 'textAlign', ...typography])
const flow = new Set<LinkField>([
  'columns', 'direction', 'wrap', 'align', 'justify', 'gap', 'rowGap', 'columnGap', 'padding',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'width', 'minHeight', 'maxWidth', 'grow', 'self',
])

function batchConstraint(node: DesignNode, styles: NodeStyle[], rigid: boolean, field: LinkField) {
  if (placement.has(field)) return '定位或尺寸约束'
  if (text.has(field) && node.textRuns?.length) return '局部文字格式'
  if (rigid && flow.has(field)) return '固定尺寸或自由定位'
  if (field === 'columns' && (styles.some((style) => gridTrackKeys.some((key) => style[key] !== undefined)) ||
    node.children.some((child) => [child.style, child.tablet, child.mobile].some((style) =>
      style?.columnSpan || style?.rowSpan || style?.widthMode === 'fixed' || style?.position === 'absolute'))))
    return '自定义轨道或子层约束'
  if ((field === 'gap' || field === 'padding') &&
      styles.some((style) => spacingParts[field].some(({ key }) => style[key] !== undefined))) return '分项间距'
  if (field === 'radius' && styles.some((style) => corners.some((key) => style[key] !== undefined))) return '分角圆角'
  return ''
}

// 对照与画布按同一顺序解析实例和令牌。只投影选中层的根样式，不展开子树。
function compareRows(
  node: DesignNode, tokens: ReadonlyMap<string, StyleToken>, source: DesignNode | undefined,
  batch: boolean, rigid: boolean, include?: LinkField[],
) {
  const root = source ? resolveInstance(node, { ...source, children: [] }) : { ...node, children: [] }
  const [projected] = projectStyles([root], tokens)
  const desktop = projected.style
  const tablet = deviceStyle(projected, 'tablet')
  const mobile = deviceStyle(projected, 'mobile')
  const fields = include ?? Object.keys({ ...desktop, ...tablet, ...mobile }) as LinkField[]
  const variant = source?.variants?.find((entry) => entry.id === node.variantId)?.style
  return fields.map((field) => {
    const binding = root.tokenRefs?.find((item) => item.field === field)
    const token = binding && tokens.get(binding.tokenId)
    function origin() {
      if (binding) return '令牌 · ' + (token?.name ?? '已失效')
      if (desktop[field] === undefined) return '默认'
      if (!source) return '桌面基础'
      if (node.style[field] !== undefined) return '实例基础'
      return variant && Object.hasOwn(variant, field) ? '组件变体' : '组件源'
    }
    const base = origin()
    function cell(device: Device, style: NodeStyle) {
      const override = device !== 'desktop' && Object.hasOwn(root[device] ?? {}, field)
      const different = override && !sameValue(field, desktop, style)
      let from = base
      if (override) {
        if (source && !Object.hasOwn(node[device] ?? {}, field)) from = '源端覆盖'
        else from = different ? '本端覆盖' : '同值覆盖'
      }
      else if (device !== 'desktop' && base === '桌面基础') from = '继承桌面'
      return { value: style[field], from, override, different, style }
    }
    const cells = { desktop: cell('desktop', desktop), tablet: cell('tablet', tablet), mobile: cell('mobile', mobile) }
    return {
      node, field, bound: !!binding, cells, different: cells.mobile.different || cells.tablet.different,
      constraint: batch ? batchConstraint(node, [desktop, tablet, mobile], rigid, field) : '',
      smallDifferent: !sameValue(field, tablet, mobile),
    }
  })
}

type Member = ReturnType<typeof compareRows>[number]

// 汇总值仅供展示。命令始终读取各层自己的源端，不能将第一层的样式广播给整个选区。
function sharedRow(members: Member[]) {
  const { field } = members[0]
  function summarize(device: Device) {
    const first = members[0].cells[device]
    const mixed = members.some((item) => !sameValue(field, first.style, item.cells[device].style))
    const overrides = members.filter((item) => item.cells[device].override).length
    const common = members.every((item) => item.cells[device].from === first.from)
    const from = common ? first.from : device === 'desktop' ? '多种来源' : overrides + '/' + members.length + ' 覆盖'
    return {
      value: mixed ? undefined : first.value, mixed, from, override: overrides > 0,
      different: members.some((item) => item.cells[device].different),
    }
  }
  return {
    field, members, bound: members.some((item) => item.bound),
    cells: { desktop: summarize('desktop'), tablet: summarize('tablet'), mobile: summarize('mobile') },
    different: members.some((item) => item.different),
  }
}

export function breakpointLink(
  doc: DesignDoc, pageId: string, selected: DesignNode[], readOnly: boolean, sources?: ReadonlyMap<string, DesignNode>,
  editFields?: LinkField[],
) {
  const page = doc.pages.find((item) => item.id === pageId)
  const node = selected.length === 1 ? selected[0] : undefined
  const ids = new Set(selected.map((item) => item.id))
  const adaptable: Member[] = []
  const empty = { nodes: [], rows: [], node: undefined, adaptable: [] as Member[] }
  if (!selected.length) return { ...empty, issue: '未选择图层' }
  if (!page || ids.size !== selected.length) return { ...empty, issue: '选区已变化，请重新选择图层' }
  const index = indexLayers(page.nodes)
  const batch = selected.length > 1
  const issue = selectionIssue(selected, index) ||
    (batch && selected.some((item) => !index.get(item.id)?.movable) ? '选区包含锁定的子层' : '') ||
    (readOnly ? '当前为只读状态' : '')
  const tokens = new Map(doc.styleTokens?.map((item) => [item.id, item]))
  const groups = new Map<LinkField, Member[]>()
  for (const item of selected) {
    let rigid = false
    const root = index.get(item.id)
    for (let layer = root; layer; layer = layer.parent) {
      if (layer.node !== item && ids.has(layer.node.id)) return { ...empty, issue: '不能同时联动容器与其子层' }
      const { style, tablet, mobile } = layer.node
      if ([style, tablet, mobile].some((s) => s?.freeLayout || s?.position === 'absolute' ||
          s?.heightMode === 'fixed' || s?.widthMode === 'fixed' || s?.lockAspect)) rigid = true
    }
    const source = item.sourceId ? sources?.get(item.sourceId) : undefined
    // 精细输入允许新增白名单字段；即使单选，也遵守跨端批量布局约束。
    for (const row of compareRows(item, tokens, source, batch || !!editFields, rigid, editFields)) {
      // 自动适配可分别处理异构选区，但单层也必须通过批量布局保护。
      if (!issue && root?.movable && !rigid && !row.bound && !row.constraint &&
          ['columns', 'padding', 'gap', 'fontSize', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom',
            'rowGap', 'columnGap'].includes(row.field) &&
          (batch || !batchConstraint(item, [row.cells.desktop.style, row.cells.tablet.style, row.cells.mobile.style], rigid, row.field)))
        adaptable.push(row)
      const group = groups.get(row.field)
      if (group) group.push(row)
      else groups.set(row.field, [row])
    }
  }
  const rows = [...groups.values()].filter((group) => group.length === selected.length).map(sharedRow)
    .sort((a, b) => Number(b.different) - Number(a.different))
  return { node, nodes: selected, issue, rows, adaptable }
}

export type BreakpointLink = ReturnType<typeof breakpointLink>

export function canLinkMember(row: Member, source: LinkSource, target: Device) {
  if (row.constraint) return false
  if (source === 'inherit') return row.cells[target].override
  // 令牌是桌面绑定。只允许删除小端覆盖以恢复跟随，不能把解析值固化或改写底值。
  if (row.bound || source === target || row.cells[source].value === undefined) return false
  if (source === 'desktop') return row.cells[target].different
  return target === 'desktop' ? row.cells[source].different : row.smallDifferent
}

export function canLink(row: BreakpointLink['rows'][number], source: LinkSource, target: Device) {
  return row.members.some((member) => canLinkMember(member, source, target))
}

// 引擎整端替换。先合并同一层的全部变更，避免后一条覆盖前一条。
export function styleBatch() {
  const patches = new Map<string, NodePatch>()
  function edit(node: DesignNode, device: Device): NodeStyle {
    const key = device === 'desktop' ? 'style' : device
    const patch = patches.get(node.id) ?? {}
    patches.set(node.id, patch)
    return patch[key] ??= { ...node[key] }
  }
  function command(): Extract<Command, { type: 'batch' }> | undefined {
    if (patches.size) return { type: 'batch', commands: [...patches].map(([id, patch]) => ({ type: 'patch', id, patch })) }
  }
  return { edit, command }
}

export function linkCommand(
  link: BreakpointLink, source: LinkSource, targets: Device[], fields: LinkField[],
): Extract<Command, { type: 'batch' }> | undefined {
  if (link.issue || !fields.length || !targets.length || (source !== 'inherit' && targets.includes(source))) return
  const batch = styleBatch()
  for (const { field, members } of link.rows) {
    if (!fields.includes(field)) continue
    for (const member of members) {
      const { node, cells } = member
      for (const device of targets) {
        if (!canLinkMember(member, source, device)) continue
        // 修改桌面时，未覆盖的小端会自动跟随，不额外固化同值。
        if (device !== 'desktop' && targets.includes('desktop') && !cells[device].override) continue
        const next = batch.edit(node, device)
        if (source === 'inherit') delete next[field]
        else Object.assign(next, { [field]: cells[source].value })
      }
    }
  }
  return batch.command()
}

// 用同一条命令试算，读取真正生效的值。删除最后一个覆盖时，原字段也要显示回到默认值。
export function previewLink(doc: DesignDoc, pageId: string, link: BreakpointLink,
  command: Extract<Command, { type: 'batch' }>, fields: LinkField[]) {
  const draft = applyCommand(doc, pageId, command)
  const changes = new Map<LinkField, ReturnType<typeof sharedRow> & { affected: Map<Device, Set<number>> }>()
  if (fields.length) {
    const tokens = new Map(doc.styleTokens?.map(item => [item.id, item]))
    const index = indexLayers(draft.pages.find(page => page.id === pageId)!.nodes)
    const layers = link.nodes.map(node => compareRows(index.get(node.id)!.node, tokens, undefined, false, false, fields))
    fields.forEach((field, i) => {
      const previous = link.rows.find(row => row.field === field)!
      const members = layers.map(layer => layer[i])
      const affected = new Map<Device, Set<number>>()
      for (const device of ['desktop', 'tablet', 'mobile'] as const) {
        const indices = new Set<number>()
        members.forEach((member, j) => {
          const before = previous.members[j].cells[device]
          const after = member.cells[device]
          if (before.from !== after.from || !sameValue(field, before.style, after.style)) indices.add(j)
        })
        if (indices.size) affected.set(device, indices)
      }
      changes.set(field, { ...sharedRow(members), affected })
    })
  }
  return { draft, changes }
}
