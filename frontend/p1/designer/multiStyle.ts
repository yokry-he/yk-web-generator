import { resolveInstance } from './instances'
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
  color: '文字色',
} as const
export type MultiField = keyof typeof fields
const keys = Object.keys(fields) as MultiField[]
const textOnly = new Set<MultiField>(['fontSize', 'lineHeight', 'color'])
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
  if (!source || node.kind !== 'instance' || source.kind === 'instance') return node
  return resolveInstance({ ...node, textOverrides: undefined, propValues: undefined }, source)
}

function currentStyle(node: DesignNode, device: Device) {
  return node.kind === 'instance' ? deviceStyle(node, device) : captureAppearance(node, undefined, device)
}

export function multiStyleRows(nodes: DesignNode[], device: Device, sources?: Sources) {
  if (!canBatch(nodes)) return []
  const text = nodes.every((node) => textKinds.has(node.kind))
  const roots = nodes.map((node) => effectiveRoot(node, sources))
  const styles = roots.map((node) => currentStyle(node, device))
  return keys.filter((key) => text || !textOnly.has(key)).map((key) => {
    const values = new Set<string | number | undefined>()
    const protectedValues = new Set<string>()
    let protectedCount = 0
    let inherited = false
    roots.forEach((node, i) => {
      // 令牌投影不在节点的基础样式里。不要比较、覆盖或解绑它的后备值。
      const ref = node.tokenRefs?.find((entry) => entry.field === key)
      if (ref) {
        protectedCount++
        // 已有断点覆盖优先于令牌。保护仍按字段绑定，混合态则按本端显示值比较。
        const override = device === 'desktop' ? undefined : node[device]?.[key]
        protectedValues.add(override === undefined ? 'token:' + ref.tokenId : 'override:' + normalized(override))
        return
      }
      const value = normalized(styles[i][key])
      if (node.kind === 'instance' && value === undefined) inherited = true
      else values.add(value)
    })
    // 混合标记覆盖整个选区；输入框只反映本次可修改的图层，改完仍能看到新值。
    const mixed = values.size + protectedValues.size + Number(inherited) > 1
    const value = values.size === 1 && !inherited ? values.values().next().value : undefined
    return {
      key, label: fields[key], mixed, value, protectedCount,
      placeholder: mixed ? '混合' : inherited ? '跟随源' : '默认',
      range: isNumericField(key) ? ranges[key] : undefined,
    }
  })
}

export function multiStyleCommand(
  nodes: DesignNode[], device: Device, field: MultiField, input: number | string | null, sources?: Sources,
): Command | undefined {
  if (!canBatch(nodes) || !Object.hasOwn(fields, field)) return
  if (textOnly.has(field) && !nodes.every((node) => textKinds.has(node.kind))) return
  let value: string | number
  if (field === 'background' || field === 'color' || field === 'borderColor') {
    const color = typeof input === 'string' && normalizeColor(input)
    if (!color) return
    value = color
  } else {
    if (typeof input !== 'number' || !Number.isFinite(input)) return
    value = clampNumber(field, input)
  }
  const target = device === 'desktop' ? 'style' : device
  const commands: Command[] = []
  for (const node of nodes) {
    const root = effectiveRoot(node, sources)
    if (root.tokenRefs?.some((ref) => ref.field === field)) continue
    const current = currentStyle(root, device)
    if (normalized(current[field]) === value) continue
    // 引擎整端替换：只展开目标端自己的稀疏字段，避免固化继承或丢失其他覆盖。
    commands.push({ type: 'patch', id: node.id, patch: { [target]: { ...node[target], [field]: value } } })
  }
  if (commands.length) return { type: 'batch', commands }
}
