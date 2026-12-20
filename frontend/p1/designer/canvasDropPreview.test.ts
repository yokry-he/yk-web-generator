// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import CanvasSurface from './CanvasSurface.vue'
import { validateDesign } from './engine'
import type { DesignDoc, DesignNode } from './model'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

function title(id: string): DesignNode {
  return { id, kind: 'heading', text: id, style: { widthMode: 'fixed', widthPx: 120 }, children: [] }
}

function group(id: string, ...children: DesignNode[]): DesignNode {
  return { id, kind: 'section', text: '', name: id, style: {}, children }
}

function fixture(extra: DesignNode[] = []) {
  const source = group('来源', title('a'), title('b'))
  const dest = group('目标', title('c'))
  const locked = { ...group('锁定'), locked: true }
  const page = { id: 'home', name: '首页', nodes: [source, dest, locked, ...extra] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  validateDesign(doc)
  const view = mount(CanvasSurface, {
    attachTo: document.body,
    props: { page, dropDocument: doc, selectedId: 'a', preview: false, device: 'desktop', assets: {} },
  })
  const node = (id: string) => view.get<HTMLElement>('[data-node-id="' + id + '"]')
  const rect = (el: Element, x: number, y: number, w: number, h: number) =>
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(x, y, w, h))
  // 50% 缩放，画布有滚动偏移；目标内已有一个子项。
  rect(view.element, 20, -10, 300, 400)
  vi.spyOn(view.element as HTMLElement, 'offsetWidth', 'get').mockReturnValue(600)
  vi.spyOn(view.element as HTMLElement, 'offsetHeight', 'get').mockReturnValue(800)
  rect(node('来源').element, 20, -10, 300, 100)
  rect(node('a').element, 20, 10, 60, 20)
  rect(node('b').element, 20, 30, 60, 20)
  rect(node('目标').element, 20, 90, 300, 150)
  rect(node('c').element, 20, 110, 60, 20)
  rect(node('锁定').element, 20, 240, 300, 100)
  const dataTransfer = new DataTransfer()
  const start = (id = 'a', altKey = false) => node(id).trigger('dragstart', { dataTransfer, altKey })
  const over = (id = '目标', clientY = 160) => node(id).trigger('dragover', { dataTransfer, clientX: 60, clientY })
  const drop = (id = '目标', clientY = 160) => node(id).trigger('drop', { dataTransfer, clientX: 60, clientY })
  const caption = () => document.querySelector('.yk-drop-caption')?.textContent
  return { doc, page, source, view, node, start, over, drop, caption, dataTransfer, rect }
}

it('跨容器按缩放投影尺寸、位置及目标，悬停不改树，松手复核当前槽位且只提交一次', async () => {
  const { doc, view, node, start, over, drop, caption, dataTransfer } = fixture()
  const original = JSON.stringify(doc)
  await start()
  await over()
  expect(dataTransfer.dropEffect).toBe('move')
  expect(caption()).toContain('移至 目标第 2 位约 120 × 40')
  const box = view.get<HTMLElement>('.yk-drop-placeholder').element
  expect(box.style.width).toBe('20%')
  expect(box.style.height).toBe('5%')
  expect(box.style.top).toBe('35%')
  expect(node('a').element.parentElement).toBe(node('来源').element)
  expect(view.emitted('command')).toBeUndefined()
  expect(JSON.stringify(doc)).toBe(original)
  await drop('c', 115)
  await drop()
  expect(view.emitted('command')).toEqual([[{ type: 'move', id: 'a', to: { parentId: '目标', index: 0 } }]])
  expect(caption()).toBeUndefined()
  expect(view.find('.yk-canvas-slot').exists()).toBe(false)
})

it('进入锁定区、原位或自身后代不留预演、不提交', async () => {
  const { start, over, drop, view, caption, dataTransfer } = fixture()
  for (const [from, to, y] of [['a', '锁定', 280], ['a', 'b', 32], ['来源', 'a', 20]] as const) {
    await start(from)
    await over()
    expect(caption()).toBeTruthy()
    await over(to, y)
    expect(caption()).toBeUndefined()
    expect(dataTransfer.dropEffect).toBe('none')
    await drop(to, y)
  }
  expect(view.emitted('command')).toBeUndefined()
})

it.each(['Escape', 'blur', 'dragend', '快照换版', '切端', '切预览'])('%s 后旧事件不能继续投放', async (cancel) => {
  const { start, over, drop, view, page, caption } = fixture()
  await start()
  await over()
  expect(caption()).toBeTruthy()
  if (cancel === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  if (cancel === 'blur') window.dispatchEvent(new Event('blur'))
  if (cancel === 'dragend') await view.trigger('dragend')
  if (cancel === '快照换版') await view.setProps({ page: { ...page } })
  if (cancel === '切端') await view.setProps({ device: 'mobile' })
  if (cancel === '切预览') await view.setProps({ preview: true })
  await nextTick()
  expect(caption()).toBeUndefined()
  expect(view.classes()).not.toContain('yk-canvas-dropping')
  await drop()
  expect(view.emitted('command')).toBeUndefined()
})

it('移出画布隐藏提示，返回后 Alt 保持复制语义', async () => {
  const { start, over, drop, view, caption, dataTransfer } = fixture()
  await start('a', true)
  await over()
  expect(dataTransfer.dropEffect).toBe('copy')
  expect(caption()).toContain('复制到 目标')
  await view.trigger('dragleave')
  expect(caption()).toBeUndefined()
  await over()
  await drop()
  expect(view.emitted('duplicate')).toEqual([[['a'], undefined, { parentId: '目标', index: 1 }]])
  expect(view.emitted('command')).toBeUndefined()
})

it('跨页实例仍引用文案时禁止把目标移出源组件', async () => {
  const { view, doc, page, source, start, over, drop, caption, dataTransfer } = fixture()
  const owner = { ...source, reusable: true }
  const next = { ...page, nodes: [owner, ...page.nodes.slice(1)] }
  const instance: DesignNode = {
    ...title('实例'), kind: 'instance', text: '', sourceId: owner.id, textOverrides: [{ id: 'a', text: '覆盖' }],
  }
  const snapshot = { ...doc, pages: [next, { id: 'other', name: '其他', nodes: [instance] }] }
  validateDesign(snapshot)
  await view.setProps({ page: next, dropDocument: snapshot })
  await start()
  await over()
  expect(caption()).toBeUndefined()
  expect(dataTransfer.dropEffect).toBe('none')
  await drop()
  expect(view.emitted('command')).toBeUndefined()
})

it('深度达到十层的容器不可再插入', async () => {
  let branch = group('deep')
  for (let i = 1; i < 10; i++) branch = group('level' + i, branch)
  const { view, start, over, drop, rect, dataTransfer } = fixture([branch])
  for (const el of view.findAll('.yk-canvas-section').slice(3)) rect(el.element, 20, 340, 300, 50)
  await start()
  await over('deep', 365)
  expect(dataTransfer.dropEffect).toBe('none')
  await drop('deep', 365)
  expect(view.emitted('command')).toBeUndefined()
})
