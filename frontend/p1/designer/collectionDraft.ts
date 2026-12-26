import { validateCollections, type Collection, type CollectionField } from './collections'

// 编辑时标识可能暂时为空或重复。用本地编号维持引用，避免改名、调序或复用旧标识时公开错列。
export interface DraftField extends Omit<CollectionField, 'target'> {
  uid: number
  target: number | null
}
export interface DraftCollection {
  uid: number
  name: string
  key: string
  fields: DraftField[]
  publish?: { label: number | null; value: number | null }
}

let seq = 0
export function editCollections(items: Collection[]): DraftCollection[] {
  const ids = new Map(items.map(item => [item.key, ++seq]))
  return items.map(({ key, name, fields, publish }) => {
    const rows = fields.map(({ target, ...field }) => ({
      ...field, uid: ++seq, target: target ? ids.get(target) ?? null : null,
    }))
    const fieldId = (key: string) => rows.find(row => row.key === key)?.uid ?? null
    return {
      key, name, uid: ids.get(key)!, fields: rows,
      publish: publish && { label: fieldId(publish.label), value: fieldId(publish.value) },
    }
  })
}

export function collectionValues(items: DraftCollection[]): Collection[] {
  return items.map(({ name, key, fields, publish }) => {
    const fieldKey = (id: number | null) => fields.find(f => f.uid === id)?.key ?? ''
    const result: Collection = {
      key, name,
      fields: fields.map(({ key, label, kind, required, target }) => {
        const field: CollectionField = { key, label, kind, required }
        if (kind === 'ref') field.target = items.find(item => item.uid === target)?.key ?? ''
        return field
      }),
    }
    if (publish) result.publish = { label: fieldKey(publish.label), value: fieldKey(publish.value) }
    return result
  })
}

export function collectionError(items: Collection[]) {
  for (const item of items) {
    const missing = item.fields.find(field => field.kind === 'ref' && !field.target)
    if (missing) return `${item.name} · ${missing.label}：请选择关联集合`
    if (item.publish && (!item.publish.label || !item.publish.value)) return `${item.name}：请选齐两列或关闭公开`
  }
  try {
    validateCollections(items)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : '数据模型格式有误'
  }
}

function availableKey(base: string, rows: { key: string }[]) {
  let key = base
  let suffix = 1
  while (rows.some(row => row.key === key)) key = base + '-' + ++suffix
  return key
}

export function addDraftField(item: DraftCollection) {
  if (item.fields.length >= 8) return
  const field: DraftField = {
    uid: ++seq, key: availableKey('field', item.fields), label: '新字段',
    kind: 'text', required: false, target: null,
  }
  item.fields.push(field)
  return field.uid
}

export function clearPublicField(item: DraftCollection, uid: number) {
  if (item.publish?.label === uid) item.publish.label = null
  if (item.publish?.value === uid) item.publish.value = null
}

export const presets = { articles: '文章', products: '产品', categories: '栏目', 'page-copy': '页面文案', custom: '自定义' }
export function addDraftCollection(items: DraftCollection[], preset: keyof typeof presets) {
  if (items.length >= 12) return
  const field = (key: string, label: string, kind: CollectionField['kind'] = 'text', required = false) =>
    ({ key, label, kind, required })
  const fields = {
    articles: [field('title', '标题', 'text', true), field('body', '正文', 'body'), field('date', '发布日期', 'date')],
    products: [field('name', '产品名称', 'text', true), field('price', '价格', 'number', true), field('description', '介绍', 'body')],
    categories: [field('name', '栏目名称', 'text', true), field('rank', '排序', 'number')],
    'page-copy': [field('variable', '项目变量名', 'text', true), field('copy', '页面文案', 'body', true)],
    custom: [field('name', '名称', 'text', true), field('value', '内容')],
  }
  const [item] = editCollections([{
    key: availableKey(preset, items), name: presets[preset], fields: fields[preset],
  }])
  items.push(item!)
  return item!.uid
}
