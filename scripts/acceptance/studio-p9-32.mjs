import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 仅在新建的无痕演示项目中验收，不访问外站、模型或账号接口。
const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(8000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('禁止外站或业务请求')
    return route.abort()
  })
  await context.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { value: undefined }))
  context.on('page', (tab) => tab.on('pageerror', (error) => errors.push(error.message)))
  const page = await context.newPage()
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('渐变阴影精调验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const data = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const project = data[data.space].find((item) => String(item.id) === id)
    if (location.pathname !== '/p1/' || project?.name !== '渐变阴影精调验收') throw Error('未找到隔离验收项目')
    const nodes = [{
      id: 'paint', kind: 'heading', text: '城市漫游', children: [],
      style: {
        padding: 24, background: '#112233', gradientEnd: '#226655', gradientMiddle: '#887711',
        gradientStops: [{ color: '#227788', position: 25 }, { color: '#663355', position: 75 }],
        backgroundBlendMode: 'multiply', blendMode: 'screen',
        shadows: [
          { x: 0, y: 6, blur: 12, spread: 0, color: '#112233', opacity: 20, inset: false },
          { x: 4, y: 8, blur: 10, spread: -1, color: '#223344', opacity: 35, inset: true },
        ],
      },
    }]
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes }] }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const canvas = page.locator('.design-sheet [data-node-id="paint"]')
  const panel = page.locator('.inspector-panel')
  const track = panel.locator('.stop-strip')
  const stop = panel.getByRole('slider', { name: '附加色标 1 位置' })
  const middle = panel.getByRole('slider', { name: '渐变中间色位置' })
  const pad = panel.locator('.shadow-pad')
  const read = (layer = canvas) => layer.evaluate((el) => {
    const { backgroundImage, boxShadow, mixBlendMode, backgroundBlendMode } = getComputedStyle(el)
    return { backgroundImage, boxShadow, mixBlendMode, backgroundBlendMode }
  })
  async function open() {
    for (const name of ['渐变细节', '多层阴影']) {
      if (await button(name).getAttribute('aria-expanded') === 'false') await click(name)
    }
    await stop.waitFor()
    await pad.waitFor()
    const fields = panel.locator('.appearance-fields, .stop-editor, .shadow-tools, .shadow-direct, .shadow-fields')
    for (const field of await fields.all())
      assert.ok(await field.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), '属性控件横向溢出')
  }
  async function bounds(el) {
    await el.scrollIntoViewIfNeeded()
    return el.boundingBox()
  }
  async function dragStop() {
    const box = await bounds(stop)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + (await track.boundingBox()).width * 0.8, box.y + 12, { steps: 5 })
    assert.equal(await stop.getAttribute('aria-valuenow'), '75')
    assert.match(await panel.locator('.gradient-surface').evaluate((el) => el.style.backgroundImage), /75%.*75%/)
  }
  await canvas.click()
  const desktop = await read()
  assert.equal(desktop.mixBlendMode, 'screen')
  assert.equal(desktop.backgroundBlendMode, 'multiply')
  await click('移动端')
  await open()
  await dragStop()
  assert.deepEqual(await read(), desktop, '拖动预览不应写入画布')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(await stop.getAttribute('aria-valuenow'), '25')
  assert.ok(await button('撤销').isDisabled())
  await dragStop()
  await page.mouse.up()
  assert.match((await read()).backgroundImage, /75%.*75%/)
  await click('撤销')
  assert.deepEqual(await read(), desktop)
  await stop.press('Shift+ArrowRight')
  await middle.press('ArrowLeft')
  const painted = await read()
  assert.match(painted.backgroundImage, /35%.*49%.*75%/)
  await click('第 2 层内阴影')
  const box = await bounds(pad)
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.45, { steps: 5 })
  assert.deepEqual(await read(), painted)
  await page.mouse.up()
  const moved = await read()
  assert.equal(moved.boxShadow.split('inset').length, 2)
  assert.notEqual(moved.boxShadow, painted.boxShadow)
  assert.match(moved.boxShadow, /0px 6px 12px 0px, /)
  await click('撤销')
  assert.deepEqual(await read(), painted)
  await click('重做')
  assert.deepEqual(await read(), moved)
  await pad.press('Home')
  await pad.press('ArrowLeft')
  await pad.press('Shift+ArrowDown')
  const mobile = await read()
  assert.match(mobile.boxShadow, /-1px 10px 10px -1px inset/)
  assert.equal(mobile.mixBlendMode, 'screen')
  assert.equal(mobile.backgroundBlendMode, 'multiply')
  await click('桌面端')
  assert.deepEqual(await read(), desktop)
  await click('移动端')
  await page.getByRole('status').filter({ hasText: '已保存' }).first().waitFor()
  await page.setViewportSize({ width: 320, height: 720 })
  await page.locator('.design-right').waitFor({ state: 'hidden' })
  await click('属性面板')
  await open()
  const touch = await context.newCDPSession(page)
  async function swipe(el, from, to) {
    const b = await bounds(el)
    for (const [type, point] of [['touchStart', from], ['touchMove', to], ['touchEnd', null]]) {
      const touchPoints = point ? [{ x: b.x + b.width * point[0], y: b.y + b.height * point[1] }] : []
      await touch.send('Input.dispatchTouchEvent', { type, touchPoints })
    }
  }
  await swipe(stop, [0.5, 0.5], [-3.5, 0.5])
  assert.equal(await stop.getAttribute('aria-valuenow'), '0')
  await click('第 2 层内阴影')
  await swipe(pad, [0.2, 0.2], [0.65, 0.55])
  assert.notEqual((await read()).boxShadow, mobile.boxShadow)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await page.getByRole('status').filter({ hasText: '已保存' }).first().waitFor()
  const final = await read()
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('预览')
  const [view] = await Promise.all([
    context.waitForEvent('page'), page.getByRole('link', { name: '独立预览' }).click(),
  ])
  const heading = view.locator('[data-node-id="paint"]')
  assert.deepEqual(await read(heading), desktop)
  await view.setViewportSize({ width: 320, height: 720 })
  await view.waitForFunction(() => getComputedStyle(document.querySelector('[data-node-id="paint"]')).backgroundImage.includes(' 0%'))
  assert.deepEqual(await read(heading), final)
  assert.deepEqual(errors, [])
  console.log('P9.32 通过：色标同位与取消、阴影双轴、键盘、撤销重做、320px 触控、断点继承、混合模式与独立预览。')
} finally {
  await browser.close()
}
