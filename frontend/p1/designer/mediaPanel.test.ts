// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { NDropdown, NSelect } from 'naive-ui'
import MediaPanel from './MediaPanel.vue'
import { decodeMedia, encodeMedia, paintMedia } from './mediaImage'
import type { DesignDoc, MediaItem } from './model'

vi.mock('./mediaImage', async (original) => ({
  ...(await original<typeof import('./mediaImage')>()),
  decodeMedia: vi.fn(),
  encodeMedia: vi.fn(),
  paintMedia: vi.fn(),
}))

const photo: MediaItem = {
  id: 'upload-12345678-abcd-4321-9876-bfed12345678',
  name: '夏天',
  src: 'data:image/webp;base64,AQID',
  favorite: false,
}
const doc: DesignDoc = {
  schemaVersion: 1,
  pages: [{ id: 'home', name: '首页', nodes: [] }],
  media: [photo],
}

async function panel(documentModel = doc) {
  const wrapper = mount(MediaPanel, {
    attachTo: document.body,
    props: {
      doc: documentModel,
      assets: { forest: photo.src, [photo.id]: photo.src, remote: 'https://example.invalid/image.png' },
      canApply: false,
    },
  })
  await nextTick()
  return wrapper
}
let view: Awaited<ReturnType<typeof panel>>
afterEach(() => {
  view.unmount()
  document.body.replaceChildren()
})

const button = (label: string) => {
  const found = Array.from(document.querySelectorAll('button')).find(
    (el) => el.getAttribute('aria-label') === label || el.textContent?.trim() === label,
  )
  if (!found) throw new Error('未找到按钮：' + label)
  return found
}
async function type(label: string, value: string) {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="' + label + '"]')!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}
async function drop() {
  const e = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'dataTransfer', { value: { files: [new File(['x'], '冬天.png')] } })
  document.querySelector('.media-drop')!.dispatchEvent(e)
  await flushPromises()
}

it('合并表不重复显示上传项，禁止远程预览；仅允许应用时发送素材键', async () => {
  view = await panel()
  expect(document.querySelectorAll('.media-card')).toHaveLength(2)
  expect(document.querySelector('img[src^="https://example.invalid"]')).toBeNull()
  expect(button('应用素材 夏天').disabled).toBe(true)
  button('应用素材 夏天').click()
  expect(view.emitted('apply')).toBeUndefined()
  await view.setProps({ canApply: true })
  button('应用素材 夏天').click()
  button('应用素材 森林').click()
  expect(view.emitted('apply')).toEqual([[photo.id], ['forest']])
})

it('收藏不修改输入，搜索与收藏筛选同时生效，重命名保留素材键', async () => {
  view = await panel()
  button('收藏 夏天').click()
  const items = [{ ...photo, favorite: true }]
  expect(photo.favorite).toBe(false)
  expect(view.emitted('change')).toEqual([[items]])
  await view.setProps({ doc: { ...doc, media: items } })
  view.getComponent(NSelect).vm.$emit('update:value', 'favorite')
  await type('搜索素材', '冬')
  expect(document.querySelectorAll('.media-card')).toHaveLength(0)
  await type('搜索素材', '天')
  expect(document.querySelectorAll('.media-card')).toHaveLength(1)
  view.getComponent(NDropdown).vm.$emit('select', 'rename')
  await nextTick()
  await type('素材名称', '   ')
  expect(button('保存').disabled).toBe(true)
  await type('素材名称', '𠮷'.repeat(81))
  expect(button('保存').disabled).toBe(true)
  await type('素材名称', '  冬天  ')
  const input = document.querySelector('input[aria-label="素材名称"]')!
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
  expect(view.emitted('change')).toHaveLength(1)
  const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true })
  input.dispatchEvent(enter)
  expect(enter.defaultPrevented).toBe(true)
  expect(view.emitted('change')?.[1]).toEqual([[{ ...items[0], name: '冬天' }]])
})

it('删除需要确认，确认期间其他页新增引用也会阻止删除', async () => {
  view = await panel()
  view.getComponent(NDropdown).vm.$emit('select', 'remove')
  await nextTick()
  expect(view.emitted('change')).toBeUndefined()
  const other: DesignDoc = {
    ...doc,
    pages: [...doc.pages, {
      id: 'other', name: '另一页',
      nodes: [{
        id: 'section', kind: 'section', children: [], text: '', style: {},
        tablet: { backgroundImage: photo.id },
      }],
    }],
  }
  await view.setProps({ doc: other })
  expect(view.getComponent(NDropdown).props('options')?.[1]).toMatchObject({ disabled: true })
  expect(button('确认删除').disabled).toBe(true)
  button('确认删除').click()
  expect(view.emitted('change')).toBeUndefined()
  await view.setProps({ doc })
  button('确认删除').click()
  expect(view.emitted('change')).toEqual([[[]]])
})

it('拖入图片先预览，确认才编码；异步提交合并最新文档并释放原图', async () => {
  const image = { width: 320, height: 240, close: vi.fn() } as unknown as ImageBitmap
  vi.mocked(decodeMedia).mockResolvedValueOnce(image)
  let finish!: (data: string) => void
  vi.mocked(encodeMedia).mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  view = await panel({ ...doc, media: undefined })
  await drop()
  expect(paintMedia).toHaveBeenCalledOnce()
  expect(view.emitted('change')).toBeUndefined()
  button('添加到素材库').click()
  await view.setProps({ doc })
  finish(photo.src)
  await flushPromises()
  expect(view.emitted('change')).toEqual([[[
    { ...photo, name: '冬天', id: expect.stringMatching(/^upload-[a-f0-9-]{36}$/) },
    photo,
  ]]])
  expect(image.close).toHaveBeenCalledOnce()
})

it('取消编码后忽略迟到结果，关闭时释放原图', async () => {
  const image = { width: 320, height: 240, close: vi.fn() } as unknown as ImageBitmap
  vi.mocked(decodeMedia).mockResolvedValueOnce(image)
  vi.mocked(encodeMedia).mockResolvedValueOnce(photo.src)
  view = await panel()
  await drop()
  button('添加到素材库').click()
  button('取消').click()
  await flushPromises()
  expect(view.emitted('change')).toBeUndefined()
  expect(image.close).toHaveBeenCalledOnce()
})

it('满 24 张时按钮与拖入都不能绕过限制', async () => {
  const media = Array.from({ length: 24 }, (_, i) => ({ ...photo, id: 'upload-' + String(i).padStart(36, '0') }))
  view = await panel({ ...doc, media })
  expect(button('上传图片或拖入此处').disabled).toBe(true)
  await drop()
  expect(decodeMedia).not.toHaveBeenCalled()
  expect(view.emitted('change')).toBeUndefined()
  const grid = document.querySelector<HTMLElement>('.media-grid')!
  const focus = vi.spyOn(grid, 'focus')
  button('下一页').click()
  await flushPromises()
  expect(grid.getAttribute('aria-label')).toBe('素材第 2 页')
  expect(focus).toHaveBeenCalled()
})

it('只显示当前项目与素材库两者中较小的 KB 预算，负值归零并阻止上传', async () => {
  view = await panel()
  const stats = () => document.querySelector('.media-stats')!.textContent
  expect(stats()).toContain('683 KB')
  await view.setProps({ uploadBudget: 900_000 })
  expect(stats()).toContain('683 KB')
  await view.setProps({ uploadBudget: 2048 })
  expect(stats()).toContain('2 KB')
  await view.setProps({ uploadBudget: -1 })
  expect(stats()).toContain('0 KB')
  expect(button('上传图片或拖入此处').disabled).toBe(true)
  await drop()
  expect(decodeMedia).not.toHaveBeenCalled()
})

it('按传入的项目预算编码，不重复扣除已有素材和名称；编码过程中余额缩减也不能超支', async () => {
  vi.mocked(decodeMedia).mockResolvedValueOnce({ width: 100, height: 100, close: vi.fn() } as unknown as ImageBitmap)
  let finish!: (data: string) => void
  vi.mocked(encodeMedia).mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  view = await panel()
  await view.setProps({ uploadBudget: photo.src.length })
  await drop()
  button('添加到素材库').click()
  expect(encodeMedia).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), photo.src.length)
  await view.setProps({ uploadBudget: photo.src.length - 1 })
  finish(photo.src)
  await flushPromises()
  expect(view.emitted('change')).toBeUndefined()
  expect(document.body.textContent).toContain('项目剩余容量已变化')
  await view.setProps({ uploadBudget: photo.src.length })
  vi.mocked(encodeMedia).mockResolvedValueOnce(photo.src)
  button('添加到素材库').click()
  await flushPromises()
  expect(view.emitted('change')).toHaveLength(1)
})
