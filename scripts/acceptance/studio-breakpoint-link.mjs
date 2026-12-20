// 仅在全新的演示上下文中创建临时项目，不访问账号数据、业务服务或外站。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: true,
  })
  context.setDefaultTimeout(8000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('对照预览请求了外站或业务接口')
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '多断点对照预览' })
  const panel = dialog.locator('.link-panel')
  const target = (name) => panel.locator('[aria-label="目标' + name + '"]')
  const row = (key) => panel.locator('[data-link-field="' + key + '"]')
  const checkbox = (key) => row(key).getByRole('checkbox')
  const cell = (key, device) => row(key).locator('[data-link-device="' + device + '"]')
  const layer = (device) => dialog.locator('.pane-' + device + ' [data-link-highlight]')
  const dimensions = (device) => layer(device).evaluate((node) => {
    const { paddingTop, rowGap, minHeight } = getComputedStyle(node)
    return [paddingTop, rowGap, minHeight]
  })
  const paint = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  async function open() {
    await button('命令面板').click()
    const field = page.getByRole('combobox', { name: '搜索命令' })
    await field.fill('并排')
    await field.press('Enter')
    await dialog.locator('.pane-paper').nth(2).waitFor()
    await paint()
  }
  async function close() {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
  async function layout(width) {
    await page.setViewportSize({ width, height: 760 })
    await paint()
    assert.ok(await dialog.evaluate((root) => {
      const parts = [root, ...root.querySelectorAll('.compare-bar,.link-panel,.link-bar,.link-scroll,.link-table,.compare-stage,.pane-bar')]
      return parts.every((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1)
    }), '横向溢出：' + width)
    const bounds = await panel.boundingBox()
    const stage = await dialog.locator('.compare-stage').boundingBox()
    assert.ok(stage.y >= bounds.y + bounds.height - 1 && stage.height >= 200, '联动栏遮挡画布：' + width)
  }

  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('三端联动验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await button('进入设计器').click()
  await button('页面管理').click()
  await page.getByText('新增页面', { exact: true }).click()
  await page.getByLabel('页面名称', { exact: true }).fill('对照页')
  await button('确定').click()
  await button('首屏封面').click()
  const selected = page.locator('.design-sheet .yk-canvas-selected')
  const originalId = await selected.getAttribute('data-node-id')
  await open()
  await layout(1440)
  assert.equal(await dialog.locator('[data-link-highlight]').count(), 3)
  assert.match(await cell('padding', 'tablet').innerText(), /继承桌面/)
  assert.match(await cell('padding', 'mobile').innerText(), /本端覆盖/)
  assert.equal(await cell('gap', 'mobile').locator('.link-different').count(), 1)
  const desktop = ['48px', '20px', '420px']
  const mobile = ['22px', '14px', '340px']
  assert.deepEqual(await dimensions('tablet'), desktop)
  assert.deepEqual(await dimensions('mobile'), mobile)
  assert.ok(await button('同步所选').isDisabled())

  // 预览切页不改变设计器的写入页，回到原页时不能继续提交上次的勾选。
  await checkbox('padding').click()
  await button('平板预览页面').click()
  await page.getByText('首页', { exact: true }).last().click()
  await panel.getByText(/对照栏已切页/).waitFor()
  assert.equal(await panel.getByRole('checkbox').count(), 0)
  assert.equal(await layer('tablet').count(), 0)
  await button('平板预览页面').click()
  await page.getByText('对照页', { exact: true }).last().click()
  await layer('tablet').waitFor()
  assert.ok(await button('同步所选').isDisabled())

  await panel.getByText('取手机', { exact: true }).click()
  assert.equal(await target('桌面').getAttribute('aria-checked'), 'false')
  await checkbox('padding').press('Space')
  await checkbox('gap').click()
  await button('同步所选').click()
  await panel.getByText('已同步所选样式').waitFor()
  const partial = ['22px', '14px', '420px']
  assert.deepEqual(await dimensions('tablet'), partial)
  assert.deepEqual(await dimensions('mobile'), mobile)
  assert.deepEqual(await dimensions('desktop'), desktop)
  assert.ok(await button('同步所选').isDisabled())
  await close()
  assert.equal(await selected.getAttribute('data-node-id'), originalId)
  await button('撤销').click()
  await open()
  assert.deepEqual(await dimensions('tablet'), desktop)
  await close()
  await button('重做').click()
  await open()
  assert.deepEqual(await dimensions('tablet'), partial)

  // 跨端恢复同一字段，保留两端各自的间距和手机最小高度。
  await panel.getByText('恢复继承', { exact: true }).click()
  await checkbox('padding').click()
  await button('恢复所选').click()
  assert.deepEqual(await dimensions('tablet'), ['48px', '14px', '420px'])
  assert.deepEqual(await dimensions('mobile'), ['48px', '14px', '340px'])
  assert.match(await cell('padding', 'mobile').innerText(), /继承桌面/)
  for (const width of [1025, 768, 390, 320]) await layout(width)
  await button('对照手机').tap()
  await target('平板').tap()
  await checkbox('gap').tap()
  await button('恢复所选').tap()
  assert.deepEqual(await dimensions('mobile'), ['48px', '20px', '340px'])
  await button('对照平板').tap()
  assert.deepEqual(await dimensions('tablet'), ['48px', '14px', '420px'])
  await button('三端联动').tap()
  assert.equal(await dialog.locator('[data-link-highlight]').count(), 0)
  await button('三端联动').tap()
  await layer('tablet').waitFor()
  await layout(1440)
  await close()
  await button('锁定当前层').click()
  await open()
  await panel.getByText(/锁定图层/).waitFor()
  assert.equal(await panel.getByRole('checkbox').count(), 0)
  await close()
  assert.deepEqual(errors, [])
  console.log('三端联动通过：差异、来源、跨端同步与恢复、未选覆盖、撤销重做、切页、锁定、键盘与窄屏。')
} finally {
  await browser.close()
}
