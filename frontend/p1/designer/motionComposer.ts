import { clipLimit, copyMotion, motionTime, sameMotion, timeline, type MotionClip, type NodeMotion } from './motion'

export const easings: Record<MotionClip['easing'], string> = {
  'ease-out': '减速', 'ease-in-out': '先加速后减速', 'ease-in': '加速', linear: '匀速',
}

function clip(effect: MotionClip['effect'], duration: number, delay = 0, easing: MotionClip['easing'] = 'ease-out'): MotionClip {
  return { effect, duration, delay, easing }
}

function preset(name: string, ...clips: MotionClip[]) {
  return { name, clips, ...timeline(clips) }
}

// 预设只是一组普通片段，名称、缩略图和试播状态都不写入文档。
export const motionPresets = [
  preset('轻盈上浮', clip('rise', 420), clip('float', 680, 100, 'ease-in-out')),
  preset('聚焦回弹', clip('zoom', 280), clip('pulse', 320, 0, 'ease-in-out')),
  preset('横移点亮', clip('slide', 360), clip('pulse', 300, 60), clip('float', 440, 40, 'ease-in-out')),
  preset('双拍呼吸', clip('fade', 340), clip('pulse', 420, 80, 'ease-in-out'), clip('pulse', 540, 120, 'ease-in-out')),
]

export function composeMotion(motion: NodeMotion, preset: typeof motionPresets[number], append: boolean) {
  const clips = append ? [...motion.clips, ...preset.clips] : preset.clips
  if (clips.length > clipLimit) return
  return copyMotion({ ...motion, clips })
}

export type TimingAction = 'shorten' | 'lengthen' | 'closeGaps'

// 整组伸缩同时调整留白。任一片段越界就拒绝整次操作，避免局部截断改变节奏。
export function adjustTiming(motion: NodeMotion, action: TimingAction) {
  const factor = action === 'shorten' ? 0.8 : 1.25
  const next = copyMotion(motion)
  for (const item of next.clips) {
    if (action === 'closeGaps') {
      item.delay = 0
      continue
    }
    for (const field of ['duration', 'delay'] as const) {
      const value = Math.round(item[field] * factor)
      if (value !== motionTime(field, value)) return
      item[field] = value
    }
  }
  if (!sameMotion(next, motion)) return next
}
