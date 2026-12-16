import { componentPropertyValueMatches, type ComponentPropertySchema, type ComponentRegistry } from './registry'
import type { BuilderDocument, BuilderNode, BuilderPage, ProjectComponentDefinition } from './types'

export const maxBusinessQueries = 16

export interface BusinessRepeat {
  queryId: string
  fields: Record<string, { column: string; format: 'text' | 'cnyCents' }>
}
export type BusinessRows = Record<string, readonly Record<string, string>[]>
const textProperties = new Set(['text', 'heading', 'eyebrow', 'title', 'label', 'alt', 'avatarAlt', 'imageAlt', 'posterAlt', 'brand', 'copyright', 'name', 'role', 'summary', 'outcome', 'message'])
const ownRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

export function parseBusinessRepeat(raw: unknown): BusinessRepeat | undefined {
  if (raw === undefined || raw === '') return undefined
  const invalid = () => new Error('业务列表配置无效')
  if (typeof raw !== 'string' || raw.length > 16384) throw invalid()
  const obj: unknown = JSON.parse(raw)
  if (!ownRecord(obj) || Object.keys(obj).length !== 2 || typeof obj.queryId !== 'string'
    || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(obj.queryId) || !ownRecord(obj.fields)) throw invalid()
  const fields = Object.entries(obj.fields)
  if (fields.length === 0 || fields.length > 32) throw invalid()
  for (const [key, value] of fields) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(key) || key === 'constructor' || key === 'prototype'
      || !ownRecord(value) || Object.keys(value).length !== 2
      || typeof value.column !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(value.column)
      || (value.format !== 'text' && value.format !== 'cnyCents')) throw invalid()
  }
  // 此固定形状只含字符串和对象，字符串标记的数量可以检出 JSON.parse 覆盖的重复键。
  if (raw.match(/"(?:\\[\s\S]|[^"\\])*"/g)?.length !== 3 + fields.length * 5) throw invalid()
  return obj as unknown as BusinessRepeat
}

function businessSchemas(definition: ProjectComponentDefinition, registry: ComponentRegistry, nodes?: Map<string, BuilderNode>) {
  if (!nodes) {
    nodes = new Map()
    const pending = [definition.root]
    while (pending.length) {
      const node = pending.pop()!
      if (nodes.has(node.id) || nodes.size >= 128) throw new Error('组件定义包含无效节点')
      nodes.set(node.id, node)
      for (const group of Object.values(node.children)) pending.push(...group)
    }
  }
  const schemas = new Map<string, ComponentPropertySchema>()
  for (const field of definition.fields) {
    const target = nodes.get(field.nodeId)
    const schema = target && registry.get(target.componentType, target.componentVersion)?.propertySchemas[field.property]
    if ((schema?.kind === 'text' && textProperties.has(field.property))
      || (schema?.kind === 'asset' && schema.kinds.length === 1 && schema.kinds[0] === 'image')) schemas.set(field.key, schema)
  }
  return schemas
}

export function businessRepeatFields(definition: ProjectComponentDefinition, registry: ComponentRegistry) {
  const schemas = businessSchemas(definition, registry)
  return definition.fields.filter(field => schemas.has(field.key))
}

export function checkedBusinessFields(repeat: BusinessRepeat, definition: ProjectComponentDefinition, registry: ComponentRegistry, nodes?: Map<string, BuilderNode>) {
  const schemas = businessSchemas(definition, registry, nodes)
  for (const [key, field] of Object.entries(repeat.fields)) {
    const schema = schemas.get(key)
    if (!schema || (field.format === 'cnyCents' && schema.kind !== 'text')) throw new Error('业务字段与公开属性不匹配')
  }
  return schemas
}

export function businessQueryIDs(page: BuilderPage): string[] {
  const ids = new Set<string>()
  const pending = [page.root]
  let count = 0
  while (pending.length) {
    const node = pending.pop()!
    if (++count > 10000) throw new Error('业务列表超出页面展开上限')
    if (node.componentType === 'project.instance') {
      const config = parseBusinessRepeat(node.props.repeat)
      if (config) ids.add(config.queryId)
    }
    for (const group of Object.values(node.children)) pending.push(...group)
  }
  if (ids.size > maxBusinessQueries) throw new Error('每个文档最多使用十六个业务查询')
  return [...ids].sort()
}

export function businessDocumentQueryIDs(document: BuilderDocument): string[] {
  const ids = new Set(document.pages.flatMap(businessQueryIDs))
  if (ids.size > maxBusinessQueries) throw new Error('每个文档最多使用十六个业务查询')
  return [...ids].sort()
}

// 保留 SQL BIGINT 全部有效位。NULL 在查询 API 中表示为空字符串，只能用于可选文案。
export function businessRowValues(repeat: BusinessRepeat, schemas: Map<string, ComponentPropertySchema>, row: Record<string, string>, registry: ComponentRegistry) {
  const values: Record<string, string> = Object.create(null)
  for (const [key, field] of Object.entries(repeat.fields)) {
    if (!row || !Object.hasOwn(row, field.column) || typeof row[field.column] !== 'string') throw new Error('业务查询未返回所需的列')
    let value = row[field.column]!
    if (field.format === 'cnyCents') {
      if (!/^-?[0-9]{1,20}$/.test(value)) throw new Error('价格字段必须为整数分')
      const amount = BigInt(value)
      const digits = (amount < 0n ? -amount : amount).toString().padStart(3, '0')
      value = '¥' + (amount < 0n ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2)
    }
    if (!componentPropertyValueMatches(schemas.get(key)!, value, registry)) throw new Error('业务字段与组件属性不匹配')
    values[key] = value
  }
  return values
}
