import { hex, type ColorPair } from './preferences'

export async function loadImage(source: string, readPixels = false) {
  const image = new Image()
  image.referrerPolicy = 'no-referrer'
  if (readPixels) image.crossOrigin = 'anonymous'
  image.src = source
  await image.decode()
  return image
}

// 浏览器的偏好与演示项目共用存储配额。导入时先压缩，避免把原图写入每次会话快照。
export async function shrinkImage(file: File) {
  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建预览画布')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.78)
  } finally {
    URL.revokeObjectURL(url)
  }
}

// 按区域归并相似颜色。主色优先采用高频彩色，副色从剩余分组中选择差异最明显的一组。
export function representativeColors(pixels: Uint8ClampedArray): ColorPair {
  const groups = new Map<number, { sum: number[]; count: number }>()
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]]
    const key = rgb.reduce((acc, value) => acc * 8 + (value >> 5), 0)
    const group = groups.get(key) ?? { sum: [0, 0, 0], count: 0 }
    rgb.forEach((value, j) => {
      group.sum[j] += value
    })
    group.count++
    groups.set(key, group)
  }
  const colors = [...groups.values()].map(({ sum, count }) => {
    const rgb = sum.map((channel) => channel / count)
    return { rgb, weight: count * (32 + Math.max(...rgb) - Math.min(...rgb)) }
  })
  const main = colors.sort((a, b) => b.weight - a.weight)[0]
  if (!main) throw new Error('没有可用的实色像素')
  const contrast = ({ rgb, weight }: typeof main) =>
    Math.sqrt(weight) * rgb.reduce((n, channel, j) => n + (channel - main.rgb[j]) ** 2, 0)
  const secondary = colors.sort((a, b) => contrast(b) - contrast(a))[0]
  return { primary: hex(main.rgb), secondary: hex(secondary.rgb) }
}

export async function sampleImage(source: string) {
  const image = await loadImage(source, true)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 48
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法读取图片颜色')
  ctx.drawImage(image, 0, 0, 48, 48)
  return representativeColors(ctx.getImageData(0, 0, 48, 48).data)
}
