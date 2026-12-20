import type { CanvasProps } from './canvasStyle'
import type { DesignDoc, Device } from './model'
import { defaultBreakpoints, deviceForWidth, deviceWidth } from './responsive'

export type PreviewZoom = 'fit' | number
export interface PreviewInput extends Pick<CanvasProps, 'assets' | 'sources' | 'device'> {
  doc: DesignDoc
  pageId: string
}

export const devices: Device[] = ['mobile', 'tablet', 'desktop']
export function previewPresets(limits = defaultBreakpoints) {
  const { mobile, tablet } = limits
  const sizes = [...new Set([320, 375, 390, 430, 768, 834, 1280, 1440, 1920, mobile, mobile + 1, tablet, tablet + 1])]
    .sort((a, b) => a - b)
  function preset(device: Device, label: string, preferred: number) {
    return {
      label, width: deviceWidth(device, preferred, limits),
      sizes: sizes.filter((size) => deviceForWidth(size, limits) === device),
    }
  }
  return {
    mobile: preset('mobile', '手机', 390),
    tablet: preset('tablet', '平板', 768),
    desktop: preset('desktop', '桌面', 1440),
  }
}
export const breakpoints = previewPresets()

// 只改变视觉比例，不能用栏宽反推设备或缩窄画布。向下取整避免适宽时出现水平滚动条。
export function previewPercent(zoom: PreviewZoom, available: number, width: number) {
  if (zoom !== 'fit') return zoom
  return Math.max(1, Math.min(100, Math.floor((available * 100) / width)))
}

export function toggleDevice(selected: Device[], device: Device) {
  if (selected.includes(device)) return selected.length === 1 ? selected : selected.filter((item) => item !== device)
  return devices.filter((item) => selected.includes(item) || item === device)
}
