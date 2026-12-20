// 只连接本机演示，所有项目与下载均随隔离的 Chromium 上下文销毁。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const desktop = { width: 1440, height: 920 }
const context = await browser.newContext({ viewport: desktop, reducedMotion: 'reduce' })
context.setDefaultTimeout(8000)
const errors = []
context.on('page', (tab) => tab.on('pageerror', (error) => errors.push(error.message)))
await context.route('**/api/**', (route) => {
  errors.push('演示触发了业务请求')
  return route.abort()
})
const page = await context.newPage()
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const field = (name) => page.getByLabel(name, { exact: true })
const board = page.locator('.design-sheet .yk-canvas-section')
const title = page.locator('.design-sheet .yk-canvas-heading')
const input = async (name, value) => {
  await field(name).fill(String(value))
  await field(name).press('Enter')
}
const zoom = async (percent) => {
  await click('画布缩放')
  await page.getByText(percent + '%', { exact: true }).click()
}
async function offsets(x, y, scale = 1) {
  // 切换窄屏时面板会重排，父子原点必须来自同一次布局。
  const [dx, dy] = await title.evaluate((el) => {
    const origin = el.parentElement.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return [box.x - origin.x, box.y - origin.y]
  })
  assert.ok(Math.abs(dx - x * scale) < 0.2, `横向定位 ${dx}，预期 ${x * scale}`)
  assert.ok(Math.abs(dy - y * scale) < 0.2, `纵向定位 ${dy}，预期 ${y * scale}`)
}
async function drag(dx, dy, cancel = false) {
  const box = await title.boundingBox()
  const x = box.x + 38
  // 标题下半部可与后绘制的正文重叠；从仍可见的上沿抓取。
  const y = box.y + 5
  assert.ok(await title.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [x, y]))
  await page.mouse.move(x, y)
  await page.mouse.down()
  // 按下鼠标后再用 Alt 临时关吸附；先按 Alt 的复制路径见 copyPlacement.browser.mjs。
  await page.keyboard.down('Alt')
  await page.mouse.move(x + dx, y + dy, { steps: 5 })
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.keyboard.up('Alt')
}
async function checkPanel() {
  await field('自由位置 X').scrollIntoViewIfNeeded()
  const fits = await page.locator('.placement-fields').evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const parent = el.parentElement.getBoundingClientRect()
    const rows = el.parentElement.querySelectorAll('.inspector-row')
    return [...rows].every((row) => row.scrollWidth <= row.clientWidth + 1) && rect.width >= parent.width - 1 &&
      rect.left >= 0 && rect.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth
  })
  assert.ok(fits, '坐标输入应占满整行且不溢出')
}
async function checkDownload() {
  await click('返回项目')
  await button('交付工程').waitFor()
  await page.reload()
  await click('交付工程')
  const pending = page.waitForEvent('download')
  await click('下载源码包')
  const file = await (await pending).path()
  // 仅读取指定条目到内存，不解压、构建或执行交付工程。
  const read = (path) => execFileSync('tar', ['-xOf', file, 'studio-site/src/' + path], {
    encoding: 'utf8', cwd: import.meta.dirname,
  })
  const node = JSON.parse(read('site.json')).design.pages[0].nodes[0]
  assert.equal(node.style.freeLayout, true)
  assert.equal(node.tablet.freeLayout, false)
  assert.equal(node.children[1].style.columnSpan, 2)
  assert.equal(node.children[1].style.freeX, 80)
  assert.equal(node.children[1].mobile.freeX, 12.5)
  assert.match(read('designer/canvasStyle.ts'), /parent\?\.freeLayout/)
  assert.match(read('designer/CanvasNode.vue'), /:parent-free=/)
}

try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await field('项目名称').fill('自由定位与栅格验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await click('首屏封面')
  await page.locator('[aria-label="列数"]').click()
  await page.getByText('3 列等分', { exact: true }).click()
  await title.click()
  await input('跨列', 2)
  await input('跨行', 2)
  const gridWidth = await board.evaluate((el) => {
    const css = getComputedStyle(el)
    return (el.clientWidth - 2 * parseFloat(css.paddingLeft) + parseFloat(css.columnGap)) * 2 / 3 -
      parseFloat(css.columnGap)
  })
  assert.ok(Math.abs((await title.boundingBox()).width - gridWidth) < 1)
  // 跨行、跨列的下半区也应对准该图层，而不是等分网格推算出的下一行。
  const cell = await title.boundingBox()
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.setData('application/x-yk-node-kind', 'button')
    return transfer
  })
  await title.dispatchEvent('dragover', {
    dataTransfer,
    clientX: cell.x + cell.width * 0.8,
    clientY: cell.y + cell.height * 0.85,
  })
  const line = page.locator('.design-sheet .yk-canvas-slot')
  await line.waitFor()
  const mark = await line.boundingBox()
  assert.ok(Math.abs(mark.x + mark.width / 2 - cell.x - cell.width) < 1, '插入线应贴齐跨列右沿')
  assert.ok(Math.abs(mark.y - cell.y) < 1 && Math.abs(mark.height - cell.height) < 1, '插入线应与图层等高')
  await title.dispatchEvent('dragleave', { dataTransfer })
  await line.waitFor({ state: 'detached' })
  await dataTransfer.dispose()
  await board.click({ position: { x: 20, y: 18 } })
  await field('自由布局').click()
  await title.click()
  await checkPanel()
  await zoom(50)
  await offsets(0, 64, 0.5)
  await drag(40, 23)
  await offsets(80, 110, 0.5)
  assert.equal(await title.getAttribute('aria-current'), 'true', '临时关闭吸附不能穿透选择')
  await click('撤销')
  await offsets(0, 64, 0.5)
  await click('重做')
  await drag(20, 44, true)
  await offsets(80, 110, 0.5)
  assert.equal(await title.getAttribute('aria-current'), 'true')
  await zoom(125)
  await button('移动图层').press('ArrowRight')
  await offsets(81, 110, 1.25)
  await click('撤销')
  await zoom(100)
  await click('移动端')
  await input('自由位置 X', 72)
  await click('恢复继承：自由位置 X')
  await offsets(80, 110)
  await page.setViewportSize({ width: 360, height: 740 })
  await click('属性面板')
  await checkPanel()
  await input('自由位置 X', 12.5)
  await page.keyboard.press('Escape')
  await page.locator('.placement-fields').waitFor({ state: 'hidden' })
  await page.setViewportSize(desktop)
  await offsets(12.5, 110)
  await click('平板端')
  await board.click({ position: { x: 25, y: 25 } })
  await field('自由布局').click()
  assert.equal(await board.getAttribute('data-flow'), 'grid')
  await click('恢复继承：自由布局')
  assert.equal(await board.getAttribute('data-flow'), 'free')
  await field('自由布局').click()
  await click('桌面端')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await click('预览')
  await offsets(80, 110)
  const opened = context.waitForEvent('page')
  await page.getByRole('link', { name: '独立预览' }).click()
  const tab = await opened
  const layer = tab.locator('.project-preview .yk-canvas-heading')
  await layer.waitFor()
  for (const [width, expected] of [[1440, '80px'], [834, 'grid'], [360, '12.5px']]) {
    await tab.setViewportSize({ width, height: 800 })
    await tab.waitForFunction((mode) => {
      const el = document.querySelector('.yk-canvas-heading')
      if (mode === 'grid') return el.parentElement.dataset.flow === 'grid' && el.style.gridColumn === 'span 2'
      return el.parentElement.dataset.flow === 'free' && getComputedStyle(el).left === mode
    }, expected)
    assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await tab.close()
  await click('退出预览')
  await checkDownload()
  assert.deepEqual(errors, [])
  console.log('布局验收通过：跨行列、缩放、撤销、取消、窄屏精调、断点继承、独立预览与源码包。')
} finally {
  await browser.close()
}
