import type { DesignNode, NodeStyle } from './model'
import { applyType, captureType, type Typeface, type TypeSample } from './typeShelf'

export const typeLabels = {
  fontFamily: '字体', weight: '字重', fontSize: '字号', lineHeight: '行高', letterSpacing: '字距',
  wordSpacing: '词距', fontStyle: '字形', textDecoration: '装饰', textTransform: '大小写',
} satisfies Record<keyof Typeface, string>
export type TypeField = keyof Typeface
export const typeFields = Object.keys(typeLabels) as TypeField[]

function mergeFields(base: Typeface, fields: TypeField[], draft: Typeface) {
  const next = { ...base }
  for (const field of fields) Object.assign(next, { [field]: draft[field] })
  return next
}

// 按展示值比较，避免把未调整的默认值固化为本端覆盖。恢复时只删键，不覆盖其他样式。
export function changeType(current: NodeStyle, local: NodeStyle | undefined, refs: DesignNode['tokenRefs'],
  fields: TypeField[], draft: Typeface | null) {
  if (draft) {
    const visible = captureType(current)
    return applyType(visible, local, mergeFields(visible, fields, draft), refs)
  }
  const next = { ...local }
  let changed = false
  for (const field of fields) {
    if (next[field] === undefined || refs?.some(ref => ref.field === field)) continue
    delete next[field]
    changed = true
  }
  return changed ? next : undefined
}

export function updateSamples(samples: TypeSample[], names: string[], fields: TypeField[], draft: Typeface) {
  return samples.map(sample => {
    if (!names.includes(sample.name)) return sample
    return { name: sample.name, style: mergeFields(sample.style, fields, draft) }
  })
}
