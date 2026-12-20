import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 仅操作全新上下文中的演示项目。AI 止于选区指令预填，不连接账号、模型或外站。
const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(8000)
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
  await page.getByLabel('项目名称', { exact: true }).fill('设计审查验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const data = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const project = data[data.space].find((item) => String(item.id) === id)
    if (location.pathname !== '/p1/' || project?.name !== '设计审查验收') throw Error('未找到隔离验收项目')
    const nodes = [{
      id: 'group', kind: 'section', text: '参观服务', style: { gap: 8, padding: 18, background: '#ffffff' },
      children: [
        { id: 'title', kind: 'heading', text: '春日特展', style: { fontSize: 24 }, mobile: { fontSize: 14 }, children: [] },
        { id: 'body', kind: 'text', text: '欢迎参观', style: { fontSize: 16, color: '#222222' },
          mobile: { color: '#aaaaaa' }, children: [] },
        { id: 'gradient', kind: 'text', text: '渐变底色', children: [],
          style: { color: '#eeeeee', background: '#ffffff', gradientEnd: '#223344' } },
        ...[6, 16, 6].map((radius, i) => ({
          id: 'action' + i, kind: 'button', text: ['预约', '改期', '查询'][i], style: { radius }, children: [],
        })),
        { id: 'locked', kind: 'button', text: '已锁定', locked: true, children: [],
          style: { padding: 0, fontSize: 12, heightMode: 'fixed', heightPx: 18 } },
      ],
    }]
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes }] }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const dialog = page.getByRole('dialog', { name: '布局检查' })
  const rows = dialog.locator('.audit-entry')
  const entry = (title) => rows.filter({ hasText: title })
  const close = () => dialog.waitFor({ state: 'hidden' })
  const read = (id, field, preview = false) => page.locator(
    (preview ? '.audit-review .proposal-preview' : '.design-sheet') + ' [data-node-id="' + id + '"]',
  ).evaluate((node, field) => getComputedStyle(node)[field], field)
  const fits = async () => {
    for (const el of await dialog.locator('.audit-body, .audit-filter, .audit-entry, .audit-review, .audit-actions').all())
      assert.ok(await el.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), '审查内容横向溢出')
    const bounds = await dialog.boundingBox()
    assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= page.viewportSize().width + 1, '抽屉超出屏幕')
  }
  const open = async () => {
    await click('画布设置')
    await click('布局检查')
    await entry('点击区域过小').waitFor()
    assert.equal(await entry('点击区域过小').locator('.audit-actions').count(), 0)
    await dialog.getByText(/^设计审查 ·/).click()
    await entry('点击区域过小').waitFor({ state: 'hidden' })
    assert.deepEqual((await dialog.locator('.audit-kind').allTextContents()).sort(),
      ['文字对比度不足', '字号层级不清', '按钮圆角不一致'].sort())
    await fits()
  }

  await click('移动端')
  await open()
  await click('预览修复', entry('文字对比度不足'))
  assert.equal(await read('body', 'color', true), 'rgb(118, 118, 118)')
  assert.equal(await read('body', 'color'), 'rgb(170, 170, 170)')
  await dialog.getByText('原稿', { exact: true }).click()
  assert.equal(await read('body', 'color', true), 'rgb(170, 170, 170)')
  await click('取消', dialog)
  await click('预览修复', entry('文字对比度不足'))
  await click('确认修复', dialog)
  await close()
  assert.equal(await read('body', 'color'), 'rgb(118, 118, 118)')
  await click('桌面端')
  assert.equal(await read('body', 'color'), 'rgb(34, 34, 34)')
  await click('移动端')
  await click('撤销')
  assert.equal(await read('body', 'color'), 'rgb(170, 170, 170)')
  assert.ok(await button('撤销').isDisabled(), '预览或修复产生多余历史')

  await page.setViewportSize({ width: 320, height: 720 })
  await open()
  await click('预览修复', entry('字号层级不清'))
  assert.equal(await read('title', 'fontSize', true), '20px')
  await fits()
  await click('取消', dialog)
  await click('预览修复', entry('按钮圆角不一致'))
  assert.equal(await read('action1', 'borderRadius', true), '6px')
  await click('取消', dialog)
  await click('AI 调整', entry('文字对比度不足'))
  await close()
  const instruction = page.getByLabel('局部改版要求', { exact: true })
  assert.match(await instruction.inputValue(), /文字对比度不足.*调整文字颜色/)
  await page.keyboard.press('Escape')
  await instruction.waitFor({ state: 'hidden' })
  assert.equal(await read('title', 'fontSize'), '14px')
  assert.equal(await read('action1', 'borderRadius'), '16px')
  assert.ok(await button('撤销').isDisabled())
  assert.deepEqual(errors, [])
  console.log('设计审查通过：实测对比度、标题层级、同组圆角、复杂底色排除、预览取消、确认与撤销、断点隔离、窄屏及 AI 预填。')
} finally {
  await browser.close()
}
