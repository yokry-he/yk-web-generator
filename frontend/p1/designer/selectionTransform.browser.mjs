// 本机演示专项：挂起按需加载的手柄，确保刚框选完就能取消拖动、再次移动并撤销。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
context.setDefaultTimeout(6000)
const gate = Promise.withResolvers()
let pending = false
const errors = []
await context.route('**/*', async route => {
  const url = new URL(route.request().url())
  if (url.origin !== 'http://localhost:5182' || url.pathname.startsWith('/api/')) return route.abort()
  if (url.pathname.endsWith('/SelectionHandles.vue') && !url.searchParams.has('type')) {
    pending = true
    await gate.promise
  }
  await route.continue()
})
const page = await context.newPage()
page.on('pageerror', e => errors.push(e.message))
const button = name => page.getByRole('button', { name, exact: true })
const click = name => button(name).click()
const sheet = page.locator('.design-sheet')
const title = sheet.locator('.yk-canvas-heading').first()
const outline = page.locator('.pick-box')
async function drag(x, y, dx, dy, cancel = false) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 5 })
  await outline.waitFor()
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
  await outline.waitFor({ state: 'detached' })
}
try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('多选加载时序验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await click('首屏封面')
  await title.click()
  await click('选中父层 首屏封面')
  await page.getByLabel('自由布局', { exact: true }).click()
  await click('多选图层')
  const origin = await sheet.locator('.yk-canvas-section').first().boundingBox()
  await drag(origin.x + 18, origin.y + 36, 200, 122)
  const selected = sheet.locator('.yk-canvas-selected,.yk-canvas-additional')
  await page.locator('.design-path').filter({ hasText: '已选 2 层' }).waitFor()
  await page.keyboard.press('Shift+ArrowDown')
  await click('撤销')
  await click('多选图层')
  const before = await title.boundingBox()
  await drag(before.x + 20, before.y + 12, 24, 16, true)
  assert.deepEqual(await title.boundingBox(), before)
  await drag(before.x + 20, before.y + 12, 24, 16)
  assert.equal((await title.boundingBox()).y, before.y + 16)
  await click('撤销')
  await button('组合图层').waitFor()
  assert.deepEqual(await title.boundingBox(), before)
  assert.equal(await selected.count(), 2)
  assert.ok(pending, '应在手柄请求尚未完成时验证移动')
  assert.equal(await page.locator('.selection-handle').count(), 0)
  gate.resolve()
  const grip = page.locator('.selection-resize')
  await grip.waitFor()
  const bounds = page.locator('.selection-bounds')
  const initial = await bounds.boundingBox()
  await grip.press('Shift+ArrowLeft')
  await page.waitForFunction(w => Math.abs(document.querySelector('.selection-bounds').getBoundingClientRect().width - w) < 1,
    initial.width - 10)
  await click('撤销')
  await page.setViewportSize({ width: 360, height: 740 })
  await page.locator('.design-right').waitFor({ state: 'hidden' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log('多选通过：挂起手柄加载、取消和重拖、撤销保留选区、键盘缩放、窄屏。')
} finally {
  gate.resolve()
  await browser.close()
}
