export type Point = { x: number; y: number }
export type Camera = Point & { scale: number }
export const boardSize = { width: 404, height: 336 }
export const minZoom = 0.06
export const maxZoom = 3
const limit = 1e6
const pitch = { x: boardSize.width + 40, y: boardSize.height + 44 }

// 画板坐标只属于编辑器，不能混入站点内容、页面排序或作品导出。
export function readPositions(raw: string | null, ids: string[]) {
  const result = new Map<string, Point>()
  if (!raw || raw.length > 16000) return result
  const pairs: unknown = JSON.parse(raw)
  if (!Array.isArray(pairs)) return result
  for (const pair of pairs) {
    if (!Array.isArray(pair) || !ids.includes(pair[0])) continue
    const p = pair[1]
    if (Number.isFinite(p?.x) && Number.isFinite(p?.y) && Math.abs(p.x) <= limit && Math.abs(p.y) <= limit)
      result.set(pair[0], { x: p.x, y: p.y })
  }
  return result
}

// 使用画布局部坐标，缩放后指针仍停在原来的设计位置。
export function zoomAt(camera: Camera, anchor: Point, factor: number): Camera {
  const scale = Math.min(maxZoom, Math.max(minZoom, camera.scale * factor))
  const ratio = scale / camera.scale
  return { x: anchor.x + (camera.x - anchor.x) * ratio, y: anchor.y + (camera.y - anchor.y) * ratio, scale }
}

export function arrange(count: number, width: number, height: number): Point[] {
  let cols = 1
  let best = 0
  for (let n = 1; n <= count; n++) {
    const rows = Math.ceil(count / n)
    const scale = Math.min((width - 40) / (n * (boardSize.width + 40) - 40),
      (height - 40) / (rows * (boardSize.height + 44) - 44))
    if (scale > best) {
      cols = n
      best = scale
    }
  }
  return Array.from({ length: count }, (_, i) => ({
    x: (i % cols) * pitch.x,
    y: Math.floor(i / cols) * pitch.y,
  }))
}

// 起止点均相对工作区，框选和画板在同一世界坐标系中计算，包含未挂载缩略图的页面。
export function boardRect(a: Point, b: Point, camera: Camera) {
  return {
    x: (Math.min(a.x, b.x) - camera.x) / camera.scale,
    y: (Math.min(a.y, b.y) - camera.y) / camera.scale,
    width: Math.abs(b.x - a.x) / camera.scale,
    height: Math.abs(b.y - a.y) / camera.scale,
  }
}

export function intersectsBoard(p: Point, box: ReturnType<typeof boardRect>) {
  return p.x < box.x + box.width && p.x + boardSize.width > box.x
    && p.y < box.y + box.height && p.y + boardSize.height > box.y
}

// 限制整组位移而非逐点裁切，抵达本机缓存的坐标边界时也保持相对距离。
export function moveBoards(points: Point[], delta: Point): Point[] {
  function offset(axis: keyof Point) {
    const values = points.map(p => p[axis])
    return Math.max(-limit - Math.min(...values), Math.min(limit - Math.max(...values), delta[axis]))
  }
  const dx = offset('x')
  const dy = offset('y')
  return points.map(p => ({ x: p.x + dx, y: p.y + dy }))
}

export const boardAlignments = [
  { key: 'left', label: '左对齐' }, { key: 'center', label: '水平居中' }, { key: 'right', label: '右对齐' },
  { key: 'top', label: '顶对齐' }, { key: 'middle', label: '垂直居中' }, { key: 'bottom', label: '底对齐' },
] as const

export function alignBoards(points: Point[], mode: typeof boardAlignments[number]['key']) {
  if (points.length < 2) return points
  const axis = mode === 'left' || mode === 'center' || mode === 'right' ? 'x' : 'y'
  const cross = axis === 'x' ? 'y' : 'x'
  const values = points.map(p => p[axis])
  const min = Math.min(...values)
  const max = Math.max(...values)
  const line = mode === 'left' || mode === 'top' ? min : mode === 'right' || mode === 'bottom' ? max : (min + max) / 2
  const aligned = points.map(p => ({ ...p }))
  // 同一行左对齐或同一列顶对齐时避免画板完全重叠；保留已有的较大间距。
  const sorted = aligned.slice().sort((a, b) => a[cross] - b[cross] || a[axis] - b[axis])
  let next = -limit
  sorted.forEach((p, i) => {
    p[axis] = line
    p[cross] = Math.min(limit - pitch[cross] * (sorted.length - i - 1), Math.max(next, p[cross]))
    next = p[cross] + pitch[cross]
  })
  return aligned
}

export function frame(points: Point[], width: number, height: number, max = 1): Camera {
  if (!points.length || width <= 0 || height <= 0) return { x: 0, y: 0, scale: 1 }
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const w = Math.max(...xs) + boardSize.width - left
  const h = Math.max(...ys) + boardSize.height - top
  const scale = Math.max(minZoom, Math.min(max, (width - 40) / w, (height - 40) / h))
  return { x: (width - w * scale) / 2 - left * scale, y: (height - h * scale) / 2 - top * scale, scale }
}

export function visibleBoards(points: Point[], camera: Camera, width: number, height: number, active: number) {
  const { scale, x, y } = camera
  const w = boardSize.width * scale
  const h = boardSize.height * scale
  const visible = points.map((p, i) => {
    const left = x + p.x * scale
    const top = y + p.y * scale
    const distance = Math.hypot(left + (w - width) / 2, top + (h - height) / 2)
    return { i, left, top, distance: i === active ? -1 : distance }
  }).filter(p => p.left < width && p.left > -w && p.top < height && p.top > -h)
  // 远景只显示页名和结构示意，避免在大项目中同时挂载几十套组件树。
  return new Set(visible.sort((a, b) => a.distance - b.distance).slice(0, 6).map(p => p.i))
}
