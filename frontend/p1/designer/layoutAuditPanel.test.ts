// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { NDrawer } from 'naive-ui'
import { afterEach, expect, it, vi } from 'vitest'
import LayoutAudit from './LayoutAudit.vue'
import type { DesignPage } from './model'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

async function open(count: number, ready = true) {
  vi.useFakeTimers()
  const viewport = document.createElement('div')
  document.body.append(viewport)
  const surface = document.createElement('div')
  surface.className = 'yk-canvas-design yk-canvas-surface'
  const measure = vi.fn(() => new DOMRect(0, 0, 320, 1600))
  surface.getBoundingClientRect = measure
  if (ready) viewport.append(surface)
  const page: DesignPage = { id: 'home', name: '首页', nodes: [] }
  for (let i = 0; i < count; i++) {
    const id = '按钮' + i
    page.nodes.push({ id, kind: 'button', text: id, style: {}, children: [] })
    const layer = document.createElement('div')
    layer.dataset.nodeId = id
    layer.className = 'yk-canvas-node yk-canvas-button'
    layer.getBoundingClientRect = () => new DOMRect(0, i * 50, 16, 16)
    surface.append(layer)
  }
  const panel = mount(LayoutAudit, {
    attachTo: document.body,
    global: { stubs: { transition: false } },
    props: { page, viewport, zoom: 100, device: 'mobile' },
  })
  await frame()
  return { panel, measure, surface, viewport }
}

async function frame() {
  await nextTick()
  vi.advanceTimersToNextFrame()
  await nextTick()
  vi.advanceTimersByTime(1)
}

const button = (label: string) => {
  const el = Array.from(document.querySelectorAll('button')).find(
    (b) => b.getAttribute('aria-label')?.startsWith(label) || b.textContent?.trim() === label,
  )
  if (!el) throw new Error('未找到按钮：' + label)
  return el
}

it('定位先收起抽屉并发送图层 ID，离场后才通知卸载', async () => {
  const { panel } = await open(1)
  const drawer = panel.getComponent(NDrawer)
  const locate = button('定位图层')
  locate.click()
  locate.click()
  expect(panel.emitted('locate')).toEqual([['按钮0']])
  await nextTick()
  expect(drawer.props('show')).toBe(false)
  expect(panel.emitted('close')).toBeUndefined()
  await vi.advanceTimersByTimeAsync(500)
  expect(panel.emitted('close')).toHaveLength(1)
})

it('Escape 只关闭抽屉，不触发定位', async () => {
  const { panel } = await open(1)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
  await vi.advanceTimersByTimeAsync(500)
  expect(panel.emitted('close')).toHaveLength(1)
  expect(panel.emitted('locate')).toBeUndefined()
})

it('挂载和手动复检才读取几何；断点改变后旧结果不可用', async () => {
  const { panel, measure } = await open(1)
  expect(document.querySelector('[role=dialog]')?.getAttribute('aria-label')).toBe('布局检查')
  expect(document.querySelector('[role=status]')?.textContent).toContain('移动端')
  expect(measure).toHaveBeenCalledOnce()
  await panel.setProps({ device: 'tablet' })
  await frame()
  expect(measure).toHaveBeenCalledOnce()
  expect(document.querySelector('[aria-label^="定位图层"]')).toBeNull()
  button('复检').click()
  await frame()
  expect(measure).toHaveBeenCalledTimes(2)
  expect(document.querySelector('[role=status]')?.textContent).toContain('平板端')
  await panel.setProps({ page: { ...panel.props('page'), nodes: [] } })
  await frame()
  expect(measure).toHaveBeenCalledTimes(2)
  expect(document.body.textContent).toContain('画布已变化')
})

it('未就绪可复检，测量失败不泄漏异常，恢复后区分空页与无问题', async () => {
  const { viewport, measure, surface } = await open(1, false)
  expect(document.body.textContent).toContain('画布尚未就绪')
  viewport.append(surface)
  measure.mockImplementationOnce(() => {
    throw new Error('内部异常详情')
  })
  button('复检').click()
  await frame()
  expect(document.body.textContent).toContain('检查失败')
  expect(document.body.textContent).not.toContain('内部异常详情')
  surface.firstElementChild!.getBoundingClientRect = () => new DOMRect(0, 0, 80, 32)
  button('复检').click()
  await frame()
  expect(document.body.textContent).toContain('未发现布局问题')
})

it('空画布显示空态', async () => {
  await open(0)
  expect(document.body.textContent).toContain('暂无可检查的图层')
})

it('结果分页，翻页将焦点交给列表；复检回到首项', async () => {
  const { measure } = await open(25)
  const entries = () => document.querySelectorAll('[aria-label^="定位图层"]')
  const size = entries().length
  expect(size).toBeLessThan(25)
  const list = document.querySelector<HTMLElement>('.audit-list')!
  button('下一页').click()
  await nextTick()
  await nextTick()
  expect(list.getAttribute('aria-label')).toBe('布局问题第 2 页')
  expect(document.activeElement).toBe(list)
  expect(entries()[0].getAttribute('aria-label')).toContain('按钮' + size)
  expect(measure).toHaveBeenCalledOnce()
  button('复检').click()
  await frame()
  expect(entries()[0].getAttribute('aria-label')).toContain('按钮0')
})

it('复检中卸载取消待执行的测量', async () => {
  const { panel, measure } = await open(1)
  button('复检').click()
  panel.unmount()
  await frame()
  expect(measure).toHaveBeenCalledOnce()
})
