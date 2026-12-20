import type { Breakpoints, Device } from './model'

export const defaultBreakpoints: Readonly<Breakpoints> = { mobile: 700, tablet: 1024 }

// 画布范围 320–2560，每个设备至少保留一个可检查的整数宽度。
export function breakpointError({ mobile, tablet, stackAt }: Partial<Breakpoints>) {
  if (typeof mobile !== 'number' || !Number.isInteger(mobile) || mobile < 320 || mobile > 2558)
    return '移动端上限须为 320 至 2558 的整数'
  if (typeof tablet !== 'number' || !Number.isInteger(tablet) || tablet <= mobile || tablet > 2559)
    return '平板端上限须为大于移动端上限且不超过 2559 的整数'
  if (stackAt !== undefined && (!Number.isInteger(stackAt) || stackAt < 120 || stackAt > 2560))
    return '容器单列阈值须为 120 至 2560 的整数'
  return ''
}

export function sameBreakpoints(a = defaultBreakpoints, b = defaultBreakpoints) {
  return a.mobile === b.mobile && a.tablet === b.tablet && a.stackAt === b.stackAt
}

export function deviceForWidth(width: number, limits = defaultBreakpoints): Device {
  return width <= limits.mobile ? 'mobile' : width <= limits.tablet ? 'tablet' : 'desktop'
}

export function deviceWidth(device: Device, preferred: number, limits = defaultBreakpoints) {
  if (device === 'mobile') return Math.min(preferred, limits.mobile)
  if (device === 'tablet') return Math.max(limits.mobile + 1, Math.min(preferred, limits.tablet))
  return Math.max(limits.tablet + 1, preferred)
}
