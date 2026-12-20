import { variantFields } from './model'
import { DesignSources, sameRecords } from './designSystem'
import type { DesignDoc, DesignNode, DesignPage, Device, NodeStyle } from './model'

export function sourcesFor(doc?: DesignDoc) {
  const sources = new DesignSources(doc?.styleTokens)
  function visit(node: DesignNode) {
    if (node.reusable && node.kind !== 'instance') sources.set(node.id, node)
    node.children.forEach(visit)
  }
  doc?.pages.forEach((page) => page.nodes.forEach(visit))
  return sources
}

export function makeInstance(source: DesignNode): DesignNode {
  return { id: crypto.randomUUID(), kind: 'instance', sourceId: source.id, text: '', children: [], style: {} }
}

const textKinds = new Set<DesignNode['kind']>(['heading', 'text', 'button', 'image', 'form', 'widget'])
export function canOverrideText(node: DesignNode) {
  return textKinds.has(node.kind)
}

function applyProperties(nodes: DesignNode[], values: ReadonlyMap<string, string | boolean>): DesignNode[] {
  let result: DesignNode[] | undefined
  nodes.forEach((node, i) => {
    const children = node.children.length ? applyProperties(node.children, values) : node.children
    const value = values.get(node.id)
    if (children !== node.children || value !== undefined) {
      result ??= nodes.slice()
      const next = { ...node, children }
      if (typeof value === 'string') {
        next.text = value
        delete next.textRuns
      }
      if (typeof value === 'boolean') next.hidden = !value
      result[i] = next
    }
  })
  return result ?? nodes
}

function selectedStyle(instance: DesignNode, source: DesignNode) {
  if (instance.variantId) return source.variants?.find((v) => v.id === instance.variantId)?.style
}

function resolveRoot(instance: DesignNode, source: DesignNode, variant?: NodeStyle): DesignNode {
  // 实例断点 > 实例通用样式 > 命名变体 > 源断点 > 源通用样式。
  const overrides = variant ? { ...variant, ...instance.style } : instance.style
  const root = {
    ...source,
    text: instance.customText || source.text,
    style: { ...source.style, ...overrides },
  }
  delete root.reusable
  delete root.componentProps
  delete root.allowNested
  delete root.variants
  delete root.locked
  const rootProp = source.componentProps?.find((prop) => prop.targetId === source.id)
  const value = rootProp && instance.propValues?.find((item) => item.id === rootProp.id)?.value
  if (typeof value === 'string') root.text = value
  // 实例覆盖持有独立原文，即使刚好等长也不应沿用源范围。
  if (instance.customText || typeof value === 'string') delete root.textRuns
  // 解绑时保留仍生效的令牌，但被变体或局部值盖住的源令牌不能重新出现。
  if (source.tokenRefs?.length || instance.tokenRefs?.length) {
    const inherited = source.tokenRefs?.filter(({ field }) =>
      overrides[field] === undefined && !instance.tokenRefs?.some((ref) => ref.field === field),
    )
    root.tokenRefs = [...(inherited ?? []), ...(instance.tokenRefs ?? [])]
    if (!root.tokenRefs.length) delete root.tokenRefs
  }
  if (root.hidden) root.hidden = false
  if (instance.name) root.name = instance.name
  for (const device of ['tablet', 'mobile'] as const) {
    if (!source[device] && !instance[device]) continue
    const local = { ...source[device] }
    for (const key of Object.keys(overrides) as (keyof NodeStyle)[]) delete local[key]
    for (const ref of instance.tokenRefs ?? []) delete local[ref.field]
    Object.assign(local, instance[device])
    if (Object.keys(local).length) root[device] = local
    else delete root[device]
  }
  return root
}

function instanceChildren(instance: DesignNode, source: DesignNode) {
  if (!instance.textOverrides?.length && !instance.propValues?.length) return source.children
  const values = new Map<string, string | boolean>(instance.textOverrides?.map((item) => [item.id, item.text]))
  for (const item of instance.propValues ?? []) {
    const prop = source.componentProps?.find((entry) => entry.id === item.id)
    if (prop && prop.targetId !== source.id) values.set(prop.targetId, item.value)
  }
  return values.size ? applyProperties(source.children, values) : source.children
}

// 预览与解除关联都按同一优先级展开；子树保持只读，由引擎在解绑时重新分配 ID。
export function resolveInstance(instance: DesignNode, source: DesignNode): DesignNode {
  const root = resolveRoot(instance, source, selectedStyle(instance, source))
  root.children = instanceChildren(instance, source)
  return root
}

// 只让外层实例参与父布局。尺寸若在内层再应用一次，会把 50% 宽度缩成 25%。
const outer = [
  'rotation', 'originX', 'originY', 'lockAspect', 'resizeAnchor', 'aspectRatio',
  'width', 'maxWidth', 'position', 'x', 'y', 'grow', 'self', 'zIndex', 'stickyTop',
  'widthMode', 'widthPx', 'heightMode', 'heightPx', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
] as const
export function instanceLayout(
  instance: DesignNode,
  source: DesignNode | undefined,
  device: Device,
  previous?: NodeStyle,
): NodeStyle {
  const style: NodeStyle = {
    ...source?.style,
    ...(device !== 'desktop' && source?.[device]),
    ...instance.style,
    ...(device !== 'desktop' && instance[device]),
  }
  const result: NodeStyle = {}
  for (const key of outer) if (style[key] !== undefined) Object.assign(result, { [key]: style[key] })
  return previous && sameStyle(previous, result) ? previous : result
}

function contentRoot(instance: DesignNode, source: DesignNode, variant?: NodeStyle) {
  const root = resolveRoot(instance, source, variant)
  for (const style of [root.style, root.tablet, root.mobile]) {
    if (style) for (const key of outer) delete style[key]
  }
  return root
}

export function instanceContent(instance: DesignNode, source: DesignNode) {
  const root = contentRoot(instance, source, selectedStyle(instance, source))
  root.children = instanceChildren(instance, source)
  return root
}

export interface InstanceProjection {
  instance: DesignNode
  source: DesignNode
  variant?: NodeStyle
  page: DesignPage
}

function sameStyle(a?: NodeStyle, b?: NodeStyle) {
  if (a === b) return true
  let key: keyof NodeStyle
  for (key in a) if (a?.[key] !== b?.[key]) return false
  for (key in b) if (b?.[key] !== a?.[key]) return false
  return true
}

function sameRootContent(instance: DesignNode, source: DesignNode, previous: InstanceProjection) {
  const old = previous.source
  return (
    previous.instance.id === instance.id &&
    previous.instance.name === instance.name &&
    previous.instance.customText === instance.customText &&
    previous.instance.tokenRefs === instance.tokenRefs &&
    old.tokenRefs === source.tokenRefs &&
    old.motion === source.motion &&
    old.id === source.id &&
    old.kind === source.kind &&
    old.name === source.name &&
    old.text === source.text &&
    old.textRuns === source.textRuns &&
    old.asset === source.asset &&
    old.href === source.href &&
    old.toggleTarget === source.toggleTarget &&
    old.steps === source.steps &&
    old.form === source.form &&
    old.widget === source.widget &&
    old.hidden === source.hidden
  )
}

// 文档不可变。只保留当前实例上一次的输入和页面，不按源 ID 共享交互状态。
export function projectInstance(
  instance: DesignNode,
  source: DesignNode,
  previous?: InstanceProjection | null,
): InstanceProjection {
  const variant = selectedStyle(instance, source)
  const sameChildren =
    previous &&
    previous.source.children === source.children &&
    previous.source.componentProps === source.componentProps &&
    previous.instance.propValues === instance.propValues &&
    previous.instance.textOverrides === instance.textOverrides
  const sameContent = sameChildren && sameRootContent(instance, source, previous)

  // 引擎更新任一变体时会复制整组样式。仅比较所选变体，不展开无关实例的子树和断点。
  if (
    sameContent &&
    previous.instance === instance &&
    previous.source.style === source.style &&
    previous.source.tablet === source.tablet &&
    previous.source.mobile === source.mobile &&
    (previous.variant === variant ||
      variantFields.every(
        (key) => instance.style[key] !== undefined || previous.variant?.[key] === variant?.[key],
      ))
  ) {
    return previous
  }
  const root = contentRoot(instance, source, variant)
  const prior = previous?.page.nodes[0]
  // 外层尺寸变化、被变体或本地样式遮住的值变化，不影响内层画布。
  if (
    sameContent &&
    prior &&
    sameRecords(prior.tokenRefs, root.tokenRefs) &&
    sameStyle(prior.style, root.style) &&
    sameStyle(prior.tablet, root.tablet) &&
    sameStyle(prior.mobile, root.mobile)
  ) {
    return previous
  }
  root.children = sameChildren && prior ? prior.children : instanceChildren(instance, source)
  return { instance, source, variant, page: { id: instance.id, name: source.name || source.text, nodes: [root] } }
}
