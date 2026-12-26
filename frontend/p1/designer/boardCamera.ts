export type Point = { x: number; y: number }
export type Camera = Point & { scale: number }
export const boardSize = { width: 404, height: 336 }
export const minZoom = 0.06
export const maxZoom = 3

// 画板坐标只属于编辑器，不能混入站点内容、页面排序或作品导出。
export function readPositions(raw: string | null, ids: string[]) {
  const result = new Map<string, Point>()
  if (!raw || raw.length > 16000) return result
  const pairs: unknown = JSON.parse(raw)
  if (!Array.isArray(pairs)) return result
  for (const pair of pairs) {
    if (!Array.isArray(pair) || !ids.includes(pair[0])) continue
    const p = pair[1]
    if (Number.isFinite(p?.x) && Number.isFinite(p?.y) && Math.abs(p.x) <= 1e6 && Math.abs(p.y) <= 1e6)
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
    x: (i % cols) * (boardSize.width + 40),
    y: Math.floor(i / cols) * (boardSize.height + 44),
  }))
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
