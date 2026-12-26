// 文档只保存枚举、毫秒和归一化控制点，不接收任意 CSS、关键帧或可执行回调。
export const motionTriggers = ['enter', 'scroll', 'reenter', 'scroll-pair', 'hover', 'click'] as const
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
  curve?: [number, number, number, number]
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

// 成对滚动使用两条门槛，避免在同一交界处反复换向。原有两种滚入仍按首次相交判断。
export const scrollEnter = 0.5
export const scrollExit = 0.25
export function scrollInside(inside: boolean, ratio: number) {
  return ratio >= (inside ? scrollExit : scrollEnter)
}

// 播放器和关键帧轨道必须按同一规则识别往返段，峰值时刻保留半毫秒精度。
export function isEntrance(trigger: NodeMotion['trigger'], index: number, effect: MotionClip['effect']) {
  return index === 0 && trigger !== 'hover' && trigger !== 'click' && effect !== 'pulse' && effect !== 'float'
}

export function peakTime(start: number, duration: number) {
  return start + duration / 2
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
  const copy = { ...motion, clips: motion.clips.map((clip): MotionClip =>
    clip.curve ? { ...clip, curve: [...clip.curve] } : { ...clip }) }
  if (motion.transition) copy.transition = { ...motion.transition }
  return copy
}

export function validCurve(value: unknown): value is NonNullable<MotionClip['curve']> {
  return Array.isArray(value) && value.length === 4 &&
    [0,1,2,3].every(i => Number.isFinite(value[i]) && value[i] >= 0 && value[i] <= 1)
}

export function easingValue(clip: MotionClip) {
  return validCurve(clip.curve) ? 'cubic-bezier(' + clip.curve.join(',') + ')' : clip.easing
}

function sameTiming(a?: MotionClip | MotionTransition, b?: MotionClip | MotionTransition) {
  return a?.effect === b?.effect && a?.duration === b?.duration && a?.easing === b?.easing
}

export function sameMotion(a?: NodeMotion, b?: NodeMotion) {
  return a === b || (!!a && !!b && a.trigger === b.trigger &&
    sameTiming(a.transition, b.transition) && a.clips.length === b.clips.length &&
    a.clips.every((clip, i) => sameTiming(clip, b.clips[i]) && clip.delay === b.clips[i].delay &&
      easingValue(clip) === easingValue(b.clips[i])))
}
