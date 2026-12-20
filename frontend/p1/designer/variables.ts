import type { Variable } from './model'
import { validateVariables } from './engine'
import { binding } from './bindings'
export { bindingCounts } from './bindings'

// 只替换一层纯文本；保留未知字段，便于后续补齐数据。
export function resolveText(text: string, variables?: Variable[]): string {
  if (!variables?.length || !text.includes('{{')) return text
  const values = new Map(variables.map(({ key, value }) => [key, value]))
  return text.replace(binding, (token, key: string) => values.get(key) ?? token)
}

export function variableError(rows: Variable[]) {
  try {
    validateVariables(rows)
    return ''
  } catch (e) {
    if (rows.some((row) => !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(row.key)))
      return '字段名以英文字母开头，可用字母、数字和下划线，最多 32 位。'
    return e instanceof Error ? e.message : '请检查字段格式'
  }
}
