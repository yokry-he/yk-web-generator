import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, reducedMotion: 'reduce' })
await context.route('**/*', (route) => {
  const url = new URL(route.request().url())
  return url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort()
})
const page = await context.newPage()
page.setDefaultTimeout(6000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const button = (name) => page.getByRole('button', { name, exact: true })
const heading = page.locator('.design-sheet .yk-canvas-heading')
const section = page.locator('.design-sheet .yk-canvas-section').first()
const tools = page.getByRole('group', { name: '画布快捷操作' })
const offset = () => heading.evaluateAll((els) => els.map((el) => [el.style.left, el.style.top]))
async function drag(copy, cancel = false) {
  const box = await heading.first().boundingBox()
  await page.mouse.move(box.x + 37, box.y + 6)
  if (copy) await page.keyboard.down('Alt')
  await page.mouse.down()
  if (!copy) await page.keyboard.down('Alt')
  await page.mouse.move(box.x + 77, box.y + 26, { steps: 5 })
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.keyboard.up('Alt')
}

try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('选区副本')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await button('进入设计器').click()
  await button('首屏封面').click()
  await section.dblclick({ position: { x: 18, y: 14 } })
  assert.equal(await section.locator(':scope > .yk-canvas-selected').count(), 1)
  await button('选中上一级').click()
  await page.getByLabel('自由布局', { exact: true }).click()
  await heading.click({ position: { x: 37, y: 6 } })
  await tools.waitFor()
  const before = await offset()
  await drag(true, true)
  assert.deepEqual(await offset(), before)
  await drag(false)
  assert.equal(await heading.count(), 1)
  assert.equal((await offset())[0][1], '84px')
  await button('撤销').click()
  await drag(true)
  assert.equal(await heading.count(), 2)
  assert.deepEqual((await offset())[0], before[0])
  await page.keyboard.press('Control+d')
  assert.deepEqual((await offset()).map((p) => p[1]), ['64px', '84px', '104px'])
  await page.keyboard.press('Control+z')
  assert.equal(await heading.count(), 2)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await offset(), before)
  await heading.click({ modifiers: ['Alt'], position: { x: 37, y: 6 } })
  assert.equal(await section.getAttribute('aria-current'), 'true')
  for (const width of [1440, 360, 320]) {
    await page.setViewportSize({ width, height: 740 })
    await tools.waitFor()
    const bounds = await tools.evaluate(async (bar) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const r = bar.getBoundingClientRect()
      return { left: r.left, right: r.right, bottom: r.bottom, scroll: document.documentElement.scrollWidth }
    })
    assert.ok(bounds.left >= 0 && bounds.right <= width && bounds.bottom <= 740 && bounds.scroll <= width,
      JSON.stringify({ width, bounds }))
  }
  assert.deepEqual(errors, [])
  console.log('画布副本、连续偏移、取消、撤销、穿透与窄屏工具条验证通过')
} finally {
  await browser.close()
}
