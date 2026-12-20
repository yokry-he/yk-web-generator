type Column = { width: number; background: string }
export type ReferenceBand = {
  height: number
  background: string
  padding: number
  gap: number
  columns: Column[]
}
export type ReferenceLayout = { palette: string[]; bands: ReferenceBand[] }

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
  }
  for (const { start, end } of runs(flat)) {
    if (!start || end === height || end - start < minGap) continue
    if (distance(rows[start][0], rows[end - 1][0]) > 14) continue
    if (candidates.some(({ row }) => row >= start && row <= end)) continue
    candidates.push({ row: Math.floor((start + end) / 2), score: Math.min(99, end - start) })
  }
  const cuts = [0, height]
  for (const { row } of candidates.sort((a, b) => b.score - a.score)) {
    if (cuts.every((cut) => Math.abs(row - cut) >= minGap)) cuts.push(row)
    if (cuts.length === 9) break // 与单页提案的 8 个区块上限一致
  }
  return cuts.sort((a, b) => a - b)
}

function measureBand(rows: number[][], background: number, total: number): ReferenceBand {
  const width = rows[0].length
  const percent = (n: number) => Math.round(100 * n / width)
  // 沿纵向投影，只有贯穿内容区的留白才分列，合并文字内部的小间隙。
  const active = rows[0].map((_, x) =>
    rows.filter((row) => distance(row[x], background) > 12).length >= rows.length * 0.06,
  )
  const columns: ReturnType<typeof runs> = []
  for (const span of runs(active)) {
    const last = columns.at(-1)
    if (last && span.start - last.end < width * 0.018) last.end = span.end
    else columns.push(span)
  }
  const spans = columns.filter(({ start, end }) => end - start >= width * 0.075)
  if (!spans.length || spans.length > 6) spans.splice(0, spans.length, { start: 0, end: width })
  const occupied = spans.reduce((sum, { start, end }) => sum + end - start, 0)
  const outer = spans[0].start + width - spans[spans.length - 1].end
  return {
    height: Math.max(1, Math.round(100 * rows.length / total)),
    background: hex(background),
    padding: percent(outer / 2),
    gap: spans.length > 1 ? percent((width - occupied - outer) / (spans.length - 1)) : 0,
    columns: spans.map(({ start, end }) => ({
      width: percent(end - start),
      background: hex(colors(rows.flatMap((row) => row.slice(start, end)))[0]),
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
    bands: cuts.slice(1).map((end, i) => {
      const start = cuts[i]
      const background = colors(edges.slice(start, end).flat())[0]
      return measureBand(rows.slice(start, end), background, height)
    }),
  }
}
