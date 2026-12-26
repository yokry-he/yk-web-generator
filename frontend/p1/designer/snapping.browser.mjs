// 复用山野首页的三个真实图层。独立演示上下文关闭后丢弃全部编辑。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(8000)
  const errors = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('演示触发外站或业务请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const text = name => page.getByText(name, { exact: true })
  const sheet = page.locator('.design-sheet')
  const hero = sheet.locator('.yk-canvas-section').filter({ has: page.locator('.yk-canvas-heading') }).first()
  const layers = hero.locator(':scope > [data-node-id]')
  const select = i => layers.nth(i).evaluate(el => el.click())
  const grip = sheet.locator('.transform-move')
  const readout = sheet.locator('.transform-readout')
  const equal = sheet.locator('.smart-gap-equal')
  const close = (a, b) => assert.ok(Math.abs(a - b) < 0.25, a + ' 应接近 ' + b)
  async function input(name, value) {
    const field = page.locator('input[aria-label="' + name + '"]')
    await field.fill(String(value))
    await field.press('Enter')
  }
  async function drag(dx, dy = 0) {
    await grip.hover()
    const rect = await grip.boundingBox()
    const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 4 })
    await readout.waitFor()
  }
  async function cancel() {
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await readout.waitFor({ state: 'detached' })
    assert.equal(await sheet.locator('.smart-gap-marks').count(), 0)
  }
  async function checkLabels(labels, expected) {
    await labels.nth(1).waitFor()
    assert.deepEqual(await labels.allTextContents(), expected)
    const boxes = await labels.evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()))
    const [a, b] = boxes
    for (const box of boxes) {
      close(box.height, 18)
      assert.ok(box.left >= 0 && box.right <= page.viewportSize().width)
    }
    assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)
  }

  await page.goto('http://localhost:5182/p1/')
  await text('山野建筑事务所').first().click()
  await button('进入设计器').click()
  await hero.evaluate(el => el.click())
  await page.getByLabel('自由布局', { exact: true }).click()
  for (const [i, x] of [40, 158, 336].entries()) {
    await select(i)
    await button('固定当前').click()
    await input('固定宽度', 96)
    await input('固定高度', 88)
    await input('自由位置 X', x)
    await input('自由位置 Y', 120)
  }
  await select(1)
  await drag(128, 120)
  await readout.filter({ hasText: '画布 X 288' }).waitFor()
  assert.match(await readout.innerText(), /纵距 32 px/)
  const guide = await sheet.locator('.transform-guide-x').boundingBox()
  close(guide.x + guide.width / 2, (await layers.nth(2).boundingBox()).x)
  await cancel()

  for (const [width, zoom] of [[1440, 125], [390, 75]]) {
    await button('画布缩放').click()
    await text(zoom + '%').click()
    await page.waitForFunction(z => Number(getComputedStyle(document.querySelector('.design-sheet')).zoom) === z / 100, zoom)
    await page.setViewportSize({ width, height: 800 })
    if (width < 400) await page.locator('.design-right').waitFor({ state: 'hidden' })
    const before = await layers.nth(1).boundingBox()
    await drag(Math.round(27 * zoom / 100))
    await checkLabels(equal.locator('.smart-gap-label'), ['52', '52'])
    close((await equal.first().boundingBox()).width, 52 * zoom / 100)
    close((await sheet.locator('.smart-gap-rail').boundingBox()).width, 96 * zoom / 100)
    await page.keyboard.down('Alt')
    await equal.first().waitFor({ state: 'detached' })
    await page.keyboard.up('Alt')
    await equal.first().waitFor()
    if (width === 1440) {
      await page.mouse.up()
      await readout.waitFor({ state: 'detached' })
      close((await layers.nth(1).boundingBox()).x, before.x + 30 * zoom / 100)
      await button('撤销').click()
    } else await cancel()
    close((await layers.nth(1).boundingBox()).x, before.x)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }

  await button('画布设置').click()
  await button('距离测量').click()
  const pad = sheet.locator('.measure-pad')
  await pad.waitFor()
  await page.mouse.move(250, 470)
  await page.mouse.down()
  await page.mouse.move(160, 350, { steps: 6 })
  await page.locator('.measure-status').filter({ hasText: '距离 200 px' }).waitFor()
  await checkLabels(pad.locator('.measure-axis .smart-gap-label'), ['120', '160'])
  await page.mouse.up()
  await page.keyboard.press('Escape')
  await pad.waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('山野首页通过：跨排中点对齐、等距标注、Alt、撤销、取消、125% 和 75% 缩放、390px 逆向测距。')
} finally {
  await browser.close()
}
