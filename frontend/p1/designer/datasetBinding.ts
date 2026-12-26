import { dataLimit, projectRows, readData } from './dataset'
import type { WidgetConfig } from './model'

export function datasetPath(feed: string) {
  return '/api/public/datasets/' + feed
}

// 样例只验证响应体；不接受快照导入支持的 TSV，也不把空数组误判为读取失败。
export function checkDatasetSample(
  text: string,
  fields: Pick<NonNullable<WidgetConfig['dataset']>, 'label' | 'value'>,
  kind: WidgetConfig['kind'],
) {
  if (!text.trim()) return undefined
  if (text.length > dataLimit || new TextEncoder().encode(text).length > dataLimit)
    throw Error('样例超过 256 KB')
  if (!text.trimStart().startsWith('[')) throw Error('接口样例需要 JSON 对象数组')
  if (/^\s*\[\s*\]\s*$/.test(text)) return []
  const data = readData(text)
  const missing = [fields.label, fields.value].filter(key => !data.keys.includes(key))
  if (missing.length) throw Error('样例首行缺少映射字段：' + missing.join('、'))
  return projectRows(data, fields.label, fields.value, kind)
}
