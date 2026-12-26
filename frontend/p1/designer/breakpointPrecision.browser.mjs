import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  const errors = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('非演示请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  page.on('pageerror', error => errors.push(error.message))
  const dialog = page.getByRole('dialog', { name: '多断点对照预览' })
  const button = name => page.getByRole('button', { name, exact: true })
  const layers = dialog.locator('[data-link-highlight]')
  const values = () => layers.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).paddingTop))
  async function input(name, value) {
    const field = dialog.getByLabel(name, { exact: true })
    await field.fill(value)
    await field.press('Enter')
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await button('进入设计器').click()
  await page.locator('.design-sheet .yk-canvas-section').filter({ has: page.locator('.yk-canvas-heading') })
    .first().evaluate(el => el.click())
  await button('命令面板').click()
  const search = page.getByRole('combobox', { name: '搜索命令' })
  await search.fill('并排')
  await search.press('Enter')
  await layers.nth(2).waitFor()
  const before = ['22px', '44px', '44px']
  assert.deepEqual(await values(), before)
  await button('精细编辑').click()
  await input('手机内边距', '16')
  assert.deepEqual(await values(), ['16px', '16px', '44px'])
  await button('查看原稿').click()
  assert.deepEqual(await values(), before)
  await button('查看修改预览').click()
  await dialog.getByRole('checkbox', { name: '同步输入' }).press('Space')
  await input('平板内边距', '30')
  const after = ['16px', '30px', '44px']
  assert.deepEqual(await values(), after)
  await button('应用样式').click()
  await dialog.getByText('已应用精细样式').waitFor()
  assert.deepEqual(await values(), after)
  await button('撤销项目编辑').click()
  assert.deepEqual(await values(), before)
  assert.ok(await button('撤销项目编辑').isDisabled())
  await button('重做项目编辑').click()
  assert.deepEqual(await values(), after)
  await button('恢复手机内边距继承').click()
  assert.deepEqual(await values(), ['44px', '30px', '44px'])
  await dialog.locator('[aria-label="目标桌面"]').click()
  await input('桌面内边距', '36')
  assert.deepEqual(await values(), ['36px', '30px', '36px'])
  for (const width of [1440, 1025, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const overflow = await dialog.evaluate(root => [root, ...root.querySelectorAll(
      '.link-panel,.link-bar,.link-actions,.precision-scroll,.precision-row,.precision-cell,.compare-bar,.compare-stage',
    )].filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
      .map(el => el.className))
    assert.deepEqual(overflow, [], '横向溢出 ' + width + '：' + overflow.join(','))
    assert.ok((await dialog.locator('.precision-scroll').boundingBox()).height > 70)
  }
  await button('清空精细试算').click()
  assert.ok(await button('应用样式').isDisabled())
  await button('返回同步').click()
  await button('自动适配').click()
  await dialog.getByText(/按预览宽度估算/).first().waitFor()
  await button('关闭对照预览').click()
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('精细编辑通过：同步、分端、原稿、恢复、撤销重做、适配、320–1440px 布局。')
} finally {
  await browser.close()
}
