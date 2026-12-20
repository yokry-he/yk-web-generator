import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 仅操作本次无痕上下文新建的演示项目。AI 入口止于本地预填，不调用任何模型。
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
  await page.getByLabel('项目名称', { exact: true }).fill('断点修复验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const data = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const project = data[data.space].find((item) => String(item.id) === id)
    if (location.pathname !== '/p1/' || project?.name !== '断点修复验收') throw Error('未找到隔离验收项目')
    const nodes = [
      {
        id: 'group', kind: 'section', text: '样例容器',
        style: { gap: 28, padding: 18 }, tablet: { gap: 32 }, mobile: { gap: 88, padding: 72 },
        children: [
          { id: 'title', kind: 'heading', text: '春日特展', style: {}, children: [] },
          { id: 'intro', kind: 'text', text: '欢迎参观', style: {}, children: [] },
        ],
      },
      {
        id: 'locked', kind: 'button', text: '已锁定', locked: true, children: [],
        style: { padding: 0, fontSize: 12, heightMode: 'fixed', heightPx: 18 },
      },
    ]
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes }] }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const group = page.locator('.design-sheet [data-node-id="group"]')
  const gap = (el = group) => el.evaluate((node) => getComputedStyle(node).rowGap)
  const dialog = page.getByRole('dialog', { name: '布局检查' })
  const entry = (title) => dialog.locator('.audit-entry').filter({ hasText: title })
  const open = async () => {
    await click('画布设置')
    await click('布局检查')
    await entry('点击区域过小').waitFor()
  }
  const fits = async () => {
    for (const el of await dialog.locator('.audit-body, .audit-entry, .audit-actions, .audit-review').all()) {
      assert.ok(await el.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), '检查列表或预览横向溢出')
    }
    const box = await dialog.boundingBox()
    assert.ok(box.x >= -1 && box.x + box.width <= page.viewportSize().width + 1, '抽屉越界')
  }
  const preview = dialog.locator('.proposal-preview [data-node-id="group"]')
  assert.equal(await gap(), '28px')
  await click('移动端')
  assert.equal(await gap(), '88px')
  await open()
  await fits()
  assert.equal(await entry('点击区域过小').locator('.audit-actions').count(), 0)
  await entry('内边距过大').waitFor()
  await click('预览修复', entry('间距过大'))
  assert.equal(await gap(preview), '16px')
  assert.equal(await gap(), '88px')
  await dialog.getByText('原稿', { exact: true }).click()
  assert.equal(await gap(preview), '88px')
  await click('取消', dialog)
  await click('预览修复', entry('间距过大'))
  await click('确认修复', dialog)
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await gap(), '16px')
  await click('平板端')
  assert.equal(await gap(), '32px')
  await click('桌面端')
  assert.equal(await gap(), '28px')
  await click('移动端')
  await click('撤销')
  assert.equal(await gap(), '88px')
  assert.ok(await button('撤销').isDisabled(), '预览或修复产生了多余历史')

  await page.setViewportSize({ width: 320, height: 720 })
  await open()
  await fits()
  await click('预览修复', entry('内边距过大'))
  await preview.waitFor()
  await fits()
  await click('取消', dialog)
  await click('AI 调整', entry('间距过大'))
  await dialog.waitFor({ state: 'hidden' })
  const instruction = page.getByLabel('局部改版要求', { exact: true })
  assert.match(await instruction.inputValue(), /间距过大/)
  await page.keyboard.press('Escape')
  await instruction.waitFor({ state: 'hidden' })
  assert.equal(await gap(), '88px')
  await open()
  await entry('间距过大').getByRole('button', { name: /^定位图层/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await group.evaluate((node) => node.classList.contains('yk-canvas-selected')))
  assert.deepEqual(errors, [])
  console.log('布局修复通过：移动端诊断、锁定保护、预览取消、确认与撤销、断点隔离、窄屏、AI 预填和定位。')
} finally {
  await browser.close()
}
