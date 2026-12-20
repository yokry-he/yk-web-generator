import { expect, it, vi } from 'vitest'
import { makeNode } from '../designer/engine'
import { makeInstance } from '../designer/instances'
import type { DesignNode, DesignPage } from '../designer/model'
import { makeProject } from '../studio'
import { planDelivery } from './manifest'
import { preflight } from './preflight'
import { preflightMedia } from './preflightMedia'

function project(nodes: DesignNode[], ...pages: DesignPage[]) {
  return {
    ...makeProject('预检样例', 2, 'custom'),
    design: { schemaVersion: 2 as const, pages: [{ id: 'home', name: '首页', nodes }, ...pages] },
  }
}

it('图片检查限制并发，乱序完成仍按引用顺序报告，取消时释放图片且不再启动任务', async () => {
  const photos = Array.from({ length: 6 }, (_, i) => ({
    ...makeNode('image'), asset: 'pic' + i, name: '照片' + i,
  }))
  const plan = planDelivery(project(photos))
  const assets = Object.fromEntries(photos.map(({ asset }) => [asset, 'data:image/png;base64,YQ==']))
  const pending: HTMLImageElement[] = []
  vi.stubGlobal('Image', class {
    set src(_: string) { pending.push(this as unknown as HTMLImageElement) }
    removeAttribute = vi.fn()
  })
  try {
    const run = preflightMedia(plan, assets, new AbortController().signal)
    expect(pending).toHaveLength(4)
    const fail = (index: number) => pending[index].onerror?.('失败')
    fail(3)
    fail(2)
    await Promise.resolve()
    expect(pending).toHaveLength(6)
    for (const index of [5, 4, 1, 0]) fail(index)
    const issues = await run
    expect(issues.map((issue) => issue.location)).toEqual(photos.map((p) => expect.stringContaining(p.name)))
    pending.length = 0
    const controller = new AbortController()
    const cancelled = preflightMedia(plan, assets, controller.signal)
    controller.abort()
    expect(await cancelled).toEqual([])
    expect(pending).toHaveLength(4)
    for (const img of pending) expect(img.removeAttribute).toHaveBeenCalledWith('src')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('保留交付计划的空页与孤页，区分失效链接和仅在部分设备禁用的入口', () => {
  const link = makeNode('button')
  link.href = '#book'
  link.tablet = { buttonMode: 'disabled' }
  const broken = makeNode('button')
  broken.name = '查看旧活动'
  broken.href = '#removed'
  const source = project([link, broken],
    { id: 'book', name: '预约', nodes: [makeNode('booking')] },
    { id: 'more', name: '详情', nodes: [makeNode('text')] },
    { id: 'empty', name: '草稿', nodes: [] })
  const before = JSON.stringify(source)
  const { findings } = preflight(planDelivery(source))
  expect(findings).toMatchObject([
    { level: '修复', location: '首页 / 2 · 查看旧活动', title: '站内链接目标不存在' },
    { category: '页面', location: '预约', title: '平板未找到可用入口' },
    { category: '页面', location: '详情', title: '从首页未找到站内链接' },
    { category: '页面', location: '草稿', title: '空白页面' },
  ])
  expect(JSON.stringify(source)).toBe(before)
})

it('按访客实际点击动作和表单成功流程推导可达性，不把条件跳转当作死链', () => {
  const section = makeNode('section')
  const toggle = makeNode('button')
  toggle.toggleTarget = section.id
  toggle.href = '#done'
  const form = makeNode('form')
  form.steps = [
    { action: 'navigate', target: 'done', condition: { sectionId: section.id, state: 'visible' } },
    { action: 'notice', target: '还未展开' },
  ]
  const source = project([toggle, section, form], { id: 'done', name: '完成', nodes: [makeNode('text')] })
  expect(preflight(planDelivery(source)).findings).toEqual([])
  form.steps = [
    { action: 'hide', target: section.id },
    { action: 'navigate', target: 'done', condition: { sectionId: section.id, state: 'visible' } },
    { action: 'navigate', target: 'home' },
    { action: 'notice', target: '不会显示' },
  ]
  expect(preflight(planDelivery(source)).findings).toMatchObject([
    { category: '交互', title: '第 2 步：条件不成立' },
    { category: '交互', title: '第 4 步：跳转后不执行' },
    { category: '页面', location: '完成' },
  ])
})

it('跳过禁用和切换按钮、有效外链、普通表单；占位按钮仅提示仍无动作的断点', () => {
  const buttons = (['disabled', 'selected', 'toggle'] as const).map(buttonMode => {
    const button = makeNode('button')
    button.style.buttonMode = buttonMode
    return button
  })
  const external = makeNode('button')
  external.href = 'https://example.com'
  const noop = makeNode('button')
  noop.mobile = { buttonMode: 'disabled' }
  expect(preflight(planDelivery(project([...buttons, external, makeNode('form'), noop]))).findings)
    .toMatchObject([{ title: '按钮没有点击动作', location: expect.stringContaining('桌面、平板') }])
})

it('隐藏子树只在有展开入口时报告交互风险', () => {
  const section = makeNode('section')
  section.hidden = true
  section.children.push(makeNode('button'))
  const button = makeNode('button')
  button.style.buttonMode = 'toggle'
  const source = project([button, section])
  expect(preflight(planDelivery(source)).findings).toEqual([])
  button.toggleTarget = section.id
  expect(preflight(planDelivery(source)).findings).toMatchObject([{ title: '按钮没有点击动作' }])
})

it('横排只提示固定宽度总量明确超限且不自动换行或堆叠的设备', () => {
  const row = makeNode('section')
  row.style = { direction: 'row' }
  row.tablet = { wrap: true }
  for (let i = 0; i < 3; i++) {
    const child = makeNode('text')
    child.style = { widthMode: 'fixed', widthPx: 280 }
    row.children.push(child)
  }
  const source = project([row])
  expect(preflight(planDelivery(source)).findings).toMatchObject([
    { category: '断点', location: expect.stringMatching(/手机$/) },
  ])
  const design = { ...source.design, breakpoints: { mobile: 700, tablet: 1024, stackAt: 850 } }
  expect(preflight(planDelivery({ ...source, design })).findings).toEqual([])
})

it('跨页实例使用覆盖后的文案和入口，空替代文本只需核对，背景不要求图片说明', () => {
  const button = makeNode('button')
  button.href = '#info'
  button.reusable = true
  const instance = makeInstance(button)
  instance.customText = '  '
  const image = makeNode('image')
  image.text = '   '
  const section = makeNode('section')
  section.style.backgroundImage = 'forest'
  section.children.push(instance, image)
  const source = project([section], { id: 'info', name: '说明', nodes: [button] })
  expect(preflight(planDelivery(source)).findings).toMatchObject([
    { category: '无障碍', level: '修复', location: '首页 / 1.1 · 按钮' },
    { category: '无障碍', level: '核对', location: '首页 / 1.2 · 图片' },
  ])
})

it('按自定义断点合并固定尺寸风险，尊重继承、最大宽度、定位模式和按钮状态', () => {
  const section = makeNode('section')
  section.style = { freeLayout: true }
  section.mobile = { freeLayout: false }
  const button = makeNode('button')
  button.href = '/news'
  button.style = { freeX: 1300, heightMode: 'fixed', heightPx: 18 }
  button.tablet = { freeX: 0, buttonMode: 'disabled' }
  const wide = makeNode('heading')
  wide.style = { widthMode: 'fixed', widthPx: 950 }
  wide.mobile = { maxWidth: 300 }
  section.children.push(button, wide)
  const plan = planDelivery(project([section]))
  const result = preflight({ ...plan, site: {
    ...plan.site, design: { ...plan.site.design, breakpoints: { mobile: 800, tablet: 1200 } },
  } })
  expect(result.widths).toEqual(['桌面 1201px', '平板 801px', '手机 320px'])
  expect(result.findings).toMatchObject([
    { category: '无障碍', location: expect.stringContaining('桌面、手机') },
    { category: '断点', location: expect.stringMatching(/1\.1 .*桌面$/) },
    { category: '断点', location: expect.stringMatching(/1\.2 .*平板$/) },
  ])
})

it('合并未就绪图片的引用位置，覆盖背景、图片与轮播，识别空素材槽', async () => {
  const section = makeNode('section')
  section.mobile = { backgroundImage: 'unknown' }
  const image = makeNode('image')
  delete image.asset
  const carousel = makeNode('widget')
  carousel.widget = { kind: 'carousel', items: [
    { label: '第一张', value: '', asset: 'unknown' }, { label: '第二张', value: '' },
  ] }
  section.children.push(image, carousel)
  const plan = planDelivery(project([section]))
  expect(preflight(plan).findings).toMatchObject([{ title: '图片未选素材' }, { title: '轮播缺少图片' }])
  expect(await preflightMedia(plan, {}, new AbortController().signal)).toMatchObject([
    { category: '资源', location: expect.stringMatching(/首页 .*手机背景 等 2 处/), level: '修复' },
  ])
})
