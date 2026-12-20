export interface LayerBox {
  left: number
  top: number
  width: number
  height: number
  absolute: boolean
}

// 交集须覆盖双方各过半，排除擦边、小角标和大图上的短文案。
function substantial(a: LayerBox, b: LayerBox) {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  return w > 2 && h > 2 && 2 * w * h > Math.max(a.width * a.height, b.width * b.height)
}

function cells(start: number, length: number, search: boolean) {
  const size = 2 ** Math.ceil(Math.log2(length))
  const center = start + length / 2
  if (!search) return [size + ':' + Math.floor(center / size)]
  // 过半相交时，每个轴的长度相差不到两倍，且两者中心的距离小于较短边。
  const keys: string[] = []
  for (const step of [size / 2, size, size * 2]) {
    const n = Math.floor(center / step)
    for (let i = n - 1; i <= n + 1; i++) keys.push(step + ':' + i)
  }
  return keys
}

// 每组仅处理直接同级。先放普通流，再为每个绝对定位层找一处冲突。
// 极端密集时只保留每格最近的候选，宁可少报也不在主线程枚举所有重叠对。
export function overlaps<T extends LayerBox>(siblings: T[]) {
  const hits = new Map<T, T>()
  if (siblings.length < 2 || !siblings.some((box) => box.absolute)) return hits
  const grid = new Map<string, T[]>()
  function match(box: T) {
    const xs = cells(box.left, box.width, true)
    const ys = cells(box.top, box.height, true)
    for (const y of ys) {
      for (const x of xs) {
        const other = grid.get(x + '/' + y)?.find((item) => substantial(box, item))
        if (other) return other
      }
    }
  }
  function add(box: T) {
    const key = cells(box.left, box.width, false)[0] + '/' + cells(box.top, box.height, false)[0]
    const bucket = grid.get(key) ?? []
    if (bucket.length === 12) bucket.shift()
    bucket.push(box)
    grid.set(key, bucket)
  }
  for (const box of siblings) if (!box.absolute) add(box)
  for (const box of siblings) {
    if (!box.absolute) continue
    const other = match(box)
    if (other) hits.set(box, other)
    add(box)
  }
  return hits
}
