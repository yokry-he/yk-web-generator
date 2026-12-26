import {
  activeAppearance, appearanceChoices, appearanceNumbers, corners, filterFields, gradientFields, maskFields,
  sameShadows, typography, overlayFields,
} from './appearance'
import { deviceStyle } from './canvasStyle'
import { sameGradientStops } from './gradientLayers'
import { borderDefault, borderFields } from './borders'
import { resolveInstance } from './instances'
import type { Command, DesignNode, Device, NodeKind, NodePatch, NodeStyle } from './model'

// 与属性栏的外观、效果和文字分组一致。悬停动效不是按钮状态配色。
const shared = [
  ...borderFields,
  ...corners,
  ...gradientFields,
  ...overlayFields,
  ...filterFields,
  ...maskFields,
  'shadows',
  'radius',
  'background',
  'gradientEnd',
  'gradientAngle',
  'borderWidth',
  'borderColor',
  'opacity',
  'blur',
  'shadow',
  'hover',
] as const
const textFields = [...typography, 'fontFamily', 'fontSize', 'weight', 'lineHeight', 'textAlign', 'color'] as const
const withText = [...shared, ...textFields] as const
type Appearance = Pick<NodeStyle, (typeof withText)[number]>

// 只补画布可确定的默认值；透明背景、currentColor、父级继承值不猜测，未指定则保留目标。
const defaults: Appearance = {
  radius: 0,
  borderWidth: 0,
  gradientEnd: '',
  gradientAngle: 135,
  opacity: 100,
  blur: 0,
  shadow: 'none',
  hover: 'none',
}
const title = { fontSize: 20, weight: 600, lineHeight: 1.4 } as const
const textDefaults: Partial<Record<NodeKind, Appearance>> = {
  heading: { fontSize: 32, weight: 700, lineHeight: 1.25 },
  text: {},
  button: {
    fontSize: 15,
    weight: 600,
    lineHeight: 1.4,
    textAlign: 'center',
    radius: 6,
    color: '#ffffff',
    background: '#1d293d',
  },
  form: title,
  widget: title,
}

function effective(node: DesignNode, source: DesignNode | undefined, device: Device) {
  if (node.kind === 'instance') {
    if (!source || source.id !== node.sourceId || source.kind === 'instance') return
    // 只解析根样式，跳过实例文案覆盖导致的子树遍历。
    node = resolveInstance(node.textOverrides?.length ? { ...node, textOverrides: [] } : node, source)
  }
  const text = textDefaults[node.kind]
  return {
    fields: text ? withText : shared,
    style: { ...defaults, ...text, ...deviceStyle(node, device) },
  }
}

export function captureAppearance(node: DesignNode, source: DesignNode | undefined, device: Device) {
  const root = effective(node, source, device)
  const snapshot: Appearance = {}
  if (root) {
    for (const field of root.fields) {
      if (!activeAppearance(field, root.style)) continue
      if (field === 'gradientStops' && root.style.gradientStops) {
        snapshot.gradientStops = root.style.gradientStops.map(stop => Object.freeze({ ...stop }))
        Object.freeze(snapshot.gradientStops)
        continue
      }
      if (field === 'shadows' && root.style.shadows) {
        snapshot.shadows = root.style.shadows.map((layer) => Object.freeze({ ...layer }))
        Object.freeze(snapshot.shadows)
        continue
      }
      const value = root.style[field]
      if (value !== undefined) Object.assign(snapshot, { [field]: value })
    }
  }
  return Object.freeze(snapshot)
}

function comparable(value: Appearance[keyof Appearance]) {
  return typeof value === 'string' && value.startsWith('#') ? value.toLowerCase() : value
}

// 旧快照不含高级字段。仅当目标已有不同的有效值时才补默认值，不把它们写进每份文档。
function fallback(field: keyof Appearance, target: NodeStyle) {
  if (field === 'gradientMiddle' || field === 'gradientStart' || field === 'overlayColor' || field === 'overlayEnd') return ''
  if (field === 'gradientOpacity' && target.backgroundImage) return 60
  if (Object.hasOwn(appearanceNumbers, field)) return appearanceNumbers[field as keyof typeof appearanceNumbers].initial
  if (Object.hasOwn(appearanceChoices, field)) return appearanceChoices[field as keyof typeof appearanceChoices].initial
}

export function pasteAppearance(
  appearance: ReturnType<typeof captureAppearance>,
  nodes: DesignNode[],
  device: Device,
  sources?: ReadonlyMap<string, DesignNode>,
): Command | null {
  if (!nodes.length || nodes.some((node) => node.locked)) return null
  if (!Object.keys(appearance).length) return null
  const carriesText = textFields.some((key) => appearance[key] !== undefined)
  if (new Set(nodes.map((node) => node.id)).size !== nodes.length) return null
  const key = device === 'desktop' ? 'style' : device
  const patches = new Map<string, NodePatch>()

  // 同选源和实例时，先算源补丁，避免把即将继承的值固化为实例覆盖。
  const ordered = [
    ...nodes.filter((node) => node.kind !== 'instance'),
    ...nodes.filter((node) => node.kind === 'instance'),
  ]
  for (const node of ordered) {
    const source = node.sourceId ? sources?.get(node.sourceId) : undefined
    const patch = source && patches.get(source.id)
    const root = effective(node, source && patch ? { ...source, ...patch } : source, device)
    if (!root) return null
    let next: NodeStyle | undefined
    for (const field of root.fields) {
      if (field === 'shadows') {
        const layers = appearance.shadows ?? []
        if (sameShadows(layers, root.style.shadows ?? [])) continue
        next ??= { ...node[key] }
        next.shadows = layers.map((layer) => ({ ...layer }))
        continue
      }
      if (!activeAppearance(field, appearance) && !(field === 'backgroundBlendMode' && appearance[field])) continue
      if (field === 'gradientStops') {
        const stops = appearance.gradientStops ?? []
        if (sameGradientStops(stops, root.style.gradientStops ?? [])) continue
        next ??= { ...node[key] }
        next.gradientStops = stops.map(stop => ({ ...stop }))
        continue
      }
      if (!carriesText && typography.some((key) => key === field)) continue
      // 缺失的角会跟随粘贴后的统一圆角，而非粘贴前的目标圆角。
      const initial = corners.some((key) => key === field)
        ? appearance.radius
        : fallback(field, root.style) ?? borderDefault(field, appearance)
      const value = appearance[field] ?? initial
      if (value === undefined || comparable(value) === comparable(root.style[field] ?? initial)) continue
      // 引擎整端替换，仅复制目标自己的稀疏覆盖，不展开源布局或其他断点。
      next ??= { ...node[key] }
      Object.assign(next, { [field]: value })
    }
    if (next) patches.set(node.id, { [key]: next })
  }

  // 纯 patch 批次沿用原选区，历史仅入栈一次。
  const commands: Command[] = []
  for (const { id } of nodes) {
    const patch = patches.get(id)
    if (patch) commands.push({ type: 'patch', id, patch })
  }
  return commands.length ? { type: 'batch', commands } : null
}
