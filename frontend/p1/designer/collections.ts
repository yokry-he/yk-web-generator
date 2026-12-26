export interface CollectionField {
  key: string
  label: string
  kind: 'text' | 'body' | 'number' | 'date' | 'ref'
  required: boolean
  target?: string
}
export interface Collection {
  key: string
  name: string
  fields: CollectionField[]
  publish?: { label: string; value: string }
}

function fail(message: string): never {
  throw new Error(message)
}
function list(raw: unknown, min: number, max: number, name: string): unknown[] {
  if (!Array.isArray(raw) || Object.getPrototypeOf(raw) !== Array.prototype || raw.length < min || raw.length > max ||
    Reflect.ownKeys(raw).length !== raw.length + 1) fail(name + '数量应为 ' + min + ' 至 ' + max)
  return Array.from({ length: raw.length }, (_, i) => {
    const slot = Object.getOwnPropertyDescriptor(raw, i)
    if (!slot?.enumerable || !('value' in slot)) fail(name + '列表格式错误')
    return slot.value
  })
}
function shape(raw: unknown, keys: string[]): asserts raw is Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Object.getPrototypeOf(raw) !== Object.prototype) fail('模型结构不正确')
  for (const key of Reflect.ownKeys(raw)) {
    const slot = Object.getOwnPropertyDescriptor(raw, key)
    if (typeof key !== 'string' || !keys.includes(key) || !slot?.enumerable || !('value' in slot)) fail('模型包含未知字段')
  }
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(value) || ['id', 'constructor', 'prototype'].includes(value))
    fail('标识以小写字母开头，可含数字和连字符，最长 40 位，不能使用保留字')
}
function title(value: unknown) {
  if (typeof value !== 'string' || !value || value !== value.trim() || [...value].length > 40) fail('名称须为 1 至 40 字且首尾无空格')
}
export function validateCollections(items: unknown): asserts items is Collection[] {
  const refs = new Map<string, string[]>()
  for (const item of list(items, 0, 12, '集合')) {
    shape(item, ['key', 'name', 'fields', 'publish'])
    identifier(item.key)
    title(item.name)
    if (refs.has(item.key)) fail('集合标识重复：' + item.key)
    const edges: string[] = []
    refs.set(item.key, edges)
    const fields = new Set<string>()
    const visible = new Set<string>()
    for (const f of list(item.fields, 2, 8, '每个集合的字段')) {
      shape(f, ['key', 'label', 'kind', 'required', 'target'])
      identifier(f.key)
      title(f.label)
      if (fields.has(f.key)) fail('字段标识重复：' + f.key)
      fields.add(f.key)
      if (typeof f.required !== 'boolean') fail('请指定是否必填')
      if (f.kind === 'ref') {
        identifier(f.target)
        edges.push(f.target)
      } else {
        if (!['text', 'body', 'number', 'date'].some(k => k === f.kind) || 'target' in f) fail('字段类型或关联目标无效')
        visible.add(f.key)
      }
    }
    if ('publish' in item) {
      const p = item.publish
      shape(p, ['label', 'value'])
      if (typeof p.label !== 'string' || typeof p.value !== 'string' || p.label === p.value ||
        !visible.has(p.label) || !visible.has(p.value)) fail('请选择两个不同的非关联字段作为公开列')
    }
  }
  // 不允许形成互相依赖、无法创建第一条记录的模型。
  const active = new Set<string>()
  const done = new Set<string>()
  function visit(id: string) {
    if (done.has(id)) return
    if (active.has(id)) fail('集合之间存在循环关联')
    const dependencies = refs.get(id)
    if (!dependencies) fail('关联集合不存在：' + id)
    active.add(id)
    dependencies.forEach(visit)
    active.delete(id)
    done.add(id)
  }
  refs.forEach((_, id) => visit(id))
}
