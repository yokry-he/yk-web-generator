import { acceptedImages } from './mediaImage'
import { analyzeReference } from './referenceDesignLayout'

const invalid = '图片损坏或内容与格式不符，请选择静态 PNG、JPEG 或 WebP'
const animated = '不支持动图，请选择静态图片'
export const referenceLimits = '最大 12 MiB，单边不超过 8192 px，共不超过 1600 万像素'

function dimensions(width: number, height: number) {
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000)
    throw Error('参考图尺寸无效或过大，' + referenceLimits)
  return { width, height }
}

function jpeg(view: DataView) {
  if (view.getUint16(0) !== 0xffd8) throw Error(invalid)
  // APP/EXIF 中可能包含缩略图，按段长跳过，不能搜索第一个 SOF 字节串。
  let offset = 2
  while (offset + 4 < view.byteLength) {
    if (view.getUint8(offset++) !== 0xff) break
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++
    if (offset + 3 > view.byteLength) break
    const marker = view.getUint8(offset++)
    const size = view.getUint16(offset)
    if (size < 2 || offset + size > view.byteLength || marker === 0xda || marker === 0xd9) break
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (marker > 0xc2 || size < 11) break
      return dimensions(view.getUint16(offset + 5), view.getUint16(offset + 3))
    }
    offset += size
  }
  throw Error(invalid)
}

function png(view: DataView) {
  if (view.byteLength < 33 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw Error(invalid)
  const size = dimensions(view.getUint32(16), view.getUint32(20))
  for (let offset = 33; offset + 12 <= view.byteLength;) {
    const type = view.getUint32(offset + 4)
    offset += 12 + view.getUint32(offset)
    if (offset > view.byteLength || type === 0x49484452) break
    if (type === 0x6163544c || type === 0x6663544c) throw Error(animated) // acTL、fcTL
    if (type === 0x49454e44) return size // IEND
  }
  throw Error(invalid)
}

function webp(view: DataView) {
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57454250 ||
    view.getUint32(4, true) + 8 !== view.byteLength) throw Error(invalid)
  let canvas, frame
  // VP8X 只声明画布，仍需核对实际 VP8 / VP8L 帧，避免小画布掩盖超大帧。
  for (let offset = 12; offset < view.byteLength;) {
    if (offset + 8 > view.byteLength) throw Error(invalid)
    const kind = view.getUint32(offset)
    const length = view.getUint32(offset + 4, true)
    const start = offset + 8
    offset = start + length + (length % 2)
    if (offset > view.byteLength) throw Error(invalid)
    if (kind === 0x414e494d || kind === 0x414e4d46) throw Error(animated)
    if (kind === 0x56503858) {
      if (length !== 10 || start !== 20) throw Error(invalid)
      if (view.getUint8(start) & 2) throw Error(animated)
      canvas = dimensions(1 + (view.getUint32(start + 3, true) >>> 8), 1 + (view.getUint32(start + 6, true) >>> 8))
    }
    if (kind === 0x56503820) {
      if (frame || length < 10 || (view.getUint32(start + 2) & 0xffffff) !== 0x9d012a) throw Error(invalid)
      frame = dimensions(view.getUint16(start + 6, true) & 0x3fff, view.getUint16(start + 8, true) & 0x3fff)
    }
    if (kind === 0x5650384c) {
      if (frame || length < 5 || view.getUint8(start) !== 0x2f) throw Error(invalid)
      const bits = view.getUint32(start + 1, true)
      frame = dimensions(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff))
    }
  }
  if (!frame || (canvas && (frame.width !== canvas.width || frame.height !== canvas.height))) throw Error(invalid)
  return frame
}

export async function sampleReference(file: File, signal: AbortSignal) {
  if (!file.size || !acceptedImages.split(',').includes(file.type)) throw Error(invalid)
  if (file.size > 12 * 1024 * 1024) throw Error('文件过大，' + referenceLimits)
  const view = new DataView(await file.arrayBuffer())
  signal.throwIfAborted()
  if (view.byteLength < 12) throw Error(invalid)
  const size = file.type === 'image/png' ? png(view) : file.type === 'image/jpeg' ? jpeg(view) : webp(view)
  const bitmap = await createImageBitmap(file).catch(() => { throw Error(invalid) })
  try {
    signal.throwIfAborted()
    const { width, height } = dimensions(bitmap.width, bitmap.height)
    // 解码器可能按 EXIF 方向交换宽高。
    if (!(width === size.width && height === size.height) && !(width === size.height && height === size.width))
      throw Error(invalid)
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 256 / width, 512 / height)
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw Error('当前浏览器无法采样图片')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const layout = analyzeReference(context.getImageData(0, 0, canvas.width, canvas.height))
    return { width, height, layout, canvas }
  } finally {
    bitmap.close()
  }
}
