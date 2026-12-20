import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 870 }, reducedMotion: 'reduce' })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const panel = page.locator('.inspector-panel')
  const input = (name) => panel.locator('input[aria-label="' + name + '"]')
  const layer = page.locator('.design-sheet .yk-canvas-button').first()
  async function set(name, value) {
    await input(name).fill(value)
    await input(name).press('Enter')
  }
  async function expand(name) {
    if (await button(name).getAttribute('aria-expanded') === 'false') await button(name).press('Enter')
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await button('进入设计器').click()
  await layer.click()
  await expand('独立边框')
  await set('上边框宽度', '3')
  await button('左边框').press('Enter')
  await set('左边框宽度', '12')
  await button('左边框线型：虚线').click()
  await set('左边框色十六进制值', '#aabbcc')
  assert.deepEqual(await layer.evaluate((el) => {
    const css = getComputedStyle(el)
    return [css.borderLeftWidth, css.borderLeftColor, css.borderLeftStyle, css.borderTopWidth]
  }), ['12px', 'rgb(170, 187, 204)', 'dashed', '3px'])
  await button('撤销').click()
  assert.notEqual(await input('左边框色十六进制值').inputValue(), '#aabbcc')
  await button('重做').click()
  await expand('多层阴影')
  await button('添加内阴影').click()
  await button('复制阴影').click()
  await page.getByRole('switch', { name: '内阴影', exact: true }).click()
  await expand('图层滤镜')
  await set('亮度', '106.5')
  await set('色相旋转', '-32.5')
  await button('预览').click()
  const hit = layer.locator('.yk-canvas-link')
  await hit.waitFor()
  const style = await layer.evaluate((el) => [getComputedStyle(el).filter, getComputedStyle(el).boxShadow])
  assert.match(style[0], /brightness\(1.065\).*hue-rotate\(-32.5deg\)/)
  assert.equal(style[1].match(/inset/g)?.length, 1)
  const outer = await layer.boundingBox()
  const inner = await hit.boundingBox()
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(outer[key] - inner[key]) < 1, JSON.stringify({ outer, inner }))
  }
  await button('退出预览').click()
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    if (width < 1200) {
      await page.locator('.design-right').waitFor({ state: 'hidden' })
      await button('属性面板').click()
    }
    await expand('独立边框')
    await expand('多层阴影')
    await expand('图层滤镜')
    await panel.locator('.edge-panel').waitFor()
    await button('左边框').press('Enter')
    assert.equal(await input('左边框宽度').inputValue(), '12')
    const overflow = await panel.evaluate((root) => [...root.querySelectorAll(
      '.edge-panel,.edge-choices,.edge-row,.appearance-fields,.shadow-add,.shadow-line,.shadow-tools',
    )].filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
      .map((el) => el.className))
    assert.deepEqual(overflow, [], width + 'px 面板横向溢出')
    if (width < 1200) {
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }
  }
  assert.deepEqual(errors, [])
  console.log('边框与效果：桌面和窄屏、键盘、阴影、滤镜、撤销与按钮命中区域通过。')
} finally {
  await browser.close()
}
