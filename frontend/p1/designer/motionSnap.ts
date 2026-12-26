import { motionTime, type MotionClip } from './motion'

export type FrameHandle = 'delay' | 'duration' | 'peak'

// 时间网格按整条序列的绝对时刻对齐。起点需扣除前段，峰值移动量需折算成两倍时长。
export function snapFrame(
  track: { clip: MotionClip; start: number },
  field: FrameHandle,
  raw: number,
  grid: number,
  head?: number,
  tolerance = 0,
) {
  const key = field === 'peak' ? 'duration' : field
  const base = field === 'delay' ? track.start - track.clip.delay : track.start
  const ratio = field === 'peak' ? 2 : 1
  if (head !== undefined && Math.abs(raw - head) <= tolerance)
    return { value: head, snapped: '播放头' }
  if (grid > 0) {
    const tick = Math.round((base + raw / ratio) / grid) * grid
    const value = (tick - base) * ratio
    if (motionTime(key, value) === value) return { value, snapped: '网格' }
  }
  return { value: motionTime(key, raw), snapped: '' }
}
