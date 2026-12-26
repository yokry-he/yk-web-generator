import { inferLines, type LineBox, type ReferenceLine } from './referenceDesignType'

export type Vertical = 'start' | 'center' | 'end'
// after 是前置非空文字行数；只记录版位，不携带任何像素或素材地址。
export type ImageSlot = { after: number; height: number }
type Column = { width: number; background: string; lines?: ReferenceLine[]; justify?: Vertical; images?: ImageSlot[] }
export type ReferenceBand = {
  height: number
  background: string
  padding: number
  gap: number
  columns: Column[]
}
export type ReferenceLayout = { palette: string[]; bands: ReferenceBand[] }

// 上下留白相近时居中，容忍缩采样、行框和基线带来的少量偏移。
export function verticalAlign(above: number, below: number, height: number): Vertical {
  if (Math.abs(above - below) <= height * 0.18) return 'center'
  return above < below ? 'start' : 'end'
}

const hex = (color: number) => '#' + color.toString(16).padStart(6, '0')
const distance = (a: number, b: number) => Math.max(
  Math.abs((a >> 16) - (b >> 16)),
  Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)),
  Math.abs((a & 255) - (b & 255)),
)

function colors(pixels: number[], limit = 1) {
  // 合并抗锯齿和压缩引入的近似色；保留真实采样值而非量化后的色阶。
  const groups = new Map<number, { color: number; count: number }>()
  for (const color of pixels) {
    const key = color & 0xf0f0f0
    const group = groups.get(key)
    if (group) group.count++
    else groups.set(key, { color, count: 1 })
  }
  const result: number[] = []
  for (const { color } of [...groups.values()].sort((a, b) => b.count - a.count)) {
    if (result.every((other) => distance(color, other) > 24)) result.push(color)
    if (result.length === limit) break
  }
  return result
}

// OCR 使用已缩采样的画布取色，不再分配原图大小的像素缓存。
export function lineColor(sample: ImageData, background: string, left: number, top: number, right: number, bottom: number) {
  const fill = parseInt(background.slice(1), 16)
  const pixels: number[] = []
  const { data, width, height } = sample
  for (let y = Math.max(0, Math.floor(top * height)); y < Math.min(height, bottom * height); y++) {
    for (let x = Math.max(0, Math.floor(left * width)); x < Math.min(width, right * width); x++) {
      const i = 4 * (y * width + x)
      const color = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
      if (distance(color, fill) >= 48) pixels.push(color)
    }
  }
  if (pixels.length) return hex(colors(pixels)[0])
}

function runs(values: boolean[]) {
  const spans: { start: number; end: number }[] = []
  for (let i = 0; i < values.length; i++) {
    if (!values[i]) continue
    const start = i
    while (values[i + 1]) i++
    spans.push({ start, end: i + 1 })
  }
  return spans
}

// 两排拼色可能共用左右底色，仅中间一段改变。要求横向色块足够宽，
// 且分界上下各有持续的平色，避免把文字笔画或照片纹理当成新分区。
function shiftedBoundary(rows: number[][], y: number, depth: number) {
  if (y < depth || rows.length - y < depth) return false
  const before = rows[y - 1], after = rows[y]
  const span = Math.max(4, Math.ceil(before.length * 0.12))
  let count = 0
  for (let x = 0; x < before.length; x++) {
    if (distance(before[x], after[x]) < 24 ||
      distance(before[x], rows[y - depth][x]) > 12 || distance(after[x], rows[y + depth - 1][x]) > 12) {
      count = 0
      continue
    }
    if (count && (distance(before[x], before[x - 1]) > 12 || distance(after[x], after[x - 1]) > 12)) count = 0
    if (++count >= span) return true
  }
  return false
}

function boundaries(rows: number[][], edges: number[][]) {
  const width = rows[0].length
  const height = rows.length
  const minGap = Math.max(3, Math.round(Math.min(width * 0.04, height * 0.07)))
  const candidates: { row: number; score: number }[] = []
  // 留白中的单个噪点不应产生新区块，尤其是截图顶端和抗锯齿边缘。
  const flat = rows.map((row) => row.filter((color) => distance(color, row[0]) >= 14).length <= width * 0.01)
  for (let y = 1; y < height; y++) {
    // 横贯左右边缘的底色跳变优先于普通内容间距，避免把卡片边缘当成整屏分界。
    const delta = edges[y].map((color, x) => distance(color, edges[y - 1][x]))
    const score = delta.reduce((a, b) => a + b, 0) / delta.length
    if (score > 20 && (flat[y] || flat[y - 1] || delta.every((d) => d > 18)))
      candidates.push({ row: y, score: 100 + score })
    // 两侧留白且仍在同一张卡片内部的变色，通常是图片与文字的分界。
    else if (!flat[y] && !flat[y - 1] && distance(rows[y][0], rows[y][width - 1]) >= 14 &&
      shiftedBoundary(rows, y, Math.max(minGap, Math.ceil(width * 0.08))))
      candidates.push({ row: y, score: 100 })
  }
  for (const { start, end } of runs(flat)) {
    if (!start || end === height) continue
    if (end - start < minGap) {
      // 窄行距仅在上下都有大面积卡片时成立，不把字行空隙切开。
      const dense = (row: number[]) => row.filter((pixel) => distance(pixel, rows[start][0]) > 14).length > width * 0.55
      if (end - start < 2 || !dense(rows[start - 1]) || !dense(rows[end])) continue
    }
    if (distance(rows[start][0], rows[end - 1][0]) > 14) continue
    if (candidates.some(({ row }) => row >= start && row <= end)) continue
    // 只统计窄笔画；连续两排三张以上的卡片也有多个断点，但色块明显宽于字形。
    const strokes = (row: number[]) => runs(row.map(color => distance(color, row[0]) >= 24))
      .filter(span => span.end - span.start < width * 0.075).length
    if (end - start <= width * 0.085 && strokes(rows[start - 1]) >= 3 && strokes(rows[end]) >= 3) continue
    candidates.push({ row: Math.floor((start + end) / 2), score: Math.min(99, end - start) })
  }
  const cuts = [0, height]
  for (const { row } of candidates.sort((a, b) => b.score - a.score)) {
    if (cuts.every((cut) => Math.abs(row - cut) >= minGap)) cuts.push(row)
    if (cuts.length === 9) break // 与单页提案的 8 个区块上限一致
  }
  return cuts.sort((a, b) => a - b)
}

// 通栏拼色没有留白。只采纳在绝大多数行位置一致、两侧有稳定底色的竖边，
// 避免把照片纹理、文字和上下留白中的卡片误当作通栏分割。
function flushColumns(rows: number[][]) {
  const width = rows[0].length
  const min = Math.max(3, Math.ceil(width * 0.1))
  if (rows.length < 4 || width < min * 2) return
  const cuts = [0]
  for (let x = min; x <= width - min; x++) {
    let strong = 0
    for (const row of rows) {
      if (distance(row[x - 1], row[x]) >= 20) strong++
    }
    if (strong < rows.length * 0.75 || x - cuts.at(-1)! < min) continue
    if (cuts.length === 6) return
    cuts.push(x)
  }
  if (cuts.length === 1) return
  // 两侧同色时，排除有左右留白的普通内容区。
  if (distance(colors(rows.map((row) => row[0]))[0], colors(rows.map((row) => row[width - 1]))[0]) < 24 &&
    (cuts.length < 3 || cuts[1] < width * 0.18 || width - cuts.at(-1)! < width * 0.18)) return
  cuts.push(width)
  const spans = []
  for (let i = 1; i < cuts.length; i++) {
    const start = cuts[i - 1], end = cuts[i]
    const pixels = rows.flatMap((row) => row.slice(start, end))
    const fill = colors(pixels)[0]
    if (pixels.filter((pixel) => distance(fill, pixel) < 16).length < pixels.length * 0.55) return
    spans.push({ start, end })
  }
  return spans
}

// 用累计边界取整，保证小分区至少占 1%，末尾既不溢出也不留空。
export function normalizeHeights<T extends { height: number }>(bands: T[]): T[] {
  const total = bands.reduce((sum, band) => sum + band.height, 0)
  let offset = 0, previous = 0
  return bands.map((band, i) => {
    offset += band.height
    const end = Math.min(101 - bands.length + i, Math.max(previous + 1, Math.round(offset * 100 / total)))
    const height = end - previous
    previous = end
    return { ...band, height }
  })
}

// 没有 TextDetector 时也能为手动转录提供行样式。只取具有笔画间隙的短色带，
// 不把整块图片或实心装饰条解释为文字，也不生成猜测的文案。
function sampleLines(rows: number[][], start: number, end: number, fill: number) {
  const width = rows[0].length
  const mask = rows.map((row) => row.slice(start, end).map((pixel) => distance(pixel, fill) >= 40))
  const spans = runs(mask.map((row) => row.filter(Boolean).length >= 2))
  const boxes: LineBox[] = []
  const images: ImageSlot[] = []
  let top = rows.length, bottom = 0
  for (const span of spans) {
    const height = span.end - span.start
    if (height < 2) continue
    const pixels: number[] = []
    let left = end - start, right = end - start
    for (let y = span.start; y < span.end; y++) {
      mask[y].forEach((on, x) => {
        if (!on) return
        left = Math.min(left, x)
        right = Math.min(right, end - start - x - 1)
        pixels.push(rows[y][start + x])
      })
    }
    const length = end - start - left - right
    const density = pixels.length / (length * height)
    // 只提议连续的大块密集前景；不推断其中的物体、文字或链接。
    if (height >= Math.max(8, width * 0.065) && height < rows.length && length >= (end - start) * 0.55 &&
      density >= 0.76 && height >= length * 0.18 && images.length < 2) {
      images.push({ after: boxes.length, height: Math.min(800, Math.round(height * 1100 / width)) })
      top = Math.min(top, span.start)
      bottom = span.end
      continue
    }
    if (height > width * 0.12) continue
    if (length < height || density < 0.1 || density > 0.85) continue
    top = Math.min(top, span.start)
    bottom = span.end
    boxes.push({ left, right, height, color: hex(colors(pixels)[0]) })
  }
  if ((!boxes.length && !images.length) || boxes.length > 16) return
  return {
    ...(boxes.length && { lines: inferLines(boxes, width, end - start) }),
    ...(images.length && { images }),
    justify: verticalAlign(top, rows.length - bottom, rows.length),
  }
}

function measureCard(rows: number[][], start: number, end: number, background: number, single: boolean) {
  // 卡片上下的页面留白不参与底色、图片或字行采样。两侧边沿比中心更少被配图遮挡。
  const occupied = rows.map(row => row.slice(start, end).filter(pixel => distance(pixel, background) > 12).length)
  const dense = occupied.map(count => count >= (end - start) * 0.85)
  const first = dense.indexOf(true)
  const last = dense.lastIndexOf(true)
  const edges = rows.slice(first, last + 1).flatMap(row => [row[start], row[end - 1]])
  const edge = colors(edges)[0]
  const inset = start > 0 || end < rows[0].length
  const card = inset && last - first >= 4 && distance(edge, background) > 12 &&
    edges.filter(pixel => distance(pixel, edge) < 16).length > edges.length * 0.65
  const body = card ? rows.slice(first, last + 1) : rows
  const fill = card ? edge : colors(body.flatMap(row => row.slice(start, end)))[0]
  const full = single && !card
  return { background: hex(fill), ...sampleLines(body, full ? 0 : start, full ? rows[0].length : end, fill) }
}

function measureBand(rows: number[][], background: number): ReferenceBand {
  const width = rows[0].length
  const percent = (n: number) => Math.round(100 * n / width)
  // 沿纵向投影，只有贯穿内容区的留白才分列，合并文字内部的小间隙。
  const active = rows[0].map((_, x) =>
    rows.filter((row) => distance(row[x], background) > 12).length >= rows.length * 0.06,
  )
  const columns: ReturnType<typeof runs> = []
  for (const span of runs(active)) {
    const last = columns.at(-1)
    const gutter = last && span.start - last.end >= 2 &&
      rows.filter(row => distance(row[last.end - 1], background) > 12 &&
        distance(row[span.start], background) > 12).length >= rows.length * 0.35
    if (last && !gutter && span.start - last.end < width * 0.018) last.end = span.end
    else columns.push(span)
  }
  const visible = columns.filter(({ start, end }) => end - start >= width * 0.075)
  const insetCards = visible.length > 1 && visible[0].start > 0 && visible.at(-1)!.end < width
  const spans = insetCards ? visible : flushColumns(rows) ?? visible
  if (!spans.length || spans.length > 6) spans.splice(0, spans.length, { start: 0, end: width })
  const occupied = spans.reduce((sum, { start, end }) => sum + end - start, 0)
  const outer = spans[0].start + width - spans[spans.length - 1].end
  return {
    height: rows.length,
    background: hex(background),
    padding: percent(outer / 2),
    gap: spans.length > 1 ? percent((width - occupied - outer) / (spans.length - 1)) : 0,
    columns: spans.map(({ start, end }) => ({
      width: percent(end - start), ...measureCard(rows, start, end, background, spans.length === 1),
    })),
  }
}

export function analyzeReference({ data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>): ReferenceLayout {
  const rows = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
    const index = 4 * (y * width + x)
    return (data[index] << 16) | (data[index + 1] << 8) | data[index + 2]
  }))
  const margin = Math.ceil(width * 0.03)
  const edges = rows.map((row) => [...row.slice(0, margin), ...row.slice(-margin)])
  const cuts = boundaries(rows, edges)
  return {
    palette: colors(rows.flat(), 6).map(hex),
    bands: normalizeHeights(cuts.slice(1).map((end, i) => {
      const start = cuts[i]
      const background = colors(edges.slice(start, end).flat())[0]
      return measureBand(rows.slice(start, end), background)
    })),
  }
}
