import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 只向新建无痕上下文中的临时演示项目放入固定样例。
const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(7000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('禁止外站或业务请求')
    return route.abort()
  })
  await context.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { value: undefined }))
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('网格拖动验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const data = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const project = data[data.space].find((item) => String(item.id) === id)
    if (location.pathname !== '/p1/' || project?.name !== '网格拖动验收') throw Error('未找到隔离演示项目')
    const grid = {
      id: 'grid', kind: 'section', text: '项目进度',
      style: { columns: 3, gap: 20, padding: 24, minHeight: 260 },
      mobile: { columns: 2, gap: 12, padding: 16 },
      children: ['设计', '开发', '测试'].map((text, i) => ({
        id: 'text' + i, kind: 'text', text, style: { background: '#eff5ff' }, children: [],
      })),
    }
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [grid] }] }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const grid = page.locator('.design-sheet [data-node-id="grid"]')
  const widths = () => grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').map(parseFloat))
  const slider = field => page.locator('.direct-grip[data-field="' + field + '"]')
  const reading = page.locator('.direct-reading')
  const seam = slider('track1')
  async function drag(handle, dx) {
    await handle.hover()
    const box = await handle.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.down()
    await page.mouse.move(x + dx, y, { steps: 5 })
    await page.locator('.transform-readout').waitFor()
  }
  async function fits() {
    const box = await reading.boundingBox()
    assert.ok(box.x >= -1 && box.x + box.width <= page.viewportSize().width + 1, '数值超出视口')
    assert.ok(await reading.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '数值被截断')
  }
  await grid.click({ position: { x: 6, y: 6 } })
  await click('画布间距手柄')
  const original = await widths()
  assert.equal(original.length, 3)
  const gap = slider('columnGap')
  await gap.hover()
  assert.equal(await reading.innerText(), '20 px')
  await drag(gap, 14)
  await page.locator('.direct-delta').waitFor()
  assert.match(await reading.innerText(), /\+\d+/)
  await fits()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.deepEqual(await widths(), original)
  await seam.focus()
  await page.mouse.move(1, 1)
  assert.equal(await reading.innerText(), '1fr : 1fr')
  await drag(seam, 54)
  await page.locator('.direct-column').first().waitFor()
  assert.notEqual(await reading.innerText(), '1fr : 1fr')
  assert.deepEqual(await widths(), original, '预览不可修改原稿')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.deepEqual(await widths(), original)
  assert.ok(await button('撤销').isDisabled())
  await drag(seam, 54)
  await page.mouse.up()
  const updated = await widths()
  assert.ok(updated[0] > original[0] && updated[1] < original[1])
  assert.ok(Math.abs(updated[2] - original[2]) < 0.1)
  await click('撤销')
  assert.deepEqual(await widths(), original)
  assert.ok(await button('撤销').isDisabled())
  await click('重做')
  assert.deepEqual(await widths(), updated)
  await click('撤销')
  await slider('track2').press('Shift+ArrowLeft')
  assert.ok((await widths())[1] < original[1])
  await click('撤销')
  await click('移动端')
  await page.setViewportSize({ width: 320, height: 740 })
  await slider('track2').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.querySelector('.design-sheet').offsetWidth <= 320)
  const mobile = await widths()
  assert.equal(mobile.length, 2)
  await drag(seam, -24)
  await fits()
  await page.mouse.up()
  assert.ok((await widths())[0] < mobile[0])
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('桌面端')
  assert.deepEqual(await widths(), original)
  await click('移动端')
  await click('撤销')
  await page.setViewportSize({ width: 320, height: 740 })
  await page.waitForFunction(() => document.querySelector('.design-sheet').offsetWidth <= 320)
  assert.deepEqual(await widths(), mobile)
  assert.deepEqual(errors, [])
  console.log('P9.29 通过：间距读数、列比例预览、取消、相邻联动、撤销重做、键盘、320px 窄屏与断点隔离。')
} finally {
  await browser.close()
}
