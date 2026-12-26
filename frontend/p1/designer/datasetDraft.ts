import type { WidgetConfig } from './model'
import { projectRows, type readData } from './dataset'

export type DraftTable = ReturnType<typeof readData> & { label: number; value: number }

// 用列下标跟踪映射，改名期间即使暂时重名也不交换数据。
export function draftTable(config: WidgetConfig, data?: ReturnType<typeof readData>): DraftTable {
  const chart = config.kind === 'chart'
  const left = config.dataset?.label ?? (chart ? '类别' : '项目')
  const right = config.dataset?.value ?? (chart ? '数值' : '内容')
  const table = data ?? {
    keys: [left, right],
    rows: config.items.map(({ label, value }) => [label, value]),
  }
  const label = table.keys.indexOf(left)
  const value = table.keys.indexOf(right)
  return {
    ...table,
    label: label >= 0 ? label : value === 0 ? 1 : 0,
    value: value >= 0 ? value : label === 1 ? 0 : 1,
  }
}

export function removeColumn(table: DraftTable, index: number) {
  if (table.keys.length <= 2 || index < 0 || index >= table.keys.length) return
  table.keys.splice(index, 1)
  table.rows.forEach((row) => row.splice(index, 1))
  function remap(column: number, other: number) {
    if (column !== index) return column > index ? column - 1 : column
    return (other > index ? other - 1 : other) === 0 ? 1 : 0
  }
  const { label, value } = table
  table.label = remap(label, value)
  table.value = remap(value, label)
}

export function projectDraft(table: DraftTable, kind: WidgetConfig['kind']) {
  const keys = table.keys.map((key) => key.trim())
  if (keys.length < 2 || keys.length > 64 || new Set(keys).size !== keys.length ||
      keys.some((key) => !key || [...key].length > 32 || /\p{Cc}/u.test(key)))
    throw Error('需要 2 至 64 个不同的列名，每个列名 1 至 32 个字符')
  if (!table.rows.length || table.rows.length > 100) throw Error('数据应为 1 至 100 行')
  const label = keys[table.label]
  const value = keys[table.value]
  const items = projectRows({ keys, rows: table.rows }, label, value, kind)
  return { label, value, items }
}
