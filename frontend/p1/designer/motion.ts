// 文档只保存枚举与毫秒数，不能传入 CSS、关键帧或可执行回调。
export const motionTriggers = ['enter', 'scroll', 'reenter', 'hover', 'click'] as const
export const motionEffects = ['fade', 'rise', 'slide', 'zoom', 'pulse', 'float'] as const
export const motionEasings = ['ease-out', 'ease-in-out', 'ease-in', 'linear'] as const
export const stateEffects = ['inherit', 'lift', 'grow', 'dim'] as const
export const clipLimit = 8
export const motionRanges = {
  duration: { min: 80, max: 3000 },
  delay: { min: 0, max: 2000 },
  transition: { min: 80, max: 1000 },
}

// 仅用于编辑输入；存档仍由引擎严格校验，不修正非法文档。
export function motionTime(field: keyof typeof motionRanges, value: number) {
  const { min, max } = motionRanges[field]
  return Math.min(max, Math.max(min, Math.round(value)))
}

export interface MotionClip {
  effect: (typeof motionEffects)[number]
  duration: number
  delay: number
  easing: (typeof motionEasings)[number]
}
export interface MotionTransition {
  effect: (typeof stateEffects)[number]
  duration: number
  easing: MotionClip['easing']
}
export interface NodeMotion {
  trigger: (typeof motionTriggers)[number]
  clips: MotionClip[]
  transition?: MotionTransition
}

export function timeline(clips: MotionClip[]) {
  let total = 0
  const tracks = clips.map((clip) => {
    const start = total + clip.delay
    total = start + clip.duration
    return { clip, start, end: total }
  })
  return { tracks, total }
}

export function copyMotion(motion: NodeMotion): NodeMotion {
  const copy = { ...motion, clips: motion.clips.map((clip) => ({ ...clip })) }
  if (motion.transition) copy.transition = { ...motion.transition }
  return copy
}

function sameTiming(a?: MotionClip | MotionTransition, b?: MotionClip | MotionTransition) {
  return a?.effect === b?.effect && a?.duration === b?.duration && a?.easing === b?.easing
}

export function sameMotion(a?: NodeMotion, b?: NodeMotion) {
  return a === b || (!!a && !!b && a.trigger === b.trigger &&
    sameTiming(a.transition, b.transition) && a.clips.length === b.clips.length &&
    a.clips.every((clip, i) => sameTiming(clip, b.clips[i]) && clip.delay === b.clips[i].delay))
}
