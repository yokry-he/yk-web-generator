import { readData } from '../../src/features/studio-v2/runtime/images'
import { webpPrefix } from './media'

const signatures = {
  'image/png': [137, 80, 78, 71, 13, 10, 26, 10],
  'image/jpeg': [255, 216, 255],
  'image/webp': [82, 73, 70, 70], // RIFF 容器还需核对第 9–12 字节的 WEBP 标识。
}
export const acceptedImages = Object.keys(signatures).join(',')

export function imageTitle(file: File) {
  const stem = file.name.replace(/\.(png|jpe?g|webp)$/i, '').trim()
  return [...stem].slice(0, 80).join('').trim() || '未命名图片'
}

export async function decodeMedia(file: File) {
  if (file.size > 12 * 1024 * 1024) throw new Error('原图不能超过 12 MB')
  if (!file.size || !Object.hasOwn(signatures, file.type)) throw new Error('请选择 PNG、JPG 或 WebP 图片')
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const magic = signatures[file.type as keyof typeof signatures]
  if (
    !magic.every((byte, index) => header[index] === byte) ||
    (file.type === 'image/webp' && String.fromCharCode(...header.slice(8)) !== 'WEBP')
  )
    throw new Error('图片内容与文件格式不符')

  const bitmap = await createImageBitmap(file)
  if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 48_000_000) {
    bitmap.close()
    throw new Error('图片尺寸无效或超过 4800 万像素')
  }
  return bitmap
}

export function cropRegion(image: ImageBitmap, aspect: number, position: number) {
  const { width, height } = image
  const ratio = aspect || width / height
  const horizontal = width / height > ratio
  const w = horizontal ? height * ratio : width
  const h = horizontal ? height : width / ratio
  return {
    x: ((width - w) * position) / 100,
    y: ((height - h) * position) / 100,
    width: w,
    height: h,
    axis: ratio === width / height ? '' : horizontal ? '水平位置' : '垂直位置',
  }
}

// 预览和编码共用同一块画布，不保存原文件或照片的定位等元数据。
export function paintMedia(canvas: HTMLCanvasElement, image: ImageBitmap, region: ReturnType<typeof cropRegion>) {
  const { x, y, width, height } = region
  const scale = Math.min(1, 1600 / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前浏览器无法处理图片')
  context.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height)
}

export async function encodeMedia(canvas: HTMLCanvasElement, remaining: number, signal?: AbortSignal) {
  for (const quality of [0.84, 0.68, 0.5]) {
    signal?.throwIfAborted()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality))
    signal?.throwIfAborted()
    // 不支持 WebP 的浏览器可能回退到 PNG，不能只检查传给 toBlob 的参数。
    if (!blob?.size || blob.type !== 'image/webp') throw new Error('当前浏览器无法生成 WebP 图片')
    if (webpPrefix.length + 4 * Math.ceil(blob.size / 3) <= remaining) return readData(blob)
  }
  throw new Error('压缩后仍超出项目剩余容量，请裁剪图片或移除未使用的素材')
}
