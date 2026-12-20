// 仅在演示站的临时上下文中写入，禁用业务 API，关闭时丢弃全部本机数据。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const desktop = { width: 1440, height: 920 }
const context = await browser.newContext({ viewport: desktop, reducedMotion: 'reduce' })
context.setDefaultTimeout(8000)
const errors = []
context.on('page', (tab) => tab.on('pageerror', (error) => errors.push(error.message)))
await context.route('**/api/**', (route) => {
  errors.push('演示不应发起业务请求')
  return route.abort()
})
const page = await context.newPage()
const button = (name) => page.getByRole('button', { name, exact: true })
const field = (name) => page.getByLabel(name, { exact: true })
const click = (name) => button(name).click()
const input = async (name, value) => {
  await field(name).fill(String(value))
  await field(name).press('Enter')
}
const select = async (name, option) => {
  await page.locator('.inspector-panel [aria-label="' + name + '"]').click()
  // 另一个轴可能已显示同名值；只点击属性栏外的浮层选项。
  await page.getByText(option, { exact: true }).and(page.locator(':not(.inspector-panel *)')).filter({ visible: true }).click()
}
const grid = page.locator('.design-sheet .yk-canvas-surface > .yk-canvas-section')
const cell = grid.locator(':scope > .yk-canvas-section').first()
const size = async () => cell.evaluate((el) => [el.offsetWidth, el.offsetHeight])
async function checkMobileGrid(paperWidth) {
  // 视口 resize 先于画布尺寸观察器。只等待纸张宽度就绪，再同帧读取网格和子项，不轮询待验结果。
  await page.waitForFunction((width) => document.querySelector('.design-sheet.sheet-mobile')?.clientWidth === width, paperWidth)
  const { parentWidth, dimensions } = await cell.evaluate((el) => ({
    parentWidth: el.parentElement.clientWidth,
    dimensions: [el.offsetWidth, el.offsetHeight],
  }))
  assert.equal(parentWidth, paperWidth)
  // 移动端预设：两侧各 18px 内边距，子项另有 12px 和 16px 外边距。
  assert.deepEqual(dimensions, [parentWidth - 2 * 18 - 12 - 16, 270])
}
const checkPanel = async () => {
  assert.deepEqual(await page.locator('.inspector-panel').evaluate((el) => {
    const overflow = [...el.querySelectorAll('.inspector-row, .placement-choice, .placement-field')]
      .filter((row) => row.scrollWidth > row.clientWidth + 1).map((row) => row.className)
    if (document.documentElement.scrollWidth > innerWidth) overflow.push('页面')
    return overflow
  }), [])
}
try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await field('项目名称').fill('响应式轨道验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await click('三栏优势')
  await input('第1列比例', 2)
  await checkPanel()
  const widths = await grid.evaluate((el) => [...el.children].map((item) => item.offsetWidth))
  assert.ok(Math.abs(widths[0] - 2 * widths[1]) <= 1 && widths[1] === widths[2])
  await select('高度模式', '固定像素')
  await input('固定高度', 1400)
  await cell.click({ position: { x: 14, y: 14 } })
  await select('宽度模式', '固定像素')
  await input('固定宽度', 256)
  await select('高度模式', '固定像素')
  await input('固定高度', 300)
  await input('左外边距', 12)
  await input('右外边距', 16)
  assert.deepEqual(await size(), [256, 300])
  await checkPanel()
  const title = cell.locator('.yk-canvas-heading')
  await title.click()
  await select('宽度模式', '适应内容')
  const hug = await title.evaluate((el) => el.offsetWidth)
  await select('宽度模式', '填充')
  assert.ok(hug > 0 && hug < await title.evaluate((el) => el.offsetWidth))
  await select('高度模式', '填充')
  const occupied = await cell.evaluate((el) => {
    const css = getComputedStyle(el)
    return [...el.children].reduce((sum, item) => sum + item.offsetHeight, 0)
      + parseFloat(css.rowGap) * (el.children.length - 1) + parseFloat(css.paddingTop) + parseFloat(css.paddingBottom)
  })
  assert.ok(Math.abs(occupied - 300) <= 1, '纵向填充应只占用剩余空间')
  await cell.click({ position: { x: 14, y: 14 } })
  await select('宽度模式', '填充')
  assert.ok(Math.abs((await size())[0] - (widths[0] - 28)) <= 1)
  await select('定位', '滚动吸顶')
  await input('吸顶偏移', 12)
  await click('平板端')
  await input('左外边距', 0)
  await select('宽度模式', '固定像素')
  assert.equal((await size())[0], 256)
  await click('恢复继承：宽度模式')
  assert.equal(await cell.getAttribute('data-width-mode'), 'fill')
  await click('恢复继承：左外边距')
  assert.equal(await field('左外边距').inputValue(), '12')
  assert.ok(await field('左外边距').evaluate((el) => document.activeElement === el))
  await click('移动端')
  await page.setViewportSize({ width: 360, height: 740 })
  await click('属性面板')
  await input('固定高度', 270)
  await checkPanel()
  await page.keyboard.press('Escape')
  await field('固定高度').waitFor({ state: 'hidden' })
  await checkMobileGrid(360 - 2 * 12)
  await page.setViewportSize(desktop)
  await checkMobileGrid(390)
  await click('桌面端')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await click('预览')
  const pending = context.waitForEvent('page')
  await page.getByRole('link', { name: '独立预览' }).click()
  const tab = await pending
  const item = tab.locator('.project-preview .yk-canvas-section > .yk-canvas-section').first()
  await item.waitFor()
  await tab.evaluate(() => window.scrollTo({ top: 240, behavior: 'instant' }))
  assert.equal(Math.round((await item.boundingBox()).y), 12)
  await tab.setViewportSize({ width: 360, height: 740 })
  await tab.waitForFunction(() => document.querySelector('.yk-canvas-section')?.dataset.columns === '1')
  assert.equal((await item.boundingBox()).height, 270)
  assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log('响应式布局验收通过：比例、固定、适应内容、填充、外边距、恢复、窄屏和吸顶。')
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(-450))
  throw error
} finally {
  await browser.close()
}
