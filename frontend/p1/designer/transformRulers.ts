export type Axis = 'x' | 'y'
export interface Guide {
  id: number
  axis: Axis
  at: number
}

export const guideLimit = 64

export interface RulerRange {
  origin: number
  length: number
  scale: number
  view: number
}

export function rulerTicks({ origin, scale, view }: RulerRange) {
  const marks: { value: number; offset: number; major: boolean }[] = []
  if (!(scale > 0 && view > 0) || ![origin, scale, view].every(Number.isFinite)) return marks
  // 1/2/5 系列，优先让相邻主刻度的数字在缩放后仍有足够间隔。
  const base = 10 ** Math.floor(Math.log10(56 / scale))
  const major = [base, 2 * base, 5 * base, 10 * base].find((n) => n * scale >= 56)!
  const step = major / 5
  const first = Math.ceil(-origin / (step * scale))
  const last = Math.floor((view - origin) / (step * scale))
  for (let index = first; index <= last; index++) {
    const value = index * step
    marks.push({ value, offset: origin + value * scale, major: index % 5 === 0 })
  }
  return marks
}

export function guideValue(range: RulerRange, pixel: number) {
  return Math.min(range.length, Math.max(0, Math.round((pixel - range.origin) / range.scale)))
}

// 输入使用设计坐标，不经过屏幕像素取整；避免两条线重叠后被拖动逻辑合并。
export function guideInput(text: string, guide: Guide, guides: Guide[], length: number) {
  const at = Number(text)
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text.trim()) || !Number.isFinite(at) || at > length) {
    return { error: `请输入 0 至 ${length}，最多两位小数` }
  }
  if (guides.some((item) => item.id !== guide.id && item.axis === guide.axis && item.at === at)) {
    return { error: '此位置已有参考线' }
  }
  return { value: { ...guide, at } }
}

export interface PaperPoint {
  x: number
  y: number
}

export function distance(start: PaperPoint, end: PaperPoint) {
  const dx = Math.round(Math.abs(end.x - start.x) * 10) / 10
  const dy = Math.round(Math.abs(end.y - start.y) * 10) / 10
  return { dx, dy, length: Math.round(Math.hypot(dx, dy) * 10) / 10 }
}

export function layerDistance(sheet: DOMRect, a: DOMRect, b: DOMRect, scale: number) {
  const contains = (r: DOMRect, s: DOMRect) =>
    r.left <= s.left && r.right >= s.right && r.top <= s.top && r.bottom >= s.bottom
  const nested = contains(a, b) || contains(b, a)
  // 包含时读最近的同侧边距；其余情况只量两个投影之间的空隙。
  function edges(start: number, end: number, from: number, to: number, origin: number) {
    const middle = (Math.max(start, from) + Math.min(end, to)) / 2
    let pair = [middle, middle]
    if (nested) pair = Math.abs(start - from) <= Math.abs(end - to) ? [start, from] : [end, to]
    else if (end <= from) pair = [end, from]
    else if (start >= to) pair = [start, to]
    return pair.map((value) => (value - origin) / scale)
  }
  const [x1, x2] = edges(a.left, a.right, b.left, b.right, sheet.left)
  const [y1, y2] = edges(a.top, a.bottom, b.top, b.bottom, sheet.top)
  return { start: { x: x1, y: y1 }, end: { x: x2, y: y2 } }
}

export type LayerDistance = ReturnType<typeof layerDistance>
