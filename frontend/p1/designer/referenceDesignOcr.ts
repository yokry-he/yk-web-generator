import type { Region } from './referenceDesignRegions'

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

export function placeText(regions: Region[], detections: Detection[], width: number, height: number) {
  if (!Array.isArray(detections) || !detections.length) throw Error('未识别到文字，可手动转录')
  if (detections.length > 500) throw Error('识别内容过多，请裁剪后重试')
  const groups = regions.map(({ columns }) => columns.map(() => [] as Detection[]))
  let found = false
  for (const item of detections) {
    const box = item?.boundingBox
    if (typeof item?.rawValue !== 'string' || !item.rawValue.trim() || !box ||
      ![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) continue
    const x = (box.x + box.width / 2) / width
    const y = (box.y + box.height / 2) / height
    if (x < 0 || x > 1 || y < 0 || y > 1) continue
    const i = locate(regions.map((region) => region.height), y)
    const { padding, columns } = regions[i]
    const j = locate(columns.map((col) => col.width), (100 * x - padding) / (100 - padding * 2))
    groups[i][j].push(item)
    found = true
  }
  if (!found) throw Error('没有可定位的文字，可手动转录')
  return regions.map((region, i) => ({
    ...region,
    texts: groups[i].map((group) => {
      const lines: string[] = []
      let last: Detection['boundingBox'] | undefined
      group.sort((a, b) => a.boundingBox.y - b.boundingBox.y || a.boundingBox.x - b.boundingBox.x)
      for (const { boundingBox: box, rawValue } of group) {
        const text = rawValue.trim().replace(/\r\n?/g, '\n')
        if (last && box.y - last.y < Math.min(last.height, box.height) / 2 && box.x >= last.x)
          lines[lines.length - 1] += ' ' + text
        else lines.push(text)
        last = box
      }
      return lines.join('\n')
    }),
  }))
}

// 只接收已通过 sampleReference 尺寸及格式校验的同一个 File，不从 URL 加载图片。
// TextDetector 不接收 signal；停止后释放位图，即使系统稍后返回也不采用其结果。
export async function detectReference(file: File, detector: Detector, regions: Region[], signal: AbortSignal) {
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
    return placeText(regions, result, bitmap.width, bitmap.height)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop!)
    bitmap.close()
  }
}
