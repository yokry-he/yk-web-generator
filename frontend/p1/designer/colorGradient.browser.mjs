// 只在全新演示上下文操作，使用内存剪贴板，不接触系统剪贴板或账号数据。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const errors = []
  await context.route('**/api/**', (route) => {
    errors.push('演示站请求了业务接口')
    return route.abort()
  })
  await context.addInitScript(() => {
    let text = ''
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value) => { text = value }, readText: async () => text },
    })
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(8000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const panel = page.locator('.inspector-panel')
  const hex = (label) => panel.locator('input[aria-label="' + label + '十六进制值"]')
  const direction = panel.locator('.gradient-surface')
  const tools = page.locator('.color-tools')
  async function expand() {
    if (await button('渐变细节').getAttribute('aria-expanded') === 'false') await button('渐变细节').click()
    await direction.scrollIntoViewIfNeeded()
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await button('进入设计器').click()
  await hex('背景色').fill('112233')
  await hex('渐变终色').fill('#abcdef')
  await expand()
  const bounds = await direction.boundingBox()
  const middle = bounds.y + bounds.height / 2
  await page.mouse.move(bounds.x + 20, middle)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width - 20, middle, { steps: 8 })
  await page.mouse.up()
  assert.equal(await direction.getAttribute('aria-valuenow'), '90')
  await direction.press('ArrowRight')
  assert.equal(await direction.getAttribute('aria-valuenow'), '91')
  await button('交换起止色').click()
  assert.equal(await hex('背景色').inputValue(), '#abcdef')
  assert.equal(await hex('渐变终色').inputValue(), '#112233')
  await button('撤销').click()
  assert.equal(await hex('背景色').inputValue(), '#112233')
  assert.equal(await hex('渐变终色').inputValue(), '#abcdef')
  await button('背景色颜色工具').click()
  await button('收藏当前颜色').click()
  await button('复制色值').click()
  await tools.getByText('已复制色值').waitFor()
  await button('关闭颜色工具').click()
  await button('渐变中间色颜色工具').click()
  await button('粘贴色值').click()
  assert.equal(await hex('渐变中间色').inputValue(), '#112233')
  await button('渐变类型：线性').click()
  await page.getByRole('option', { name: '径向', exact: true }).click()
  await direction.click({ position: { x: 30, y: 24 } })
  assert.equal(await panel.locator('input[aria-label="渐变中心 Y"]').inputValue(), '25')
  await button('渐变居中').click()
  assert.equal(await panel.locator('input[aria-label="渐变中心 Y"]').inputValue(), '50')
  await button('渐变类型：径向').click()
  await page.getByRole('option', { name: '线性', exact: true }).click()

  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    if (width < 1200) {
      await page.locator('.design-right').waitFor({ state: 'hidden' })
      await button('属性面板').click()
    }
    await panel.waitFor()
    await expand()
    const trigger = button('渐变中间色颜色工具')
    await trigger.press('Enter')
    await button('收藏颜色 #112233').waitFor()
    await page.waitForFunction(() => document.querySelector('.color-tools')?.contains(document.activeElement))
    await page.keyboard.press('Tab')
    assert.ok(await tools.evaluate((root) => root.contains(document.activeElement)))
    const overflow = await page.evaluate(() => {
      const fields = document.querySelectorAll('.inspector-panel, .inspector-color, .gradient-editor, .gradient-tools, .color-tools, .color-chips')
      return [...fields].filter((el) => {
        const rect = el.getBoundingClientRect()
        return el.scrollWidth > el.clientWidth + 1 || rect.left < -1 || rect.right > innerWidth + 1
      }).map((el) => el.className)
    })
    assert.deepEqual(overflow, [], width + 'px 色板或渐变横向溢出')
    await page.keyboard.press('Escape')
    await tools.waitFor({ state: 'hidden' })
    assert.ok(await trigger.evaluate((el) => document.activeElement === el))
    if (width < 1200) {
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }
  }
  assert.deepEqual(errors, [])
  console.log('色板、剪贴板、渐变直调、撤销、键盘焦点与四档宽度通过。')
} finally {
  await browser.close()
}
