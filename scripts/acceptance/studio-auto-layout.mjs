import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 只向新建无痕上下文中的临时演示项目放入固定样例。
const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(7000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('禁止外站或业务请求')
    return route.abort()
  })
  await context.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { value: undefined }))
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('智能布局验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const data = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const project = data[data.space].find((item) => String(item.id) === id)
    if (location.pathname !== '/p1/' || project?.name !== '智能布局验收') throw Error('未找到隔离演示项目')
    const section = (id, text, children, style = {}) => ({ id, kind: 'section', text, children, style })
    const card = (id, title) => section(id, title, [
      { id: id + '-title', kind: 'heading', text: title, style: { fontSize: 20 }, children: [] },
      { id: id + '-note', kind: 'text', text: '本周开放预约', style: {}, children: [] },
      section(id + '-actions', '活动操作', ['查看详情', '立即预约', '收藏'].map((text, index) => ({
        id: id + '-button-' + index, kind: 'button', text, style: { widthMode: 'fixed', widthPx: 128 }, children: [],
      })), { gap: 6 }),
    ], { padding: 12, gap: 10, background: '#eff5ff' })
    const group = section('events', '周末活动', [card('a', '手工体验'), card('b', '周末市集')],
      { padding: 20, gap: 28 })
    group.mobile = { gap: 30, columns: 2 }
    group.tablet = { gap: 32 }
    const locked = section('locked', '含锁定层', [
      { id: 'fixed', kind: 'text', text: '仅供展示', locked: true, style: {}, children: [] },
      { id: 'other', kind: 'text', text: '原位置', style: {}, children: [] },
    ], { padding: 16 })
    const free = section('free', '自由布局', [card('c', '自由定位')], { freeLayout: true, padding: 16 })
    const actions = (id, style) => section(id, '快捷操作', ['查看', '报名'].map((text, i) => ({
      id: id + '-' + i, kind: 'button', text, style: { widthMode: 'fixed', widthPx: 96 }, children: [],
    })), { gap: 12, ...style })
    const narrow = actions('narrow', { widthMode: 'fixed', widthPx: 400, padding: 20 })
    const nested = section('nested', '嵌套断点', [
      actions('first', { direction: 'row' }), actions('second', { direction: 'row' }),
    ], { padding: 12, widthMode: 'fixed', widthPx: 640 })
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [group, locked, free, narrow, nested] }] }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const sheet = page.locator('.design-sheet')
  const dialog = page.getByRole('dialog', { name: '智能布局' })
  const layer = (id, root = sheet) => root.locator('[data-node-id="' + id + '"]')
  const group = layer('events')
  const select = (target) => target.click({ position: { x: 6, y: 6 } })
  const toggle = (label) => dialog.getByText(label, { exact: true }).click()
  const read = (el) => el.evaluate((node) => [
    node.dataset.flow, node.dataset.columns ?? '', getComputedStyle(node).rowGap, getComputedStyle(node).flexWrap,
  ])
  async function fits() {
    const bounds = await dialog.boundingBox()
    assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= page.viewportSize().width + 1, '面板越界')
    for (const el of await dialog.locator('.auto-layout, .auto-line, .auto-change, .auto-diff, .auto-frame').all()) {
      assert.ok(await el.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), '布局预览或明细横向溢出')
    }
  }
  await select(group)
  await button('智能布局').focus()
  await page.keyboard.press('Enter')
  const preview = layer('events', dialog)
  await preview.waitFor()
  const initial = await read(group)
  assert.deepEqual(initial, ['column', '', '28px', 'nowrap'])
  assert.deepEqual(await read(preview), ['grid', '2', '16px', 'nowrap'])
  assert.equal((await read(layer('a', dialog)))[2], '10px')
  await toggle('包含嵌套容器')
  await toggle('宽松')
  assert.deepEqual(await read(layer('a-actions', dialog)), ['row', '', '24px', 'wrap'])
  assert.deepEqual(await read(group), initial)
  await fits()
  const draft = await preview.elementHandle()
  await toggle('原稿')
  assert.deepEqual(await read(preview), initial)
  assert.ok(await button('应用布局', dialog).isDisabled())
  const baseline = await preview.elementHandle()
  await toggle('推荐布局')
  assert.ok(await draft.evaluate((el) => el.isConnected), '只切换对照版本应复用推荐副本')
  await toggle('原稿')
  assert.ok(await baseline.evaluate((el) => el.isConnected), '再次切回原稿应复用原稿副本')
  await toggle('紧凑')
  assert.deepEqual(await read(layer('a-actions', dialog)), ['row', '', '8px', 'wrap'])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await button('智能布局').evaluate((el) => el === document.activeElement))
  assert.ok(await button('撤销').isDisabled())
  await click('智能布局')
  await preview.waitFor()
  const originalWidth = await group.evaluate((el) => el.offsetWidth)
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.waitForFunction((width) =>
    document.querySelector('.design-sheet [data-node-id="events"]').offsetWidth !== width, originalWidth)
  await click('应用布局', dialog)
  await dialog.getByRole('alert').filter({ hasText: '重新预览' }).waitFor()
  await click('取消', dialog)
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await button('撤销').isDisabled())
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForFunction((width) =>
    document.querySelector('.design-sheet [data-node-id="events"]').offsetWidth === width, originalWidth)
  await click('智能布局')
  await toggle('包含嵌套容器')
  await toggle('紧凑')
  const expected = await read(preview)
  await click('应用布局', dialog)
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await read(group), expected)
  assert.deepEqual(await read(layer('a-actions')), ['row', '', '8px', 'wrap'])
  await click('智能布局')
  await toggle('包含嵌套容器')
  await toggle('紧凑')
  assert.ok(await button('应用布局', dialog).isDisabled(), '相同布局不重复写入')
  await click('取消', dialog)
  await dialog.waitFor({ state: 'hidden' })
  await click('撤销')
  assert.deepEqual(await read(group), initial)
  assert.equal((await read(layer('a-actions')))[2], '6px')
  assert.ok(await button('撤销').isDisabled())
  await select(layer('locked'))
  await click('智能布局')
  await dialog.getByText(/已跳过/).waitFor()
  assert.ok(await button('应用布局', dialog).isDisabled())
  await click('取消', dialog)
  await dialog.waitFor({ state: 'hidden' })
  await select(layer('c'))
  assert.equal(await button('智能布局').count(), 0)

  await select(group)
  await click('移动端')
  await page.setViewportSize({ width: 320, height: 720 })
  await click('属性面板')
  await click('智能布局')
  await preview.waitFor()
  await toggle('包含嵌套容器')
  await toggle('宽松')
  await fits()
  assert.deepEqual(await read(preview), ['column', '', '24px', 'nowrap'])
  await click('应用布局', dialog)
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.deepEqual(await read(group), ['column', '', '24px', 'nowrap'])
  await click('平板端')
  assert.equal((await read(group))[2], '32px')
  await click('桌面端')
  assert.deepEqual(await read(group), initial)
  await click('移动端')
  await click('撤销')
  assert.deepEqual(await read(group), ['grid', '2', '30px', 'nowrap'])

  await click('桌面端')
  await click('画布设置')
  await click('响应式断点')
  const settings = page.getByRole('dialog', { name: '响应式断点' })
  await settings.getByRole('switch', { name: '窄容器自动单列' }).click()
  await settings.locator('input[aria-label="容器单列阈值"]').fill('480')
  await click('应用', settings)
  await settings.waitFor({ state: 'hidden' })
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  const narrow = layer('narrow')
  await select(narrow)
  await click('智能布局')
  const single = await read(layer('narrow', dialog))
  assert.deepEqual(single, ['column', '', '16px', 'nowrap'])
  await click('应用布局', dialog)
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await read(narrow), single)
  await click('撤销')
  assert.deepEqual(await read(narrow), ['column', '', '12px', 'nowrap'])

  // 父级改为两列后，子容器即使不参与推荐，也要按新的内容宽度自动堆叠。
  await select(layer('nested'))
  assert.equal((await read(layer('first')))[0], 'row')
  await click('智能布局')
  assert.equal((await read(layer('nested', dialog)))[0], 'grid')
  assert.equal((await read(layer('first', dialog)))[0], 'column')
  await toggle('包含嵌套容器')
  const stacked = await read(layer('first', dialog))
  assert.deepEqual(stacked, ['column', '', '12px', 'nowrap'])
  await click('应用布局', dialog)
  await dialog.waitFor({ state: 'hidden' })
  await sheet.locator('[data-node-id="first"][data-flow="column"]').waitFor()
  assert.deepEqual(await read(layer('first')), stacked)
  await click('撤销')
  await sheet.locator('[data-node-id="first"][data-flow="row"]').waitFor()
  assert.deepEqual(errors, [])
  console.log('智能布局通过：对照复用、网格与嵌套换行、疏密、取消、一次撤销、锁定与自由定位、窄屏、断点隔离和自动单列。')
} finally {
  await browser.close()
}
