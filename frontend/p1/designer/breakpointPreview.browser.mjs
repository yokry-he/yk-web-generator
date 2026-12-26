// 仅在本机演示的独立上下文中验收，禁止访问业务 API。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 760 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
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
const dialog = page.getByRole('dialog', { name: '多断点对照预览' })
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
const pane = (device) => dialog.locator('.pane-' + device)
const mobile = pane('mobile')
const desktop = pane('desktop')
const cards = dialog.locator('.pane-paper')
const waitLayout = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))

async function open() {
  await button('命令面板').click()
  const field = page.getByRole('combobox', { name: '搜索命令' })
  await field.fill('并排')
  await field.press('Enter')
  await cards.nth(2).waitFor()
  await waitLayout()
}
async function menu(trigger, option) {
  await button(trigger, dialog).click()
  await page.getByText(option, { exact: true }).last().click()
  await waitLayout()
}
async function dimensions(widths, fit = true) {
  await waitLayout()
  const sizes = await cards.evaluateAll((papers) => papers.map((paper) => {
    const box = paper.parentElement
    const surface = paper.querySelector('.yk-canvas-surface')
    const heading = paper.querySelector('.yk-canvas-heading')
    return {
      width: surface.offsetWidth,
      rendered: surface.getBoundingClientRect().width,
      sheet: paper.offsetWidth,
      zoom: Number(getComputedStyle(paper).zoom),
      font: heading && getComputedStyle(heading).fontSize,
      overflow: box.scrollWidth - box.clientWidth,
    }
  }))
  assert.deepEqual(sizes.map((item) => item.width), widths)
  for (const item of sizes) {
    assert.equal(item.sheet, item.width)
    assert.ok(Math.abs(item.rendered - item.width * item.zoom) < 1)
    if (item.font) assert.equal(item.font, item.width <= 700 ? '28px' : '44px')
    if (fit) assert.ok(item.overflow <= 1, '适宽时不应横向溢出')
  }
  assert.ok(await dialog.evaluate((el) => [el, ...el.querySelectorAll('.compare-bar,.pane-bar,.compare-stage')]
    .every((region) => region.scrollWidth <= region.clientWidth + 1 && region.getBoundingClientRect().right <= innerWidth + 1)))
}
async function resize(width) {
  await page.setViewportSize({ width, height: 720 })
  await waitLayout()
}
async function original() {
  return page.evaluate(() => ({
    route: location.href,
    selected: document.querySelector('.design-sheet .yk-canvas-selected')?.dataset.nodeId,
    paper: document.querySelector('.design-sheet')?.getAttribute('style'),
    scroll: document.querySelector('.design-viewport')?.scrollTop,
    undo: document.querySelector('[aria-label="撤销"]')?.disabled,
  }))
}

try {
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await button('进入设计器').click()
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  assert.equal(await page.locator('.compare-pane').count(), 0)
  const before = await original()
  const saved = await page.evaluateHandle(() => localStorage.getItem('yk-p1-design-v1'))
  await open()
  await dimensions([390, 768, 1440])
  const widths = page.getByRole('dialog', { name: '预览宽度组合' })
  await button('预览宽度组合').press('Enter')
  await button('手机边界', widths).click()
  const input = widths.getByLabel('手机自定义宽度', { exact: true })
  assert.equal(await input.inputValue(), '700')
  await input.fill('701')
  await input.press('Tab')
  assert.ok(await button('应用组合', widths).isDisabled())
  await input.fill('412')
  await input.press('Tab')
  await button('应用组合', widths).click()
  await widths.waitFor({ state: 'detached' })
  await dimensions([412, 701, 1440])
  await button('关闭对照预览').click()
  await dialog.waitFor({ state: 'detached' })
  await open()
  await dimensions([412, 701, 1440])
  await button('同步切页与滚动').click()
  await menu('对照缩放', '125%')
  await mobile.locator('.pane-scroll').evaluate((el) => el.scrollTo(0, (el.scrollHeight - el.clientHeight) / 2))
  await page.waitForFunction(() => [...document.querySelectorAll('.pane-scroll')].every((el) =>
    Math.abs(el.scrollTop / (el.scrollHeight - el.clientHeight) - 0.5) < 0.01))
  await menu('平板预览页面', '预约日历')
  await desktop.locator('.booking-form').waitFor()
  assert.equal(await dialog.locator('.booking-form').count(), 3)
  await button('定位选区').press('Enter')
  await dialog.locator('[data-link-highlight]').nth(2).waitFor()
  await waitLayout()
  assert.equal(await dialog.locator('.booking-form').count(), 0)
  assert.ok(await dialog.locator('[data-link-highlight]').evaluateAll((layers) => layers.every((layer) => {
    const view = layer.closest('.pane-scroll').getBoundingClientRect()
    const bounds = layer.getBoundingClientRect()
    return bounds.bottom > view.top && bounds.top < view.bottom && bounds.right > view.left && bounds.left < view.right
  })), '各栏应回到选区页面并定位图层')
  await button('重置对照预览').click()
  await dimensions([390, 768, 1440])
  const kept = await mobile.locator('.yk-canvas-surface').first().elementHandle()
  await button('对照平板').click()
  await dimensions([390, 1440])
  await button('对照桌面').click()
  assert.ok(await button('对照手机').isDisabled())
  await dimensions([390])
  await button('对照平板').click()
  await button('对照桌面').click()
  await button('桌面预览宽度').press('Enter')
  await page.getByText('1025 px', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByText('1025 px', { exact: true }).waitFor({ state: 'hidden' })
  assert.ok(await dialog.isVisible(), 'Escape 应先退出菜单')
  await menu('手机预览宽度', '700 px')
  await menu('平板预览宽度', '701 px')
  await menu('桌面预览宽度', '1025 px')
  await dimensions([700, 701, 1025])
  await menu('平板预览宽度', '1024 px')
  await dimensions([700, 1024, 1025])
  await menu('对照缩放', '125%')
  await dimensions([700, 1024, 1025], false)
  assert.ok(await button('对照缩放').evaluate((el) => document.activeElement === el))
  const scroller = desktop.locator('.pane-scroll')
  // PageDown 在 Chromium 也可能跨多帧滚动，等本次滚动结束再设置缩放基准。
  const scrolled = await scroller.evaluateHandle((el) => {
    const result = { position: 0 }
    el.addEventListener('scrollend', () => { result.position = el.scrollTop }, { once: true })
    return result
  })
  await scroller.press('PageDown')
  await page.waitForFunction((state) => state.position > 0, scrolled)
  await scrolled.dispose()
  await scroller.evaluate((el) => el.scrollTo(100, 150))
  await menu('对照缩放', '150%')
  assert.deepEqual(await scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]), [120, 180])
  assert.equal(await mobile.locator('.pane-scroll').evaluate((el) => el.scrollTop), 0)
  assert.ok(await kept.evaluate((el) => el.isConnected), '增减其他栏和缩放不能重建保留栏的画布')
  await menu('对照缩放', '适合宽度')
  await menu('平板预览页面', '预约日历')
  await pane('tablet').locator('.booking-form').waitFor()
  await button('预约到店', mobile).click()
  const form = mobile.locator('.booking-form')
  await form.getByText('10:00').click()
  const name = form.getByLabel('预约姓名')
  await name.fill('小林')
  await name.press('Control+s')
  await name.press('Control+k')
  assert.equal(await page.getByRole('dialog', { name: '命令面板' }).count(), 0)
  assert.equal(await desktop.locator('.booking-form').count(), 0)
  await button('预约到店', desktop).click()
  assert.equal(await desktop.getByLabel('预约姓名').inputValue(), '')
  await button('确认预约', mobile).click()
  await form.getByText(/预约成功/).waitFor()
  assert.equal(await desktop.getByLabel('预约姓名').inputValue(), '')
  await button('重置对照预览').click()
  await dimensions([390, 768, 1440])
  assert.equal(await dialog.locator('.booking-form').count(), 0)
  assert.equal(await kept.evaluate((el) => el.isConnected), false)
  await kept.dispose()

  await resize(1025)
  await dimensions([390, 768, 1440])
  for (const size of [1024, 768, 651, 390, 320]) {
    await resize(size)
    await dimensions([1440])
  }
  await button('对照手机').press('Enter')
  await dimensions([390])
  await button('预览宽度组合').click()
  await widths.waitFor()
  assert.ok(await widths.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
  await page.keyboard.press('Escape')
  await widths.waitFor({ state: 'detached' })
  assert.ok(await dialog.isVisible())
  await button('对照平板').click()
  await dimensions([768])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.compare-pane').count(), 0)
  assert.ok(await button('命令面板').evaluate((el) => document.activeElement === el))
  await resize(1440)
  await page.setViewportSize({ width: 1440, height: 760 })
  await open()
  await dimensions([390, 768, 1440])
  await button('关闭对照预览').click()
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(await original(), before)
  assert.ok(await saved.evaluate((value) => localStorage.getItem('yk-p1-design-v1') === value))
  await open()
  await menu('手机预览宽度', '自定义宽度组合')
  await input.fill('414')
  await input.press('Tab')
  await button('应用组合', widths).click()
  await widths.waitFor({ state: 'detached' })
  await dimensions([414, 768, 1440])
  await menu('手机预览宽度', '以此宽度回到画布')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.design-sheet').evaluate((el) => el.offsetWidth), 414)
  const returned = await original()
  assert.equal(returned.selected, before.selected)
  assert.equal(returned.undo, before.undo)
  assert.ok(await saved.evaluate((value) => localStorage.getItem('yk-p1-design-v1') === value))
  assert.deepEqual(errors, [])
  console.log('对照预览通过：宽度组合与记忆、边界、同步与独立滚动、定位、缩放、预约隔离、窄屏键盘、原稿不变与切回画布。')
} finally {
  await browser.close()
}
