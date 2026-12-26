import { columnBounds, type Region } from './referenceDesignRegions'
import { lineColor, verticalAlign } from './referenceDesignLayout'
import { inferLines, transcriptLines, type LineBox } from './referenceDesignType'

type Detection = { rawValue: string; boundingBox: Pick<DOMRect, 'x' | 'y' | 'width' | 'height'> }
type Detector = { detect(image: ImageBitmap): Promise<Detection[]> }
type DetectorHost = { TextDetector?: new () => Detector }

export function localDetector() {
  try {
    const Detector = (globalThis as DetectorHost).TextDetector
    const detector = Detector && new Detector()
    if (detector && typeof detector.detect === 'function') return detector
  } catch {
    // 浏览器可能暴露构造函数，但系统没有可用的文字识别实现。
  }
}

function locate(weights: number[], position: number) {
  let offset = position * weights.reduce((sum, n) => sum + n, 0)
  for (const [i, weight] of weights.entries()) {
    offset -= weight
    if (offset < 0) return i
  }
  return weights.length - 1
}

export function placeText(regions: Region[], detections: Detection[], width: number, height: number, sample?: ImageData) {
  if (!Array.isArray(detections) || !detections.length) throw Error('未识别到文字，可手动转录')
  if (detections.length > 500) throw Error('识别内容过多，请裁剪后重试')
  const groups = regions.map(({ columns }) => columns.map(() => [] as Detection[]))
  const heights = regions.map((region) => region.height)
  const bounds = regions.map(columnBounds)
  let found = false
  for (const item of detections) {
    const box = item?.boundingBox
    if (typeof item?.rawValue !== 'string' || !item.rawValue.trim() || !box ||
      ![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) continue
    const x = (box.x + box.width / 2) / width
    const y = (box.y + box.height / 2) / height
    if (x < 0 || x > 1 || y < 0 || y > 1) continue
    const i = locate(heights, y)
    // 间隙以中线为界，避免非等宽列把邻列边缘的文字归错组。
    const j = bounds[i].findIndex(({ left, width }, k, row) =>
      !row[k + 1] || 100 * x < (left + width + row[k + 1].left) / 2)
    groups[i][j].push(item)
    found = true
  }
  if (!found) throw Error('没有可定位的文字，可手动转录')
  const unit = height / heights.reduce((sum, value) => sum + value, 0)
  let offset = 0
  return regions.map((region, i) => {
    const rowTop = offset
    offset += region.height * unit
    const texts: string[] = []
    const columns = groups[i].map((group, j) => {
      const column = region.columns[j]
      const start = bounds[i][j].left * width / 100
      const span = bounds[i][j].width * width / 100
      const lines: Detection[][] = []
      group.sort((a, b) => a.boundingBox.y - b.boundingBox.y || a.boundingBox.x - b.boundingBox.x)
      for (const item of group) {
        const line = lines.at(-1)
        const first = line?.[0].boundingBox
        const box = item.boundingBox
        if (line && first && box.y - first.y < Math.min(first.height, box.height) / 2) line.push(item)
        else lines.push([item])
      }
      // 同行基线常有轻微偏差，分行后再按横坐标排，不能先读右上方的片段。
      const boxes: LineBox[] = []
      const text = lines.map((line) => {
        const value = line.sort((a, b) => a.boundingBox.x - b.boundingBox.x)
          .map(({ rawValue }) => rawValue.trim().replace(/\r\n?/g, '\n')).join(' ')
        const left = Math.min(...line.map(({ boundingBox: b }) => b.x))
        const right = Math.max(...line.map(({ boundingBox: b }) => b.x + b.width))
        const top = Math.min(...line.map(({ boundingBox: b }) => b.y))
        const bottom = Math.max(...line.map(({ boundingBox: b }) => b.y + b.height))
        const parts = transcriptLines(value)
        const color = sample && lineColor(sample, column.background, left / width, top / height, right / width, bottom / height)
        for (const _ of parts) boxes.push({
          left: left - start, right: start + span - right, height: (bottom - top) / parts.length, color,
        })
        return value
      }).join('\n')
      texts.push(text)
      if (!group.length) return column
      const above = group[0].boundingBox.y - rowTop
      const below = offset - Math.max(...group.map(({ boundingBox: b }) => b.y + b.height))
      return { ...column, lines: inferLines(boxes, width, span), justify: verticalAlign(above, below, offset - rowTop) }
    })
    return { ...region, texts, columns }
  })
}

// 只接收已通过 sampleReference 尺寸及格式校验的同一个 File，不从 URL 加载图片。
// TextDetector 不接收 signal；停止后释放位图，即使系统稍后返回也不采用其结果。
export async function detectReference(file: File, detector: Detector, regions: Region[], signal: AbortSignal,
  canvas?: HTMLCanvasElement) {
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(file)
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop: () => void
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(new Error('已停止识别'))
    signal.addEventListener('abort', stop, { once: true })
    timer = setTimeout(() => reject(new Error('本机识别超时，可手动转录')), 15000)
  })
  try {
    signal.throwIfAborted()
    const result = await Promise.race([Promise.resolve().then(() => detector.detect(bitmap)).catch(() => {
      throw Error('本机识别失败，可手动转录或导入视觉结构')
    }), stopped])
    signal.throwIfAborted()
    const sample = canvas?.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height)
    return placeText(regions, result, bitmap.width, bitmap.height, sample)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop!)
    bitmap.close()
  }
}
