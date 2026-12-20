// 仅在全新的演示上下文操作临时项目，不访问账号、业务 API 或外站。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', hasTouch: true, serviceWorkers: 'block',
  })
  const errors = []
  context.setDefaultTimeout(7500)
  // 并行开发期间不让其他文件的热更新替换当前演示页面。
  await context.routeWebSocket('**/*', () => {})
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') &&
        route.request().method() === 'GET') return route.continue()
    errors.push('请求超出演示范围')
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const sheet = page.locator('.design-sheet')
  const title = sheet.locator('.yk-canvas-heading').first()
  const body = sheet.locator('.yk-canvas-text').last()
  const dialog = page.getByRole('dialog', { name: '多断点对照预览' })
  const panel = dialog.locator('.link-panel')
  const row = panel.locator('[data-link-field="fontSize"]')
  const check = row.getByRole('checkbox')
  const highlighted = (device) => dialog.locator('.pane-' + device + ' [data-link-highlight]')
  const ids = (locator) => locator.evaluateAll((nodes) => nodes.map((el) => el.dataset.nodeId))
  const sizes = (device) => highlighted(device).evaluateAll((nodes) => nodes.map((el) => getComputedStyle(el).fontSize))
  const original = ['48px', '17px']
  const phone = ['28px', '15px']
  async function open() {
    await click('命令面板')
    const search = page.getByRole('combobox', { name: '搜索命令' })
    await search.fill('并排')
    await search.press('Enter')
    await highlighted('mobile').nth(1).waitFor()
    await highlighted('desktop').nth(1).waitFor()
  }
  async function close() {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
  async function layout(width) {
    await page.setViewportSize({ width, height: 740 })
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    const overflow = await dialog.evaluate((root) => {
      const parts = [root, ...root.querySelectorAll(
        '.compare-bar,.link-panel,.link-heading,.link-bar,.link-scroll,.link-table,.link-field-tools,.compare-stage,.pane-bar',
      )]
      return parts.filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
        .map((el) => [el.className, el.clientWidth, el.scrollWidth, el.getBoundingClientRect().right])
    })
    assert.deepEqual(overflow, [], '面板溢出：' + width)
    const table = await panel.boundingBox()
    const stage = await dialog.locator('.compare-stage').boundingBox()
    assert.ok(stage.y >= table.y + table.height - 1 && stage.height >= 200, '画布被遮挡：' + width)
  }

  await page.goto('http://localhost:5182/p1/')
  await btn('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('多选三端联动验收')
  await page.locator('button[type="submit"]').click()
  await btn('新建项目').last().click()
  await click('进入设计器')
  await click('首屏封面')
  await title.click()
  await body.click({ modifiers: ['Shift'] })
  const selected = [await title.getAttribute('data-node-id'), await body.getAttribute('data-node-id')]
  await open()
  assert.match(await panel.locator('.link-layer').innerText(), /2 层.*共享字段/)
  assert.deepEqual(await ids(highlighted('desktop')), selected)
  assert.deepEqual(await sizes('desktop'), original)
  assert.deepEqual(await sizes('mobile'), phone)
  assert.equal(await dialog.locator('[data-link-highlight="different"]').count(), 2)
  assert.match(await row.innerText(), /混合值/)
  await click('字号逐层明细')
  assert.equal(await panel.locator('.link-member').count(), 2)
  assert.match(await panel.locator('.link-member').first().innerText(), /继承桌面/)
  await layout(1440)
  await panel.getByText('取手机', { exact: true }).click()
  assert.equal(await panel.locator('[aria-label="目标桌面"]').getAttribute('aria-checked'), 'false')
  await check.press('Space')
  await panel.getByText(/将改 2 层/).waitFor()
  await click('同步所选')
  await panel.getByText('已同步所选样式 · 2 层').waitFor()
  assert.deepEqual(await sizes('tablet'), phone)
  assert.deepEqual(await sizes('desktop'), original)
  await close()
  await click('撤销')
  await open()
  assert.deepEqual(await sizes('tablet'), original)
  assert.deepEqual(await ids(highlighted('tablet')), selected)
  await close()
  await click('重做')
  await open()
  assert.deepEqual(await sizes('tablet'), phone)

  // 窄屏仅渲染一栏，恢复同时清除两个目标端，保持完整多选。
  await layout(768)
  await layout(320)
  await panel.getByText('恢复继承', { exact: true }).tap()
  await btn('字号逐层明细').tap()
  await layout(320)
  await panel.getByRole('checkbox', { name: '全选可用' }).tap()
  assert.ok(await check.isChecked())
  await btn('恢复所选').tap()
  await panel.getByText('已恢复继承 · 2 层').waitFor()
  for (const [name, device] of [['手机', 'mobile'], ['平板', 'tablet']]) {
    await btn('对照' + name).tap()
    await highlighted(device).nth(1).waitFor()
    assert.deepEqual(await sizes(device), original)
  }
  assert.ok(await btn('恢复所选').isDisabled())
  await layout(1440)
  await close()
  await click('撤销')
  await open()
  assert.deepEqual(await sizes('mobile'), phone)
  assert.deepEqual(await sizes('tablet'), phone)
  await close()

  await title.click()
  await click('锁定当前层')
  await body.click({ modifiers: ['Shift'] })
  await open()
  await panel.getByText(/锁定图层/).waitFor()
  assert.equal(await panel.getByRole('checkbox').count(), 0)
  await close()
  assert.deepEqual(errors, [])
  console.log('P9.34 通过：逐层来源、多选同步、跨端恢复、撤销重做、锁定保护、键盘与 320px 触屏。')
} finally {
  await browser.close()
}
