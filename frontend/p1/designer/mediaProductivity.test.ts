// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { NSelect } from 'naive-ui'
import { createHistory } from './engine'
import { mediaBatchProblem, mediaReferences, mediaRoom, mediaUsage, webpPrefix } from './media'
import { decodeMedia, encodeMedia } from './mediaImage'
import MediaPanel from './MediaPanel.vue'
import type { DesignDoc, DesignNode, MediaItem } from './model'

vi.mock('./mediaImage', async (original) => ({
  ...(await original<typeof import('./mediaImage')>()),
  decodeMedia: vi.fn(),
  encodeMedia: vi.fn(),
  paintMedia: vi.fn(),
}))
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.resetAllMocks()
  document.body.replaceChildren()
})
const photo = (name: string): MediaItem => ({
  id: 'upload-' + crypto.randomUUID(), name, src: webpPrefix + 'AQID', favorite: false,
})
const image = () => ({ width: 80, height: 56, close: vi.fn() } as unknown as ImageBitmap)
const doc: DesignDoc = { schemaVersion: 1, pages: [{ id: 'home', name: '首页', nodes: [] }] }
async function open(model = doc, onLocate?: (pageId: string, nodeId: string) => void) {
  const view = mount(MediaPanel, {
    attachTo: document.body, props: { doc: model, assets: {}, canApply: false, onLocate },
  })
  await nextTick()
  return view
}
async function drop(...files: string[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files: files.map((file) => new File(['x'], file)) } })
  document.querySelector('.media-drop')!.dispatchEvent(event)
  await flushPromises()
}
function button(name: string) {
  const target = [...document.querySelectorAll('button')].find((el) =>
    el.textContent?.trim() === name || el.getAttribute('aria-label') === name,
  )
  if (!target) throw new Error('未找到按钮：' + name)
  return target
}

it('账号按 UTF-8 和转义字符计额，首项已有预留；本地只计素材内容，不重复扣已有项', () => {
  const a = photo('冬"天\n𠮷')
  const b = photo('另一张')
  const overhead = new TextEncoder().encode(JSON.stringify({ ...a, src: '' }) + ',').length
  const exact = a.src.length + b.src.length + overhead
  expect(mediaRoom([a], exact, [a])).toBe(b.src.length)
  expect(mediaBatchProblem([], exact, [a, b])).toBe('')
  expect(mediaBatchProblem([], exact - 1, [a, b])).toContain('容量')
  expect(mediaRoom([a], undefined, [b])).toBe(700000 - a.src.length - b.src.length)
  expect(mediaBatchProblem([], exact, [a, a])).toContain('格式')
})

it('串行处理，逐项报告失败；成功项按原顺序一次确认，保留新到素材，撤销重做均为一步', async () => {
  const first = image()
  const last = image()
  const existing = photo('已有')
  vi.mocked(decodeMedia).mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('格式不符'))
    .mockResolvedValueOnce(last)
  vi.mocked(encodeMedia).mockResolvedValue(existing.src)
  const view = await open()
  expect(document.querySelector<HTMLInputElement>('input[type="file"]')?.multiple).toBe(true)
  await drop('冬天.png', '损坏.jpg', '𠮷'.repeat(85) + '.webp')
  expect(document.body.textContent).toContain('可添加 2 张，失败 1 张')
  expect(document.body.textContent).toContain('格式不符')
  expect(view.emitted('change')).toBeUndefined()
  expect(first.close).toHaveBeenCalledOnce()
  expect(last.close).toHaveBeenCalledOnce()
  const current = { ...doc, media: [existing] }
  await view.setProps({ doc: current, uploadBudget: existing.src.length })
  expect(button('添加 2 张图片').disabled).toBe(true)
  await view.setProps({ uploadBudget: 1024 })
  button('添加 2 张图片').click()
  expect(view.emitted('change')).toHaveLength(1)
  const items = view.emitted<[MediaItem[]]>('change')![0][0]
  expect(items.map((i) => i.name)).toEqual(['冬天', '𠮷'.repeat(80), '已有'])
  const history = createHistory(current)
  history.dispatch('home', { type: 'media', media: items })
  history.undo()
  expect(history.doc).toEqual(current)
  expect(history.canUndo).toBe(false)
  history.redo()
  expect(history.doc.media).toEqual(items)
})

it.each(['decode', 'encode', 'unmount'])('取消或卸载后停止队列并释放迟到结果：%s', async (phase) => {
  const bitmap = image()
  let finish!: () => void
  const wait = new Promise<void>((resolve) => { finish = resolve })
  vi.mocked(decodeMedia).mockImplementation(async () => {
    if (phase !== 'encode') await wait
    return bitmap
  })
  vi.mocked(encodeMedia).mockImplementation(async () => { await wait; return photo('临时').src })
  const view = await open()
  await drop('一.png', '二.png')
  if (phase === 'unmount') view.unmount()
  else button('取消').click()
  finish()
  await flushPromises()
  expect(decodeMedia).toHaveBeenCalledOnce()
  expect(bitmap.close).toHaveBeenCalledOnce()
  expect(view.emitted('change')).toBeUndefined()
  expect(document.querySelector('.batch-list')).toBeNull()
})

it('超出批次上限不解码；项目仅剩一个名额时允许确认首项；全失败不写入', async () => {
  const items = Array.from({ length: 23 }, () => photo('存量'))
  const view = await open({ ...doc, media: items })
  await drop(...Array(25).fill('大批次.png'))
  expect(document.body.textContent).toContain('每批最多')
  expect(decodeMedia).not.toHaveBeenCalled()
  vi.mocked(decodeMedia).mockResolvedValue(image())
  vi.mocked(encodeMedia).mockResolvedValue(items[0].src)
  await drop('一.png', '二.png')
  expect(document.body.textContent).toContain('最多保存 24 张')
  expect(button('添加 1 张图片').disabled).toBe(false)
  expect(decodeMedia).toHaveBeenCalledOnce()
  button('取消').click()
  await nextTick()
  vi.mocked(encodeMedia).mockRejectedValue(new Error('编码失败'))
  await drop('一.png', '二.png')
  expect(button('添加 0 张图片').disabled).toBe(true)
  expect(view.emitted('change')).toBeUndefined()
})

it('引用按真实图层和断点记录，组件继承不展开；可筛选页面、轮播和具体位置并定位', async () => {
  const item = photo('封面')
  const source: DesignNode = {
    id: 'box', kind: 'section', text: '画廊', locked: true, hidden: true, reusable: true,
    style: { backgroundImage: item.id }, mobile: { backgroundImage: item.id },
    children: [{
      id: 'slides', kind: 'widget', text: '风景', style: {}, children: [],
      widget: { kind: 'carousel', items: ['山', '海'].map((label) => ({ label, value: '', asset: item.id })) },
    }],
  }
  const model: DesignDoc = {
    ...doc, media: [item, photo('其他')], pages: [
      { id: 'home', name: '首页', nodes: [{ id: 'copy', kind: 'instance', sourceId: 'box', text: '', style: {}, children: [] }] },
      { id: 'other', name: '作品', nodes: [source] },
    ],
  }
  const uses = mediaUsage(model, (n) => n.text).get(item.id)!
  expect(uses).toHaveLength(mediaReferences(model).get(item.id)!)
  expect(uses.map((row) => row.field)).toEqual(['style', 'mobile', 'carousel', 'carousel'])
  expect(uses.every((row) => row.component)).toBe(true)
  const locate = vi.fn()
  const view = await open(model, locate)
  view.getComponent(NSelect).vm.$emit('update:value', 'carousel')
  await nextTick()
  expect(document.querySelectorAll('.media-card')).toHaveLength(1)
  button('查看素材引用 封面').click()
  await nextTick()
  const input = document.querySelector<HTMLInputElement>('input[aria-label="筛选引用位置"]')!
  input.value = '海'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(document.querySelectorAll('.usage-row')).toHaveLength(1)
  expect(document.querySelector('.usage-row')?.textContent).toContain('作品 / 1.1 · 画廊 / 风景')
  button('定位引用 1：轮播图片 2 · 海').click()
  expect(locate).toHaveBeenCalledWith('other', 'slides')
  expect(view.emitted('change')).toBeUndefined()
})
