import { isHexColor, sameShadows } from './appearance'
import { deviceStyle } from './canvasStyle'
import { projectStyles } from './designSystem'
import { sameGradientStops } from './gradientLayers'
import { resolveInstance } from './instances'
import { indexLayers } from './layerMove'
import { selectionIssue } from './selectionQuickAi'
import type { Command, DesignDoc, DesignNode, Device, NodePatch, NodeStyle } from './model'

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

// 对照与画布按同一顺序解析实例和令牌。只投影选中层的根样式，不展开子树。
function compareRows(doc: DesignDoc, node: DesignNode, source?: DesignNode) {
  const root = source ? resolveInstance(node, { ...source, children: [] }) : { ...node, children: [] }
  const tokens = new Map(doc.styleTokens?.map((item) => [item.id, item]))
  const [projected] = projectStyles([root], tokens)
  const desktop = projected.style
  const tablet = deviceStyle(projected, 'tablet')
  const mobile = deviceStyle(projected, 'mobile')
  const fields = Object.keys({ ...desktop, ...tablet, ...mobile }) as LinkField[]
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
      return { value: style[field], from, override, different }
    }
    const cells = { desktop: cell('desktop', desktop), tablet: cell('tablet', tablet), mobile: cell('mobile', mobile) }
    return {
      field, bound: !!binding, cells, different: cells.mobile.different || cells.tablet.different,
      smallDifferent: !sameValue(field, tablet, mobile),
    }
  }).sort((a, b) => Number(b.different) - Number(a.different))
}

export function breakpointLink(
  doc: DesignDoc, pageId: string, selected: DesignNode[], readOnly: boolean, sources?: ReadonlyMap<string, DesignNode>,
) {
  const page = doc.pages.find((item) => item.id === pageId)
  const node = selected.length === 1 ? selected[0] : undefined
  if (!node || !page) return { issue: selected.length > 1 ? '仅支持单选图层' : '未选择图层', rows: [] }
  const issue = selectionIssue(selected, indexLayers(page.nodes)) || (readOnly ? '当前为只读状态' : '')
  const source = node.sourceId ? sources?.get(node.sourceId) : undefined
  return { node, issue, rows: compareRows(doc, node, source) }
}

export type BreakpointLink = ReturnType<typeof breakpointLink>

export function canLink(row: BreakpointLink['rows'][number], source: LinkSource, target: Device) {
  if (source === 'inherit') return row.cells[target].override
  // 令牌是桌面绑定。只允许删除小端覆盖以恢复跟随，不能把解析值固化或改写底值。
  if (row.bound || source === target || row.cells[source].value === undefined) return false
  if (source === 'desktop') return row.cells[target].different
  return target === 'desktop' ? row.cells[source].different : row.smallDifferent
}

export function linkCommand(
  link: BreakpointLink, source: LinkSource, targets: Device[], fields: LinkField[],
): Command | undefined {
  const { node, issue, rows } = link
  if (issue || !node || !fields.length || !targets.length) return
  const patch: NodePatch = {}
  for (const device of targets) {
    const key = device === 'desktop' ? 'style' : device
    const next = { ...node[key] }
    let changed = false
    for (const row of rows) {
      if (!fields.includes(row.field) || !canLink(row, source, device)) continue
      if (source === 'inherit') delete next[row.field]
      // 批量修改桌面时，未覆盖的小端会自动跟随，不额外固化同值。
      else if (device !== 'desktop' && targets.includes('desktop') && !row.cells[device].override) continue
      else Object.assign(next, { [row.field]: row.cells[source].value })
      changed = true
    }
    if (changed) patch[key] = next
  }
  // 补丁按端整体替换，必须从该端的稀疏覆盖出发。纯 patch 批次保留设计器选区。
  if (Object.keys(patch).length) return { type: 'batch', commands: [{ type: 'patch', id: node.id, patch }] }
}
