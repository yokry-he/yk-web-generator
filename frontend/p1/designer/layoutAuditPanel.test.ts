// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { NDrawer } from 'naive-ui'
import { afterEach, expect, it, vi } from 'vitest'
import LayoutAudit from './LayoutAudit.vue'
import type { DesignDoc, DesignPage } from './model'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

async function open(count: number, ready = true, writable = false) {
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
    page.nodes.push({
      id, kind: 'button', text: id, children: [],
      style: { widthMode: 'fixed', widthPx: 16, heightMode: 'fixed', heightPx: 16 },
    })
    const layer = document.createElement('div')
    layer.dataset.nodeId = id
    layer.className = 'yk-canvas-node yk-canvas-button'
    layer.getBoundingClientRect = () => new DOMRect(0, i * 50, 16, 16)
    surface.append(layer)
  }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  const execute = vi.fn(() => true)
  const panel = mount(LayoutAudit, {
    attachTo: document.body,
    global: { stubs: { transition: false, ProposalPreview: true } },
    props: { page, viewport, zoom: 100, device: 'mobile', ...(writable && { doc, execute, readOnly: false }) },
  })
  await frame()
  return { panel, measure, surface, viewport, execute, doc }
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

it('旧调用和只读状态只有建议与定位，没有写入口', async () => {
  const { panel, doc, execute } = await open(1)
  expect(document.querySelector('.audit-advice')?.textContent).toContain('按钮内边距')
  expect(document.querySelector('.audit-actions')).toBeNull()
  await panel.setProps({ doc, execute, readOnly: true })
  button('复检').click()
  await frame()
  expect(document.querySelector('.audit-actions')).toBeNull()
})

it('预览和取消不写入，重复确认仅提交一次当前断点补丁', async () => {
  const { execute, panel } = await open(1, true, true)
  button('预览修复').click()
  await nextTick()
  expect(document.body.textContent).toContain('宽度：16 → 24 px')
  button('取消').click()
  await nextTick()
  button('预览修复').click()
  await nextTick()
  expect(execute).not.toHaveBeenCalled()
  const confirm = button('确认修复')
  confirm.click()
  confirm.click()
  expect(execute).toHaveBeenCalledExactlyOnceWith({
    type: 'patch', id: '按钮0', patch: { mobile: { widthPx: 24, heightPx: 24 } },
  })
  expect(panel.emitted('locate')).toEqual([['按钮0']])
})

it.each(['文档', '断点', '权限', '图层', '实测宽度'])('%s变化使待确认的修复失效', async (change) => {
  const { panel, execute, doc, measure } = await open(1, true, true)
  button('预览修复').click()
  await nextTick()
  const confirm = button('确认修复')
  if (change === '文档') await panel.setProps({ doc: { ...doc } })
  if (change === '断点') await panel.setProps({ device: 'tablet' })
  if (change === '权限') await panel.setProps({ readOnly: true })
  if (change === '图层') doc.pages[0].nodes[0].locked = true
  if (change === '实测宽度') measure.mockReturnValue(new DOMRect(0, 0, 390, 1600))
  confirm.click()
  await nextTick()
  expect(document.body.textContent).toContain('请复检')
  expect(execute).not.toHaveBeenCalled()
})

it('实测底色改变即使仍有对比度问题也不复用旧修复', async () => {
  const { surface, execute } = await open(1, true, true)
  const layer = surface.querySelector<HTMLElement>('.yk-canvas-button')!
  layer.getBoundingClientRect = () => new DOMRect(0, 0, 180, 48)
  layer.style.cssText = 'font-size: 16px; color: #aaaaaa; background-color: #ffffff'
  const copy = document.createElement('span')
  copy.className = 'yk-canvas-copy'
  copy.textContent = '预约'
  layer.append(copy)
  button('复检').click()
  await frame()
  expect(document.body.textContent).toContain('文字对比度不足')
  button('预览修复').click()
  await nextTick()
  expect(document.body.textContent).toContain('#767676')
  layer.style.backgroundColor = '#f0f0f0'
  button('确认修复').click()
  await nextTick()
  expect(document.body.textContent).toContain('请复检')
  expect(execute).not.toHaveBeenCalled()
})

it('跨页勾选只预览所选，可取消或清空，整批仅测量一次且复检清空选择', async () => {
  const { measure, execute } = await open(9, true, true)
  const pick = () => document.querySelector<HTMLElement>('.audit-pick')!.click()
  expect(button('预览所选 · 0').disabled).toBe(true)
  pick()
  await nextTick()
  button('下一页').click()
  await nextTick()
  pick()
  await nextTick()
  button('预览所选 · 2').click()
  await nextTick()
  expect(measure).toHaveBeenCalledTimes(2)
  const changes = document.querySelector('.audit-changes')!
  expect(changes.textContent).toContain('按钮0')
  expect(changes.textContent).toContain('按钮8')
  expect(changes.textContent).not.toContain('按钮1')
  button('取消').click()
  await nextTick()
  button('清空所选修复').click()
  await nextTick()
  expect(button('预览所选 · 0').disabled).toBe(true)
  pick()
  await nextTick()
  button('复检').click()
  await frame()
  expect(button('预览所选 · 0').disabled).toBe(true)
  expect(execute).not.toHaveBeenCalled()
})

it('预览中可逐项取消与恢复，不重复读取画布，空选不能确认', async () => {
  const { execute, measure } = await open(2, true, true)
  for (const pick of document.querySelectorAll<HTMLElement>('.audit-pick')) pick.click()
  await nextTick()
  button('预览所选 · 2').click()
  await nextTick()
  const [first, second] = document.querySelectorAll<HTMLElement>('.audit-include')
  first.click()
  await nextTick()
  second.click()
  await nextTick()
  expect(button('确认修复').disabled).toBe(true)
  expect(execute).not.toHaveBeenCalled()
  second.click()
  await nextTick()
  expect(measure).toHaveBeenCalledTimes(2)
  button('确认修复').click()
  expect(execute).toHaveBeenCalledExactlyOnceWith({
    type: 'patch', id: '按钮1', patch: { mobile: { widthPx: 24, heightPx: 24 } },
  })
})

it('任一项实测发生变化时整批作废，拒绝提交仍有效的其他项目', async () => {
  const { execute, surface, panel } = await open(2, true, true)
  for (const pick of document.querySelectorAll<HTMLElement>('.audit-pick')) pick.click()
  await nextTick()
  button('预览所选 · 2').click()
  await nextTick()
  surface.lastElementChild!.getBoundingClientRect = () => new DOMRect(0, 50, 12, 16)
  button('确认修复 · 2').click()
  await nextTick()
  expect(document.body.textContent).toContain('请复检')
  expect(execute).not.toHaveBeenCalled()
  expect(panel.emitted('locate')).toBeUndefined()
})

it('执行被拒时保留抽屉，不回报定位或复用预览', async () => {
  const { panel, execute } = await open(1, true, true)
  execute.mockReturnValue(false)
  button('预览修复').click()
  await nextTick()
  button('确认修复').click()
  await nextTick()
  expect(document.body.textContent).toContain('修复未应用')
  expect(panel.emitted('locate')).toBeUndefined()
  expect(panel.getComponent(NDrawer).props('show')).toBe(true)
})

it.each([true, false])('离场完成后只交接仍有效的 AI 调整请求，有效：%s', async (valid) => {
  const { panel, execute } = await open(1, true, true)
  button('AI 调整').click()
  await nextTick()
  expect(panel.getComponent(NDrawer).props('show')).toBe(false)
  expect(panel.emitted('repair')).toBeUndefined()
  if (!valid) await panel.setProps({ readOnly: true })
  await vi.advanceTimersByTimeAsync(500)
  expect(panel.emitted('close')).toHaveLength(1)
  if (valid) expect(panel.emitted('repair')).toMatchObject([[
    { id: '按钮0', kind: 'small-target', device: 'mobile', suggestion: expect.stringContaining('按钮') },
  ]])
  else expect(panel.emitted('repair')).toBeUndefined()
  expect(execute).not.toHaveBeenCalled()
})
