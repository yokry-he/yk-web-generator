import type { WidgetConfig } from './model'

interface Columns {
  keys: string[]
  rows: unknown[][]
}
export const dataLimit = 256 * 1024

export function readData(text: string): Columns {
  if (text.length > dataLimit || new TextEncoder().encode(text).length > dataLimit) throw Error('数据超过 256 KB')
  // 制表符代表列边界；不能用 trimStart 把空的第一列悄悄抹掉。
  const input = text.replace(/^\uFEFF/, '').replace(/[\r\n]+$/, '')
  let keys: string[]
  let rows: unknown[][]
  if (input.trimStart().startsWith('[')) {
    let data: unknown
    try {
      data = JSON.parse(input)
    } catch {
      throw Error('JSON 格式错误，请提供对象数组')
    }
    if (!Array.isArray(data) || !data.length || data.length > 100) throw Error('数据应为 1 至 100 行')
    if (data.some((row) => !row || typeof row !== 'object' || Array.isArray(row)))
      throw Error('每一行都需要是一个对象')
    keys = Object.keys(data[0])
    if (keys.length > 64) throw Error('最多支持 64 列')
    rows = data.map((row) => keys.map((key) => (Object.hasOwn(row, key) ? row[key] : undefined)))
  } else {
    const [first, ...rest] = input.split(/\r\n?|\n/)
    keys = first.split('\t')
    if (!rest.length || rest.length > 100) throw Error('请粘贴带列名的表格或 JSON 数组，数据应为 1 至 100 行')
    rows = rest.map((line, i) => {
      const cells = line.split('\t')
      if (cells.length !== keys.length) throw Error('第 ' + (i + 1) + ' 行的列数与表头不符')
      return cells
    })
  }
  keys = keys.map((name) => name.trim())
  if (
    keys.length < 2 ||
    keys.length > 64 ||
    new Set(keys).size !== keys.length ||
    keys.some((key) => !key || [...key].length > 32 || /\p{Cc}/u.test(key))
  )
    throw Error('需要 2 至 64 个不同的列名，每个列名 1 至 32 个字符')
  return { keys, rows }
}

export function projectRows(
  data: Columns,
  label: string,
  value: string,
  kind: WidgetConfig['kind'],
): WidgetConfig['items'] {
  const a = data.keys.indexOf(label),
    b = data.keys.indexOf(value)
  if (a === b || a < 0 || b < 0) throw Error('请选择两个不同的字段')
  function cell(input: unknown, i: number, key: string) {
    if (
      typeof input === 'string' ||
      typeof input === 'boolean' ||
      (typeof input === 'number' && Number.isFinite(input))
    )
      return String(input)
    throw Error('第 ' + (i + 1) + ' 行的「' + key + '」为空或不是文本、数字或布尔值')
  }
  return data.rows.map((row, i) => {
    const left = cell(row[a], i, label)
    const right = cell(row[b], i, value)
    if (!left.trim() || [...left].length > 60) throw Error('第 ' + (i + 1) + ' 行名称需要 1 至 60 个字符')
    if ([...right].length > 500) throw Error('第 ' + (i + 1) + ' 行数值超过 500 个字符')
    if (kind === 'chart' && !/^[0-9]{1,7}$/.test(right)) throw Error('第 ' + (i + 1) + ' 行数值需要 1 至 7 位数字')
    return { label: left, value: right }
  })
}
