import type { TextRun } from './model'
import { orderedTextBoundary, sameRunStyle, type TextRange } from './richText'

// 重复字符无法仅靠前后缀区分。优先使用输入前的选区，退格等操作再按新光标限定前缀。
function editedRange(before: string, after: string, selection?: TextRange, caret?: number) {
  const delta = after.length - before.length
  if (selection && selection.end + delta >= selection.start &&
      before.slice(0, selection.start) === after.slice(0, selection.start) &&
      before.slice(selection.end) === after.slice(selection.end + delta)) return selection
  let start = 0
  const limit = Math.min(before.length, after.length, caret ?? after.length)
  while (start < limit && before[start] === after[start]) start++
  let end = before.length
  while (end > start && end + delta > start && before[end - 1] === after[end + delta - 1]) end--
  return { start, end }
}

export function editTextRuns(before: string, after: string, runs: TextRun[], selection?: TextRange, caret?: number) {
  const { start, end } = editedRange(before, after, selection, caret)
  const delta = after.length - before.length
  const boundary = orderedTextBoundary(after)
  const result: TextRun[] = []
  for (const run of runs) {
    // 段内替换沿用原格式，跨段替换只保留未被替换的部分。边缘插入不扩张片段。
    let { start: left, end: right } = run
    if (left >= end) {
      left += delta
      right += delta
    } else if (right > start) {
      if (left <= start && right >= end) right += delta
      else if (left < start) right = start
      else {
        left = end + delta
        right += delta
      }
    }
    if (right <= left) continue
    // 新拼出的变量或代理对使用首字符的格式，不能在其内部留下边界。
    const a = boundary(left, 'end')
    const b = boundary(right, 'end')
    if (a >= b) continue
    const previous = result.at(-1)
    if (previous?.end === a && sameRunStyle(previous.style, run.style)) previous.end = b
    else result.push({ start: a, end: b, style: { ...run.style } })
  }
  return result.length ? result : undefined
}
