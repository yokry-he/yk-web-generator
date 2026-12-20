import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { samples } from '../../src/features/studio-v2/runtime/images'
import covers from '../preview.webp'
import { validMedia } from './media'
import type { MediaItem } from './model'

export function mergeMedia(assets: Record<string, string>, media?: MediaItem[]): Record<string, string> {
  // 上传键只以当前文档为准，避免撤销、切换项目后残留已删除的图片。
  const merged = { ...assets }
  for (const key of Object.keys(merged)) {
    if (key.startsWith('upload-')) delete merged[key]
  }
  if (media && validMedia(media)) {
    for (const { id, src } of media) merged[id] = src
  }
  return merged
}

// 仅文档中的稳定键随项目保存。复用资源库图集，拆出的临时 URL 在离开时释放。
export function useAssets() {
  const assets = shallowRef<Record<string, string>>({
    ...samples,
    forest: '/auth-brand/v1/login-forest-1024.webp',
  })
  const urls: string[] = []
  let closed = false
  onBeforeUnmount(() => {
    closed = true
    urls.forEach((url) => URL.revokeObjectURL(url))
  })
  onMounted(async () => {
    const image = new Image()
    image.src = covers
    try {
      await image.decode()
    } catch {
      return
    }
    if (closed) return
    const frame = document.createElement('canvas')
    frame.width = image.naturalWidth
    frame.height = Math.floor(image.naturalHeight / 2)
    const context = frame.getContext('2d')
    if (!context) return
    for (const [index, key] of ['cafe', 'form'].entries()) {
      context.drawImage(image, 0, -index * frame.height)
      frame.toBlob(
        (blob) => {
          if (!blob || closed) return
          const url = URL.createObjectURL(blob)
          urls.push(url)
          assets.value = { ...assets.value, [key]: url }
        },
        'image/webp',
        0.94,
      )
    }
  })
  return assets
}
