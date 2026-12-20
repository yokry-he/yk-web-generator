// 只在本机演示的临时上下文创建项目；不访问账号或业务服务。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const desktop = { width: 1440, height: 920 }
const context = await browser.newContext({ viewport: desktop, reducedMotion: 'reduce' })
context.setDefaultTimeout(8000)
const errors = []
await context.route('**/api/**', (route) => {
  errors.push('演示触发业务请求')
  return route.abort()
})
const page = await context.newPage()
page.on('pageerror', (error) => errors.push(error.message))
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const field = (name) => page.getByLabel(name, { exact: true })
const input = async (name, value) => {
  const control = page.getByRole('textbox', { name, exact: true })
  await control.fill(String(value))
  await control.press('Enter')
}
const layers = page.locator('.design-sheet .yk-canvas-section > [data-node-id]')
const boxes = () => layers.evaluateAll((items) => items.map((el) => ({
  x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight, mode: el.dataset.widthMode,
})))
const close = (a, b) => assert.ok(Math.abs(a - b) <= 1, a + ' 应接近 ' + b)
try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await field('项目名称').fill('试排')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await click('首屏封面')
  await input('最小高度', 820)
  await field('自由布局').click()
  const ids = await layers.evaluateAll((items) => items.map((el) => el.dataset.nodeId))
  const row = (i) => page.locator('[data-layer-id="' + ids[i] + '"]')
  for (const [i, x, y, mode] of [[0, 12, 12, '适应内容'], [1, 260, 150, '固定像素'], [2, 575, 570]]) {
    await row(i).click()
    await input('自由位置 X', x)
    await input('自由位置 Y', y)
    if (mode) {
      await page.locator('.inspector-panel [aria-label="宽度模式"]').click()
      await page.getByText(mode, { exact: true }).filter({ visible: true }).click()
    }
    if (i === 1) await input('固定宽度', 174)
    if (i === 2) await input('宽度', 14)
  }
  const original = await boxes()
  await click('平板端')
  await row(0).click({ modifiers: ['Shift'] })
  await row(1).click({ modifiers: ['Shift'] })
  const before = await boxes()
  await button('同宽').press('Enter')
  const equal = await boxes()
  assert.deepEqual(equal.map((item) => item.mode), ['fixed', 'fixed', undefined])
  for (const item of equal) close(item.width, 174)
  await click('水平等距分布')
  await click('垂直等距分布')
  const [a, b, c] = await boxes()
  close(b.x - a.x - a.width, c.x - b.x - b.width)
  close(b.y - a.y - a.height, c.y - b.y - b.height)
  await click('顶部对齐')
  assert.deepEqual((await boxes()).map(({ y }) => y), [12, 12, 12])
  await page.setViewportSize({ width: 360, height: 740 })
  await click('属性面板')
  const panel = page.locator('.arrange-panel')
  await panel.waitFor()
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth))
  await click('左对齐')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await page.setViewportSize(desktop)
  assert.deepEqual((await boxes()).map(({ x }) => x), [12, 12, 12])
  for (let i = 0; i < 5; i++) await click('撤销')
  assert.deepEqual(await boxes(), before)
  await click('重做')
  assert.deepEqual(await boxes(), equal)
  await click('桌面端')
  assert.deepEqual(await boxes(), original)
  assert.deepEqual(errors, [])
  console.log('多选验收通过：自由布局、混合模式同宽、两轴等距、窄屏对齐、撤销重做和断点隔离。')
} catch (error) {
  console.error(errors)
  throw error
} finally {
  await browser.close()
}
