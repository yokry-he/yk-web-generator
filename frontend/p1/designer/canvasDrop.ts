import type { CSSProperties } from 'vue'
import type { Destination } from './model'

export const kindType = 'application/x-yk-node-kind'

export interface DropHint {
  to: Destination
  line: CSSProperties
  container: CSSProperties
}

export function closestLayer(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>('.yk-canvas-node') : null
}

function childrenOf(parent: HTMLElement) {
  return Array.from(parent.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains('yk-canvas-node'),
  )
}

const isRow = (parent: HTMLElement) => parent.dataset.flow === 'row' || Number(parent.dataset.columns) > 1

// 等分网格按文档顺序逐行填充。对齐方式和内容高度可不同，用整行的边界平分行间空隙。
function gridRow(children: HTMLElement[], columns: number, y: number) {
  function measure(row: number) {
    const start = row * columns
    const end = Math.min(children.length, start + columns)
    let top = Infinity
    let bottom = -Infinity
    for (let i = start; i < end; i++) {
      const rect = children[i].getBoundingClientRect()
      top = Math.min(top, rect.top)
      bottom = Math.max(bottom, rect.bottom)
    }
    return { start, end, low: top, high: bottom }
  }
  let low = 0
  let high = Math.ceil(children.length / columns) - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (y < (measure(mid).high + measure(mid + 1).low) / 2) high = mid
    else low = mid + 1
  }
  return measure(low)
}

// 跨行列时同一高度可能同时命中不同起始行。优先使用鼠标下的直接子层，
// 只有指针处于间隙或脱离文档流的图层时，才比较其余图层的矩形距离。
function gridCell(children: HTMLElement[], hit: HTMLElement | undefined, x: number, y: number) {
  const start = hit ? children.indexOf(hit) : -1
  let nearest = { start, end: start + 1, low: 0, high: 0 }
  let distance = Infinity
  function measure(i: number) {
    const rect = children[i].getBoundingClientRect()
    const dx = Math.max(rect.left - x, 0, x - rect.right)
    const dy = Math.max(rect.top - y, 0, y - rect.bottom)
    const squared = dx * dx + dy * dy
    if (squared < distance) {
      nearest = { start: i, end: i + 1, low: rect.top, high: rect.bottom }
      distance = squared
    }
  }
  if (start >= 0) measure(start)
  for (let i = 0; distance > 0 && i < children.length; i++) {
    if (i !== start) measure(i)
  }
  return nearest
}

// 弹性换行的每行数量不同。主轴坐标回退表示换行，按相邻行的真实边界划分间隙。
function flexBand(children: HTMLElement[], row: boolean, cross: number) {
  let edge = -Infinity
  let band = { start: 0, end: 0, low: Infinity, high: -Infinity }
  let previous: typeof band | undefined
  for (const [index, child] of children.entries()) {
    const rect = child.getBoundingClientRect()
    if ((row ? rect.left : rect.top) < edge - 0.5) {
      if (previous && cross < (previous.high + band.low) / 2) return previous
      previous = band
      band = { start: index, end: index, low: Infinity, high: -Infinity }
    }
    edge = row ? rect.right : rect.bottom
    band.low = Math.min(band.low, row ? rect.top : rect.left)
    band.high = Math.max(band.high, row ? rect.bottom : rect.right)
    band.end++
  }
  return previous && cross < (previous.high + band.low) / 2 ? previous : band
}

// 容器沿父级主轴的两端用于同级排序，中间用于嵌套。子节点铺满容器时也保留外侧落点。
export function dropHint(
  root: HTMLElement,
  event: Pick<DragEvent, 'target' | 'clientX' | 'clientY'>,
  source: HTMLElement | null,
): DropHint | null {
  const { clientX: x, clientY: y } = event
  const path: HTMLElement[] = []
  for (let el = closestLayer(event.target); el && el !== root; el = el.parentElement) {
    path.push(el)
  }
  let parent = root
  for (const layer of path.reverse()) {
    if (layer === source || !layer.dataset.flow) break
    const rect = layer.getBoundingClientRect()
    const row = isRow(parent)
    const size = row ? rect.width : rect.height
    const distance = row ? x - rect.left : y - rect.top
    const edge = Math.min(12, size * 0.22)
    if (distance < edge || distance > size - edge) break
    parent = layer
  }

  const row = isRow(parent)
  const all = childrenOf(parent)
  // 脱离文档流的图层不占插槽，最后将落点换回图层树中的真实下标。
  const children = all.filter((child) => child.style.position !== 'absolute')
  const bounds = parent.getBoundingClientRect()
  const pos = row ? x : y
  const columns = Number(parent.dataset.columns)
  const band = !children.length
    ? undefined
    : columns > 1
      ? children.some((el) => el.style.gridColumn || el.style.gridRow)
        ? gridCell(children, path.find((el) => el.parentElement === parent), x, y)
        : gridRow(children, columns, y)
      : parent.style.flexWrap === 'wrap'
        ? flexBand(children, row, row ? y : x)
        : undefined
  // 单列网格沿纵轴排序，多列只在当前行内比较横向中心点。
  let index = band?.start ?? 0
  let end = band?.end ?? children.length
  while (index < end) {
    const mid = (index + end) >>> 1
    const rect = children[mid].getBoundingClientRect()
    const center = row ? rect.left + rect.width / 2 : rect.top + rect.height / 2
    if (pos < center) end = mid
    else index = mid + 1
  }

  // 保留移动前的槽位。原位置的前后两个槽位都是空操作。
  if (source && (source.contains(parent) || children[index] === source || children[index - 1] === source))
    return null

  const before = index === band?.start ? undefined : children[index - 1]?.getBoundingClientRect()
  const after = index === band?.end ? undefined : children[index]?.getBoundingClientRect()
  const a = row ? before?.right : before?.bottom
  const b = row ? after?.left : after?.top
  const start = row ? bounds.left : bounds.top
  const limit = row ? bounds.right : bounds.bottom
  const slot = a != null && b != null ? (a + b) / 2 : (a ?? b ?? (start + limit) / 2)
  const mark = Math.max(start, Math.min(limit, slot))
  const frame = root.getBoundingClientRect()
  if (!frame.width || !frame.height) return null

  // 采用画布自身的比例坐标，外部缩放和滚动无需单独同步。
  const left = (value: number) => ((value - frame.left) / frame.width) * 100 + '%'
  const top = (value: number) => ((value - frame.top) / frame.height) * 100 + '%'
  const container = {
    left: left(bounds.left),
    top: top(bounds.top),
    width: (bounds.width / frame.width) * 100 + '%',
    height: (bounds.height / frame.height) * 100 + '%',
  }
  const line = row
    ? { ...container, left: left(mark), width: '3px', transform: 'translateX(-50%)' }
    : { ...container, top: top(mark), height: '3px', transform: 'translateY(-50%)' }
  if (band) {
    if (row) {
      line.top = top(band.low)
      line.height = ((band.high - band.low) / frame.height) * 100 + '%'
    } else {
      line.left = left(band.low)
      line.width = ((band.high - band.low) / frame.width) * 100 + '%'
    }
  }
  const actual =
    children.length === all.length ? index : children[index] ? all.indexOf(children[index]) : all.length
  return { to: { parentId: parent.dataset.nodeId ?? null, index: actual }, container, line }
}
