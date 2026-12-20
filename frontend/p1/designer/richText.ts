import type { CSSProperties, InjectionKey, Ref } from 'vue'
import { binding } from './bindings'
import { textRunFields, type NodeKind, type NodeStyle, type TextRun, type TextRunStyle } from './model'

export const maxTextRuns = 64
export const fonts: Record<NonNullable<NodeStyle['fontFamily']>, string> = {
  sans: 'Inter, system-ui, sans-serif',
  serif: 'Georgia, "Songti SC", serif',
  mono: 'ui-monospace, Consolas, monospace',
  kai: '"Kaiti SC", KaiTi, STKaiti, serif',
  fangsong: 'FangSong, STFangsong, "Songti SC", serif',
}
export const supportsRichText = (kind: NodeKind) =>
  kind === 'heading' || kind === 'text' || kind === 'button' || kind === 'form' || kind === 'widget'

export type TextRange = Pick<TextRun, 'start' | 'end'>
export interface TextSelection extends TextRange {
  id: string
  text: string
}
// 每个设计器独享选区，访客端不提供此上下文。
export const textSelectionKey: InjectionKey<Ref<TextSelection | undefined>> = Symbol('textSelection')

// 校验按升序读取原文边界，每个变量只扫描一次。代理对和变量都只能整体应用样式。
export function orderedTextBoundary(text: string) {
  const tokens = text.matchAll(binding)
  let token = tokens.next().value
  return (at: number, side: 'start' | 'end'): number => {
    if (at > 0 && (text.codePointAt(at - 1) ?? 0) > 0xffff) return at + (side === 'start' ? -1 : 1)
    while (token && token.index + token[0].length <= at) token = tokens.next().value
    if (!token || token.index >= at) return at
    return side === 'start' ? token.index : token.index + token[0].length
  }
}

export function wholeRange(text: string, start: number, end: number): TextRange {
  const boundary = orderedTextBoundary(text)
  return { start: boundary(start, 'start'), end: boundary(end, 'end') }
}

export function sameRunStyle(a: TextRunStyle, b: TextRunStyle) {
  return textRunFields.every((key) => a[key] === b[key])
}

export function sameRuns(a?: TextRun[], b?: TextRun[]) {
  return a === b || !!(a && b && a.length === b.length && a.every(({ start, end, style }, i) =>
    start === b[i].start && end === b[i].end && sameRunStyle(style, b[i].style)))
}

// 不向 DOM 透传外部样式对象，也不把富文本或变量当作 HTML 解释。
export function runStyle(style: TextRunStyle): CSSProperties {
  return {
    fontFamily: style.fontFamily && fonts[style.fontFamily],
    fontSize: style.fontSize && style.fontSize + 'px',
    fontWeight: style.weight,
    fontStyle: style.fontStyle,
    textDecoration: style.textDecoration,
    color: style.color,
    backgroundColor: style.background,
  }
}

export function textParts(text: string, runs: TextRun[]) {
  const parts: { start: number; text: string; style?: TextRunStyle }[] = []
  let cursor = 0
  for (const { start, end, style } of runs) {
    if (start > cursor) parts.push({ start: cursor, text: text.slice(cursor, start) })
    parts.push({ start, text: text.slice(start, end), style })
    cursor = end
  }
  if (cursor < text.length) parts.push({ start: cursor, text: text.slice(cursor) })
  return parts
}
