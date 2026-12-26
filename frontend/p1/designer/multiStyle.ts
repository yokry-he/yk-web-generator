import { resolveInstance } from './instances'
import { appearanceNumbers } from './appearance'
import { DesignSources, tokenKinds, validToken } from './designSystem'
import { deviceStyle } from './canvasStyle'
import { clampNumber, isNumericField, normalizeColor, ranges } from './inspector'
import type { Command, DesignNode, Device } from './model'
import { captureAppearance } from './styleClipboard'

const fields = {
  opacity: '不透明度',
  radius: '圆角',
  background: '背景色',
  borderWidth: '边框宽度',
  borderColor: '边框色',
  blur: '背景模糊',
  fontSize: '字号',
  lineHeight: '行高',
  letterSpacing: appearanceNumbers.letterSpacing.label,
  color: '文字色',
} as const
export type MultiField = keyof typeof fields
const keys = Object.keys(fields) as MultiField[]
const textOnly = new Set<MultiField>(['fontSize', 'lineHeight', 'letterSpacing', 'color'])
const textKinds = new Set(['heading', 'text', 'button', 'form', 'widget'])

export function canBatch(nodes: DesignNode[]) {
  return nodes.length >= 2 && !nodes.some((node) => node.locked)
    && new Set(nodes.map((node) => node.id)).size === nodes.length
}

function normalized(value: string | number | undefined) {
  return typeof value === 'string' ? value.toLowerCase() : value
}

type Sources = ReadonlyMap<string, DesignNode>
// 与画布保持相同的根覆盖优先级。只求外观，不展开实例内部文字和命名属性。
function effectiveRoot(node: DesignNode, sources?: Sources) {
  const source = node.sourceId && sources?.get(node.sourceId)
  if (!source || source.id !== node.sourceId || node.kind !== 'instance' || source.kind === 'instance') return node
  return resolveInstance({ ...node, textOverrides: undefined, propValues: undefined }, source)
}

function currentStyle(node: DesignNode, device: Device) {
  return node.kind === 'instance' ? deviceStyle(node, device) : captureAppearance(node, undefined, device)
}

function currentValue(node: DesignNode, style: ReturnType<typeof currentStyle>, field: MultiField) {
  const value = normalized(style[field])
  return field === 'letterSpacing' && node.kind !== 'instance' ? value ?? appearanceNumbers.letterSpacing.initial : value
}

export function multiStyleRows(nodes: DesignNode[], device: Device, sources?: Sources) {
  if (!canBatch(nodes)) return []
  const roots = nodes.map((node) => effectiveRoot(node, sources))
  const text = roots.every((node) => textKinds.has(node.kind))
  const styles = roots.map((node) => currentStyle(node, device))
  return keys.filter((key) => text || !textOnly.has(key)).map((key) => {
    const displayed = new Set<string | number | undefined>()
    const editable = new Map<string | number | undefined, number>()
    let protectedCount = 0
    let inherited = false
    roots.forEach((node, i) => {
      // 令牌投影不在节点的基础样式里。不要比较、覆盖或解绑它的后备值。
      const ref = node.tokenRefs?.find((entry) => entry.field === key)
      if (ref) {
        protectedCount++
        // 已有断点覆盖优先于令牌。保护仍按字段绑定，混合态则按本端显示值比较。
        const override = device === 'desktop' ? undefined : node[device]?.[key]
        const token = sources instanceof DesignSources ? sources.tokens.get(ref.tokenId) : undefined
        const projected = token && tokenKinds[ref.field] === token.kind && validToken(token.kind, token.value)
          ? token.value : undefined
        displayed.add(normalized(override ?? projected) ?? 'token:' + ref.tokenId)
        return
      }
      const value = currentValue(node, styles[i], key)
      if (node.kind === 'instance' && value === undefined) {
        inherited = true
        displayed.add('source')
      } else {
        displayed.add(value)
        editable.set(value, (editable.get(value) ?? 0) + 1)
      }
    })
    // 混合标记覆盖整个选区；输入框只反映本次可修改的图层，改完仍能看到新值。
    const mixed = displayed.size > 1
    const value = editable.size === 1 && !inherited ? editable.keys().next().value : undefined
    // 候选只来自可编辑层，不推断继承值，也不暴露令牌后备值。
    const choices = editable.size < 2 ? [] : Array.from(editable)
      .flatMap(([value, count]) => value === undefined ? [] : [{ value, count }])
      .sort((a, b) => b.count - a.count)
    return {
      key, label: fields[key], mixed, value, protectedCount, choices,
      placeholder: mixed ? '混合' : inherited ? '跟随源' : '默认',
      range: key === 'letterSpacing' ? appearanceNumbers.letterSpacing : isNumericField(key) ? ranges[key] : undefined,
    }
  })
}

export function multiStyleCommand(
  nodes: DesignNode[], device: Device, field: MultiField, input: number | string | null, sources?: Sources,
): Command | undefined {
  if (!canBatch(nodes) || !Object.hasOwn(fields, field)) return
  if (textOnly.has(field) && !nodes.every((node) => textKinds.has(effectiveRoot(node, sources).kind))) return
  let value: string | number
  if (field === 'background' || field === 'color' || field === 'borderColor') {
    const color = typeof input === 'string' && normalizeColor(input)
    if (!color) return
    value = color
  } else {
    if (typeof input !== 'number' || !Number.isFinite(input)) return
    const { min, max } = appearanceNumbers.letterSpacing
    value = field === 'letterSpacing' ? Math.max(min, Math.min(max, input)) : clampNumber(field, input)
  }
  const target = device === 'desktop' ? 'style' : device
  const commands: Command[] = []
  // 同时选中源和实例时，按即将生效的源值比较，避免给跟随源的实例写入冗余覆盖。
  const changed = new Map<string, DesignNode>()
  const ordered = [...nodes.filter((n) => n.kind !== 'instance'), ...nodes.filter((n) => n.kind === 'instance')]
  for (const node of ordered) {
    const root = effectiveRoot(node, node.sourceId && changed.has(node.sourceId) ? changed : sources)
    if (root.tokenRefs?.some((ref) => ref.field === field)) continue
    const current = currentStyle(root, device)
    if (currentValue(root, current, field) === value) continue
    // 引擎整端替换：只展开目标端自己的稀疏字段，避免固化继承或丢失其他覆盖。
    const patch = { [target]: { ...node[target], [field]: value } }
    if (node.reusable) changed.set(node.id, { ...node, ...patch })
    commands.push({ type: 'patch', id: node.id, patch })
  }
  if (commands.length) return { type: 'batch', commands }
}
