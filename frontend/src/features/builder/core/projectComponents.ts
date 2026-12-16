import { businessDocumentQueryIDs, businessRowValues, checkedBusinessFields, parseBusinessRepeat, type BusinessRows } from './businessRepeat'
import { componentPropertyValueMatches, type ComponentRegistry } from './registry'
import type { BuilderDocument, BuilderNode, BuilderPage, ProjectComponentDefinition, ResponsiveValue } from './types'

export const PROJECT_INSTANCE = 'project.instance'

export function validComponentKey(key: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(key) && !['prototype', 'constructor', '__proto__'].includes(key)
}

export function createProjectInstance(definitionId: string, id: string): BuilderNode {
  return {
    id, kind: 'component', componentType: PROJECT_INSTANCE, componentVersion: 1,
    props: { definitionId, values: '{}' }, styles: {}, responsive: {}, effects: [], bindings: {},
    visibility: { base: true }, editor: { locked: false }, children: {},
  }
}

export function canPlaceProjectDefinition(
  registry: ComponentRegistry,
  definition: ProjectComponentDefinition,
  parentType: string,
  slotName: string,
): boolean {
  return registry.canPlace(PROJECT_INSTANCE, parentType, slotName)
    && registry.canPlace(definition.root.componentType, parentType, slotName)
}

function checkLabel(value: string): boolean {
  return value.trim().length > 0 && value.length <= 80
}

export function inspectDefinition(definition: ProjectComponentDefinition, registry: ComponentRegistry) {
  if (!checkLabel(definition.name) || definition.fields.length > 32) throw new Error('组件名称或属性数量无效')
  const nodes = new Map<string, BuilderNode>()
  const pending = [definition.root]
  while (pending.length) {
    const node = pending.pop()!
    if (!node || nodes.size >= 128 || nodes.has(node.id) || node.kind === 'page-root' || node.componentType === PROJECT_INSTANCE) {
      throw new Error('组件定义包含无效节点或嵌套实例')
    }
    nodes.set(node.id, node)
    for (const group of Object.values(node.children)) pending.push(...group)
  }
  const keys = new Set<string>()
  const targets = new Set<string>()
  for (const field of definition.fields) {
    const target = nodes.get(field.nodeId)
    const property = target && registry.get(target.componentType, target.componentVersion)?.propertySchemas[field.property]
    const address = JSON.stringify([field.nodeId, field.property])
    if (!validComponentKey(field.key) || !checkLabel(field.label) || keys.has(field.key) || targets.has(address)
      || !target || !Object.hasOwn(target.props, field.property) || typeof target.props[field.property] !== 'string'
      || !property || !['text', 'enum', 'asset'].includes(property.kind)) throw new Error('公开属性与组件定义不匹配')
    keys.add(field.key)
    targets.add(address)
  }
  return nodes
}

function overridesFor(instance: BuilderNode): Record<string, string> {
  const encoded = instance.props.values
  if (typeof encoded !== 'string' || encoded.length > 262144) throw new Error('实例属性无效')
  const overrides: unknown = JSON.parse(encoded)
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)
    || Object.entries(overrides).some(([key, value]) => !validComponentKey(key) || typeof value !== 'string')) {
    throw new Error('实例属性必须为字符串映射')
  }
  // JSON.parse 会丢弃同名键。已验证为字符串映射，每项恰有两个字符串标记。
  if ((encoded.match(/"(?:\\[\s\S]|[^"\\])*"/g)?.length ?? 0) !== 2 * Object.keys(overrides).length) {
    throw new Error('实例属性键重复')
  }
  return overrides as Record<string, string>
}

export function validateInstanceOverrides(
  instance: BuilderNode, definition: ProjectComponentDefinition, nodes: Map<string, BuilderNode>, registry: ComponentRegistry,
) {
  const repeat = parseBusinessRepeat(instance.props.repeat)
  if (repeat) checkedBusinessFields(repeat, definition, registry, nodes)
  if (Object.keys(instance.bindings).length) throw new Error('实例绑定应在组件定义的属性上配置')
  for (const [key, value] of Object.entries(overridesFor(instance))) {
    const field = definition.fields.find(item => item.key === key)
    const node = field && nodes.get(field.nodeId)
    const schema = node && field && registry.get(node.componentType, node.componentVersion)?.propertySchemas[field.property]
    if (!schema || !componentPropertyValueMatches(schema, value, registry)) throw new Error('实例覆盖值与公开属性不匹配')
  }
  return repeat
}

function combinedVisibility(inner: ResponsiveValue<boolean>, outer: ResponsiveValue<boolean>): ResponsiveValue<boolean> {
  const result: ResponsiveValue<boolean> = { base: inner.base && outer.base }
  for (const key of ['tablet', 'desktop'] as const) {
    if (inner[key] !== undefined || outer[key] !== undefined) {
      result[key] = (inner[key] ?? (key === 'desktop' ? inner.tablet : undefined) ?? inner.base)
        && (outer[key] ?? (key === 'desktop' ? outer.tablet : undefined) ?? outer.base)
    }
  }
  return result
}

interface ProjectionBudget {
  ids: Set<string>
  bytes: number
}
const utf8 = new TextEncoder()

// 累计已经输出的节点与字节，所有列表（离线导出时包括所有页面）共用一次预算。
function reserveNode(node: BuilderNode, budget?: ProjectionBudget) {
  if (!budget) return
  const emptySlots = Object.fromEntries(Object.keys(node.children).map(key => [key, []]))
  budget.bytes += utf8.encode(JSON.stringify({ ...node, children: emptySlots })).length
    + Object.values(node.children).reduce((n, group) => n + Math.max(0, group.length - 1), 0)
  if (budget.ids.has(node.id) || budget.ids.size >= 10000 || budget.bytes > 10 * 1024 * 1024) throw new Error('业务列表超出页面展开上限或节点标识冲突')
  budget.ids.add(node.id)
}

export function expandProjectPage(page: BuilderPage, definitions: BuilderDocument['projectComponents'], rows?: BusinessRows, registry?: ComponentRegistry) {
  return projectPage(page, definitions, rows, registry, rows && { ids: new Set(), bytes: 0 }, false)
}

export function expandBusinessPages(document: BuilderDocument, rows: BusinessRows, registry: ComponentRegistry): BuilderPage[] {
  businessDocumentQueryIDs(document)
  const budget: ProjectionBudget = { ids: new Set(), bytes: 0 }
  return document.pages.map(page => projectPage(page, document.projectComponents, rows, registry, budget, true).page)
}

function projectPage(page: BuilderPage, definitions: BuilderDocument['projectComponents'], rows: BusinessRows | undefined, registry: ComponentRegistry | undefined, budget: ProjectionBudget | undefined, visitor: boolean) {
  const owners = new Map<string, string>()
  if (!budget && (!definitions || !Object.keys(definitions).length)) return { page, owners }

  function instanceRoot(instance: BuilderNode, definition: ProjectComponentDefinition, owner: string, overrides: Record<string, string>): BuilderNode {
    const byNode = new Map<string, Record<string, string>>()
    for (const field of definition.fields) {
      if (!Object.hasOwn(overrides, field.key)) continue
      byNode.set(field.nodeId, { ...byNode.get(field.nodeId), [field.property]: overrides[field.key]! })
    }
    function copy(node: BuilderNode): BuilderNode {
      const id = node === definition.root ? instance.id : JSON.stringify([instance.id, node.id])
      owners.set(id, owner)
      const patch = byNode.get(node.id)
      const result = {
        ...node, id, props: patch ? { ...node.props, ...patch } : node.props,
        bindings: patch ? Object.fromEntries(Object.entries(node.bindings).filter(([field]) => !Object.hasOwn(patch, field))) : node.bindings,
      }
      if (node === definition.root) {
        result.visibility = combinedVisibility(node.visibility, instance.visibility)
        result.styles = { ...node.styles, ...instance.styles }
        result.responsive = { ...node.responsive, ...instance.responsive }
      }
      reserveNode(result, budget)
      result.children = Object.fromEntries(Object.entries(node.children).map(([slot, group]) => [slot, group.map(copy)]))
      return result
    }
    return copy(definition.root)
  }

  function expandInstance(instance: BuilderNode): BuilderNode[] {
    const id = instance.props.definitionId
    if (!definitions || typeof id !== 'string' || !Object.hasOwn(definitions, id)) throw new Error('组件定义不存在')
    const definition = definitions[id]!
    const base = overridesFor(instance)
    const repeat = parseBusinessRepeat(instance.props.repeat)
    if (!repeat || !rows) return [instanceRoot(instance, definition, instance.id, base)]
    if (!registry || !Object.hasOwn(rows, repeat.queryId)) throw new Error('业务查询未执行')
    const records = rows[repeat.queryId]
    if (!Array.isArray(records) || records.length > 100) throw new Error('业务查询返回行数超出上限')
    const schemas = checkedBusinessFields(repeat, definition, registry)
    const keys = new Map<string, number>()
    if (!visitor) for (const row of records) {
      if (row && Object.hasOwn(row, 'id') && typeof row.id === 'string' && row.id) keys.set(row.id, (keys.get(row.id) ?? 0) + 1)
    }
    return records.map((row, index) => {
      // 访客只得到访问期序号。画布保留唯一业务主键以便 Vue 在排序后复用同一行。
      const rowID = !visitor && keys.get(row?.id) === 1
        ? JSON.stringify(['row', instance.id, row.id])
        : 'repeat:' + utf8.encode(instance.id).length + ':' + instance.id + ':' + index
      const values = { ...base, ...businessRowValues(repeat, schemas, row, registry) }
      if (JSON.stringify(values).length > 262144) throw new Error('业务行超出组件实例的属性覆盖上限')
      return instanceRoot({ ...instance, id: rowID }, definition, instance.id, values)
    })
  }

  const root = { ...page.root }
  const pending = [root]
  while (pending.length) {
    const parent = pending.pop()!
    parent.children = Object.fromEntries(Object.entries(parent.children).map(([slot, group]) => [slot, group.flatMap(node => {
      if (node.componentType === PROJECT_INSTANCE) return expandInstance(node)
      const copy = { ...node }
      pending.push(copy)
      return [copy]
    })]))
    reserveNode(parent, budget)
  }
  return { page: { ...page, root }, owners }
}
