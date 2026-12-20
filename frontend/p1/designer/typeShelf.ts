import { appearanceNumbers, inRange, validChoice } from './appearance'
import { fonts } from './richText'
import type { DesignNode, NodeStyle } from './model'

export function captureType(style: NodeStyle) {
  return {
    fontFamily: style.fontFamily ?? 'sans',
    fontSize: style.fontSize ?? 16,
    weight: style.weight ?? 400,
    lineHeight: style.lineHeight ?? 1.5,
    letterSpacing: style.letterSpacing ?? 0,
    wordSpacing: style.wordSpacing ?? 0,
    fontStyle: style.fontStyle ?? 'normal',
    textDecoration: style.textDecoration ?? 'none',
    textTransform: style.textTransform ?? 'none',
  }
}
export type Typeface = ReturnType<typeof captureType>
export interface TypeSample { name: string; style: Typeface }

export function readShelf(raw: string): TypeSample[] {
  const list = JSON.parse(raw)
  if (!Array.isArray(list) || list.length > 24) throw Error('文字样式列表无效')
  return list.map((entry) => {
    const s = entry?.style
    if (!s || typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 32 ||
        typeof s.fontFamily !== 'string' || !Object.hasOwn(fonts, s.fontFamily) ||
        !inRange({ min: 10, max: 128 }, s.fontSize) || ![400,500,600,700].includes(s.weight) ||
        !inRange({ min: 1, max: 3 }, s.lineHeight) ||
        !inRange(appearanceNumbers.letterSpacing, s.letterSpacing) ||
        !inRange(appearanceNumbers.wordSpacing, s.wordSpacing) ||
        !validChoice('fontStyle', s.fontStyle) || !validChoice('textDecoration', s.textDecoration) ||
        !validChoice('textTransform', s.textTransform)) throw Error('文字样式格式无效')
    return { name: entry.name, style: captureType(s) }
  })
}

// 只写当前端，未变化的继承值不固化，绑定字段仍由令牌管理。
export function applyType(current: NodeStyle, local: NodeStyle | undefined, sample: Typeface, refs: DesignNode['tokenRefs']) {
  const next = { ...local }
  let changed = false
  for (const field of Object.keys(sample) as (keyof Typeface)[]) {
    if (current[field] === sample[field] || refs?.some((r) => r.field === field)) continue
    Object.assign(next, { [field]: sample[field] })
    changed = true
  }
  return changed ? next : undefined
}
