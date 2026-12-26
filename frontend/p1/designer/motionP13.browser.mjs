// 只在独立演示页验证已集成的多选入口，禁止访问业务接口。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
    reducedMotion: 'no-preference', serviceWorkers: 'block' })
  context.setDefaultTimeout(7000)
  const errors = []

  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://localhost:5182' || url.pathname.startsWith('/api/')) {
      errors.push('出现非演示请求')
      return route.abort()
    }
    return route.continue()
  })
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const tracks = page.locator('.motion-track')
  const drag = async (target, dx, dy, cancel = false) => {
    await target.hover()
    const { x, y, width, height } = await target.boundingBox()
    await page.mouse.down()
    await page.mouse.move(x + width / 2 + dx, y + height / 2 + dy, { steps: 5 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  const fit = async () => {
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(
      '.motion-timeline,.motion-track,.motion-grid,.stagger-panel,.stagger-body,.stagger-row',
    )].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)), [])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await click('进入设计器')
  const sheet = page.locator('.design-sheet')
  const heading = sheet.locator('.yk-canvas-heading').first()
  await heading.evaluate(el => el.click())
  await click('动效与时间轴')
  await click('添加动效片段')
  await click('添加动效片段')
  await fit()
  const total = () => page.locator('.motion-ruler').getAttribute('aria-valuemax')
  await page.getByLabel('拖动网格').click()
  await page.getByText('50 ms', { exact: true }).click()
  await tracks.last().press('ArrowRight')
  assert.equal(await total(), '850')
  await click('撤销')
  const peak = page.locator('.motion-peak')
  await drag(peak, 18, 0, true)
  assert.equal(await total(), '800')
  await drag(peak, 18, 0)
  assert.ok(+await total() > 800 && +await total() % 100 === 0)
  await click('撤销')
  assert.equal(await total(), '800')
  await drag(page.locator('.motion-sort').first(), 0, 35)
  assert.match(await tracks.last().innerText(), /上移/)
  assert.equal(await tracks.last().getAttribute('aria-pressed'), 'true')
  await tracks.last().press('Alt+ArrowUp')
  assert.match(await tracks.first().innerText(), /上移/)
  await page.setViewportSize({ width: 360, height: 780 })
  await click('属性面板')
  await click('动效与时间轴')
  await tracks.last().waitFor()
  await fit()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await sheet.locator('.yk-canvas-button').first().evaluate(el =>
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })))
  await click('错峰入场')
  await page.locator('.stagger-row').last().waitFor()
  await fit()
  assert.equal(await page.locator('.stagger-row').count(), 2)
  await click('试播错峰入场')
  assert.equal(await sheet.locator('.yk-canvas-node').evaluateAll(els =>
    els.filter(el => el.getAnimations().some(a => a.effect.getTiming().fill === 'backwards')).length), 2)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.stagger-note').filter({ hasText: '减少动态效果' }).waitFor()
  assert.ok(await button('试播错峰入场').isDisabled())
  await click('应用错峰')
  await button('已与当前编排一致').waitFor()
  await click('撤销')
  await button('应用错峰').waitFor()
  await click('重做')
  await button('已与当前编排一致').waitFor()
  await page.setViewportSize({ width: 360, height: 780 })
  await click('属性面板')
  await click('错峰入场')
  await page.locator('.stagger-row').last().waitFor()
  await fit()
  assert.deepEqual(errors, [])
  console.log('通过：网格、取消、拖排、键盘、错峰试播、减少动效、撤销重做、1440/360。')
} finally {
  await browser.close()
}
