// 只在隔离的本机演示上下文创建测试页，不连接业务 API。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, reducedMotion: 'reduce' })
context.setDefaultTimeout(8000)
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
await context.route('**/api/**', (route) => {
  errors.push('不应触发业务请求')
  return route.abort()
})
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const text = (name) => page.getByText(name, { exact: true })
const map = page.locator('.canvas-minimap')
const track = map.locator('.minimap-track')
const frame = map.locator('.minimap-view')
const viewport = page.locator('.design-viewport')
const sheet = page.locator('.design-sheet')
const toggle = page.getByRole('switch', { name: '小地图', exact: true })
const position = () => viewport.evaluate((el) => [el.scrollLeft, el.scrollTop])
const settle = () => page.evaluate(() => new Promise((resolve) =>
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))))

async function show() {
  await click('画布设置')
  await toggle.click()
  await page.keyboard.press('Escape')
  await toggle.waitFor({ state: 'hidden' })
  await frame.waitFor()
  await settle()
}

async function checkView() {
  await settle()
  const paper = await sheet.boundingBox()
  const port = await viewport.boundingBox()
  const area = await track.boundingBox()
  const box = await frame.boundingBox()
  const [width, height] = await viewport.evaluate((el) => [el.clientWidth, el.clientHeight])
  for (const [axis, size, length] of [['x', 'width', width], ['y', 'height', height]]) {
    const scale = area[size] / paper[size]
    const start = area[axis] + Math.max(0, port[axis] - paper[axis]) * scale
    const end = area[axis] + Math.min(paper[size], port[axis] + length - paper[axis]) * scale
    assert.ok(Math.abs(box[axis] - start) < 1, axis + ' 视野起点不符')
    assert.ok(Math.abs(box[axis] + box[size] - end) < 1, axis + ' 视野终点不符')
  }
}

try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await text('空白项目').first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('长页小地图验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await click('首屏封面')
  const height = page.locator('input[aria-label="最小高度"]')
  await height.fill('1550')
  await height.blur()
  const selected = page.locator('.design-sheet .yk-canvas-selected')
  const id = await selected.getAttribute('data-node-id')
  assert.equal(await map.count(), 0)
  await show()
  await checkView()
  assert.equal(await map.locator('[data-node-id]').count(), 0)
  assert.ok(await map.locator('canvas').evaluate((el) => {
    const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
    const alpha = new Set()
    for (let i = 3; i < data.length; i += 4) alpha.add(data[i])
    return alpha.size > 1 && Math.max(...alpha) > 0
  }), '图层概览未绘制')
  const area = await track.boundingBox()
  await track.click({ position: { x: area.width / 2, y: area.height * 0.83 } })
  assert.ok((await position())[1] > 500)
  await checkView()
  const box = await frame.boundingBox()
  await page.mouse.move(box.x + 8, box.y + 10)
  await page.mouse.down()
  const before = (await position())[1]
  await page.mouse.move(box.x + 8, box.y - 30, { steps: 4 })
  await page.mouse.up()
  assert.ok((await position())[1] < before - 100)
  await checkView()
  await click('画布缩放')
  await text('150%').click()
  await checkView()
  await track.press('Home')
  await track.press('ArrowRight')
  assert.ok((await position())[0] > 0)
  await track.press('End')
  await checkView()
  assert.equal(await selected.getAttribute('data-node-id'), id)
  await track.press('Escape')
  await map.waitFor({ state: 'detached' })
  assert.ok(await page.locator('.yk-canvas-design').evaluate((el) => el === document.activeElement))
  await click('撤销')
  assert.notEqual(await height.inputValue(), '1550', '小地图导航不应写入历史')
  await click('重做')
  await show()
  await click('预览')
  await map.waitFor({ state: 'detached' })
  await click('退出预览')
  await frame.waitFor()
  await click('画布设置')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await toggle.click()
  await map.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await toggle.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 320, height: 700 })
  await show()
  await checkView()
  const narrow = await map.boundingBox()
  const port = await viewport.boundingBox()
  assert.ok(narrow.y >= port.y + port.height - 1, '窄屏地图遮挡画布')
  assert.ok(narrow.x >= 0 && narrow.x + narrow.width <= 320 && narrow.y + narrow.height <= 700)
  await click('关闭小地图')
  await map.waitFor({ state: 'detached' })
  assert.ok((await viewport.boundingBox()).height > port.height)
  assert.deepEqual(errors, [])
  console.log('小地图验收通过：默认关闭、像素、定位、拖动、缩放、键盘、撤销隔离、320px 窄屏与关闭。')
} finally {
  await browser.close()
}
