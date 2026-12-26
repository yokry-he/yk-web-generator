import type { CanvasProps } from './canvasStyle'
import type { DesignDoc, Device } from './model'
import { defaultBreakpoints, deviceForWidth, deviceWidth } from './responsive'

export type PreviewZoom = 'fit' | number
export interface PreviewInput extends Pick<CanvasProps, 'assets' | 'sources' | 'device'> {
  doc: DesignDoc
  pageId: string
}

export const devices: Device[] = ['mobile', 'tablet', 'desktop']
export type PreviewWidths = Record<Device, number>

export function previewPresets(limits = defaultBreakpoints) {
  const { mobile, tablet } = limits
  const sizes = [...new Set([320, 375, 390, 430, 768, 834, 1280, 1440, 1920, mobile, mobile + 1, tablet, tablet + 1])]
    .sort((a, b) => a - b)
  function preset(device: Device, label: string, preferred: number, min: number, max: number) {
    return {
      label, min, max, width: deviceWidth(device, preferred, limits),
      sizes: sizes.filter((size) => deviceForWidth(size, limits) === device),
    }
  }
  return {
    mobile: preset('mobile', '手机', 390, 320, mobile),
    tablet: preset('tablet', '平板', 768, mobile + 1, tablet),
    desktop: preset('desktop', '桌面', 1440, tablet + 1, 2560),
  }
}
export const breakpoints = previewPresets()

export function validWidth(width: unknown, range: { min: number; max: number }): width is number {
  return typeof width === 'number' && Number.isInteger(width) && width >= range.min && width <= range.max
}

// 只恢复设备与像素值。项目分界变化时逐栏回退，不跨档套用上一次的宽度。
export function previewPreferences(raw: string | null, limits = defaultBreakpoints) {
  const presets = previewPresets(limits)
  const widths: PreviewWidths = {
    mobile: presets.mobile.width, tablet: presets.tablet.width, desktop: presets.desktop.width,
  }
  const saved = raw ? JSON.parse(raw) : null
  for (const device of devices) {
    const width: unknown = saved?.widths?.[device]
    if (validWidth(width, presets[device])) widths[device] = width
  }
  const selected = devices.filter((device) => Array.isArray(saved?.selected) && saved.selected.includes(device))
  return { widths, selected: selected.length ? selected : [...devices] }
}

// 只改变视觉比例，不能用栏宽反推设备或缩窄画布。向下取整避免适宽时出现水平滚动条。
export function previewPercent(zoom: PreviewZoom, available: number, width: number) {
  if (zoom !== 'fit') return zoom
  return Math.max(1, Math.min(100, Math.floor((available * 100) / width)))
}

export function toggleDevice(selected: Device[], device: Device) {
  if (selected.includes(device)) return selected.length === 1 ? selected : selected.filter((item) => item !== device)
  return devices.filter((item) => selected.includes(item) || item === device)
}
