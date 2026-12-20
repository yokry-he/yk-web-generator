import { describe, expect, it, vi } from 'vitest'
import { mergeMedia } from './assets'
import { mediaLength, mediaReferences, validMedia, webpPrefix } from './media'
import { cropRegion, decodeMedia, encodeMedia, paintMedia } from './mediaImage'
import type { DesignDoc, DesignNode, MediaItem } from './model'

function item(index = 1): MediaItem {
  return {
    id: 'upload-' + String(index).padStart(36, '0'),
    name: '照片',
    favorite: false,
    src: webpPrefix + 'AQI=',
  }
}

describe('项目素材表', () => {
  it('兼容未上传的旧稿，不污染内置表，撤销后不保留已经移除的键', () => {
    const assets = Object.freeze({ forest: '/forest.webp' })
    const photo = item()
    const merged = mergeMedia(assets, [photo])
    expect(merged).toEqual({ ...assets, [photo.id]: photo.src })
    expect(mergeMedia(merged)).toEqual(assets)
    expect(mergeMedia(merged, [])).toEqual(assets)
  })

  it('按码点限制名称，最多 24 个唯一上传键', () => {
    const all = Array.from({ length: 24 }, (_, index) => item(index))
    expect(validMedia(all)).toBe(true)
    expect(validMedia([...all, item(24)])).toBe(false)
    expect(validMedia([item(), item()])).toBe(false)
    expect(validMedia([{ ...item(), name: '𠮷'.repeat(80) }])).toBe(true)
    for (const name of ['  ', '', '𠮷'.repeat(81)]) expect(validMedia([{ ...item(), name }])).toBe(false)
    for (const id of ['cafe', '__proto__', 'upload-1', 'upload-' + 'z'.repeat(36)]) {
      expect(mergeMedia({}, [{ ...item(), id }])).toEqual({})
    }
  })

  it('前缀和补位均占总容量，恰好 700000 个字符可存', () => {
    const items = [item(1), item(2), item(3), item(4)]
    items[0].src = webpPrefix + 'A'.repeat(700_000 - mediaLength(items)) + 'AQI='
    expect(validMedia(items)).toBe(true)
    items[1].src = webpPrefix + 'AAAAAQI='
    expect(mergeMedia({}, items)).toEqual({})
  })

  it.each([
    'https://example.invalid/asset.webp',
    'blob:https://example.invalid/id',
    'data:image/png;base64,AQ==',
    'data:image/svg+xml;base64,AQ==',
    ...['', 'A', 'AQ===', 'AQ-_', 'A=BC', 'AQ==\n', 'AA A'].map((data) => webpPrefix + data),
  ])('拒绝非 WebP 或畸形 Base64：%s', (src) => {
    expect(mergeMedia({}, [{ ...item(), src }])).toEqual({})
  })

  it.each([1, 2] as const)('v%s 遍历所有页面、嵌套图层、断点和组件项，忽略正文中的同名文本', (schemaVersion) => {
    const base: DesignNode = { id: 'image', kind: 'image', text: 'ignored', style: {}, children: [] }
    const section: DesignNode = {
      ...base,
      id: 'root',
      kind: 'section',
      locked: true,
      hidden: true,
      style: { backgroundImage: item(1).id },
      tablet: { backgroundImage: item(2).id },
      mobile: { backgroundImage: item(3).id },
      children: [
        {
          ...base,
          id: 'nested',
          kind: 'widget',
          widget: {
            kind: 'carousel',
            items: [
              { label: '一', value: '', asset: item(4).id },
              { label: '二', value: '', asset: item(2).id },
            ],
          },
        },
      ],
    }
    const doc: DesignDoc = {
      schemaVersion,
      pages: [
        { id: 'a', name: '首页', nodes: [{ ...base, asset: item(5).id }] },
        { id: 'b', name: '其他', nodes: [section] },
      ],
    }
    expect(mediaReferences(doc)).toEqual(
      new Map([
        [item(1).id, 1],
        [item(2).id, 2],
        [item(3).id, 1],
        [item(4).id, 1],
        [item(5).id, 1],
      ]),
    )
  })
})

describe('本地图片处理', () => {
  it('在解码前拒绝空文件、伪装图片、错误格式和过大的文件', async () => {
    const file = (type: string) => new File(['not an image'], 'image.png', { type })
    await expect(decodeMedia(file('image/svg+xml'))).rejects.toThrow('请选择')
    await expect(decodeMedia(new File([], 'a.png', { type: 'image/png' }))).rejects.toThrow('请选择')
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
      await expect(decodeMedia(file(type))).rejects.toThrow('不符')
    }
    await expect(decodeMedia({ size: 12 * 1024 * 1024 + 1 } as File)).rejects.toThrow('12 MB')
  })

  it('按比例和取景位置裁剪，不放大小图，长边限制为 1600 像素', () => {
    const drawImage = vi.fn()
    const canvas = { getContext: () => ({ drawImage }) } as unknown as HTMLCanvasElement
    const image = { width: 4000, height: 2000 } as ImageBitmap
    paintMedia(canvas, image, cropRegion(image, 0, 50))
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 4000, 2000, 0, 0, 1600, 800)
    paintMedia(canvas, image, cropRegion(image, 1, 100))
    expect(drawImage).toHaveBeenCalledWith(image, 2000, 0, 2000, 2000, 0, 0, 1600, 1600)
    const small = { width: 200, height: 400 } as ImageBitmap
    paintMedia(canvas, small, cropRegion(small, 1, 50))
    expect(drawImage).toHaveBeenCalledWith(small, 0, 100, 200, 200, 0, 0, 200, 200)
  })

  it('拒绝 WebP 编码回退和降质后仍超出容量的图片', async () => {
    const toBlob = vi.fn((callback: BlobCallback, type: string) => callback(new Blob(['abcd'], { type })))
    const canvas = { toBlob } as unknown as HTMLCanvasElement
    await expect(encodeMedia(canvas, webpPrefix.length + 7)).rejects.toThrow('剩余容量')
    expect(toBlob).toHaveBeenCalledTimes(3)
    toBlob.mockImplementationOnce((callback) => callback(new Blob(['abcd'], { type: 'image/png' })))
    await expect(encodeMedia(canvas, 100)).rejects.toThrow('WebP')
  })
})
