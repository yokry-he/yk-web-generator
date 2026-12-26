import type { Collection } from './collections'
import { projectDraft, type DraftTable } from './datasetDraft'
import type { WidgetKind } from './model'

export type PublishedColumns = NonNullable<Collection['publish']>

// 手填标识和选择集合使用同一套约束，避免同名接口绕过公开列和图表校验。
export function datasetCollection(collection: Collection, kind: WidgetKind) {
  const { publish, fields } = collection
  if (!publish) return { error: '该集合未公开，请更换标识或清除绑定' }
  const label = fields.find(field => field.key === publish.label)
  const value = fields.find(field => field.key === publish.value)
  if (!label || !value || label === value || label.kind === 'ref' || value.kind === 'ref')
    return { error: '公开列需要两个不同的非关联字段' }
  // 集合标识允许 40 位，但数据集读取器和项目校验的列名上限都是 32 位。
  if (label.key.length > 32 || value.key.length > 32)
    return { error: '公开列标识不能超过 32 位' }
  if (kind === 'chart' && value.kind !== 'number')
    return { error: '条形图的公开数值列须为数字类型' }
  return { columns: { label: label.key, value: value.key }, error: '' }
}

// 仅对新导入的数据按完整键对定位，不用相邻列猜测缺失的另一列。
export function alignImportedColumns(table: DraftTable, columns?: PublishedColumns): DraftTable {
  if (!columns) return table
  const label = table.keys.indexOf(columns.label)
  const value = table.keys.indexOf(columns.value)
  return label >= 0 && value >= 0 ? { ...table, label, value } : table
}

// 接口列名和本地草稿列名分开，切换集合、清除绑定不会改名、交换或丢失快照单元格。
export function projectCollectionDraft(table: DraftTable, kind: WidgetKind, columns?: PublishedColumns) {
  const snapshot = projectDraft(table, kind)
  return columns ? { items: snapshot.items, label: columns.label, value: columns.value } : snapshot
}
