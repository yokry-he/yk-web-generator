// 仅允许加载本机演示资源，所有编辑和撤销都留在一次性浏览器上下文。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')
      && route.request().method() === 'GET') return route.continue()
    return route.abort()
  })
  await page.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { value: undefined }))
  const button = name => page.getByRole('button', { name, exact: true })
  const input = name => panel.locator('input[aria-label="' + name + '"]')
  const panel = page.locator('.design-properties')
  const sheet = page.locator('.design-sheet')
  const heading = sheet.locator('.yk-canvas-heading').first()
  const body = sheet.locator('.yk-canvas-text').last()
  const select = (item, shiftKey = false) => item.evaluate((element, shiftKey) =>
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey })), shiftKey)
  const sizes = () => Promise.all([heading, body].map(item => item.evaluate(el => getComputedStyle(el).fontSize)))
  const search = page.getByRole('textbox', { name: '搜索属性' })
  async function jump(query, name) {
    await button('搜索属性').click()
    await search.fill(query)
    await search.press('Enter')
    await page.waitForFunction(name => document.activeElement?.getAttribute('aria-label') === name, name)
    const box = await page.locator(':focus').boundingBox()
    const bar = await panel.locator('.inspector-search').boundingBox()
    assert.ok(box.y >= bar.y + bar.height - 1 && box.y + box.height <= page.viewportSize().height, name)
  }
  async function fits() {
    for (const element of [panel, panel.locator('.inspector-panel, .batch-panel, .inspector-quick')]) {
      assert.ok(await element.evaluateAll(items => items.length > 0 && items.every(el =>
        el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1
        && el.getBoundingClientRect().left >= -1)))
    }
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await button('进入设计器').click()
  await select(heading)
  await panel.locator('.inspector-quick input[aria-label="字号"]').waitFor()
  assert.equal(await input('字号').count(), 1)
  await fits()
  const before = await sizes()
  await button('快捷编辑').click()
  await jump('文字 font-size', '字号')
  await input('字号').fill('47')
  await input('字号').press('Enter')
  assert.equal((await sizes())[0], '47px')
  await button('撤销').click()
  assert.deepEqual(await sizes(), before)
  await button('搜索属性').click()
  await search.fill('文字 不存在')
  await page.getByText('没有匹配的属性', { exact: true }).waitFor()
  await search.press('Escape')
  assert.ok(await button('搜索属性').evaluate(el => document.activeElement === el))
  await select(sheet.locator('.yk-canvas-section').filter({ has: page.locator('.yk-canvas-heading') }).first())
  await jump('叠加色', '叠加色十六进制值')
  await input('叠加色十六进制值').fill('#193e51')
  await button('叠加背景').click()
  await jump('叠加终色', '叠加终色十六进制值')
  await input('叠加终色十六进制值').fill('#abc123')
  await jump('终色强度', '终色强度')
  await button('撤销').click()
  await button('撤销').click()
  await select(sheet.locator('.yk-canvas-image').first())
  await jump('取景 X', '图片焦点 X')
  await select(heading)
  await select(body, true)
  await input('批量字号').waitFor()
  assert.equal(await input('批量字号').getAttribute('placeholder'), '混合')
  await jump('批量 字距', '批量字距')
  await button('移动端').click()
  const mobile = await sizes()
  await input('批量字号').fill('23')
  await input('批量字号').press('Enter')
  assert.deepEqual(await sizes(), ['23px', '23px'])
  await button('桌面端').click()
  assert.deepEqual(await sizes(), before)
  await button('移动端').click()
  await button('撤销').click()
  assert.deepEqual(await sizes(), mobile)
  await button('重做').click()
  assert.deepEqual(await sizes(), ['23px', '23px'])
  await fits()
  await page.setViewportSize({ width: 390, height: 780 })
  await button('属性面板').click()
  await jump('批量 字体大小', '批量字号')
  await fits()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await select(heading)
  await button('属性面板').click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 720 })
    await jump('覆盖 字号', '字号')
    await fits()
  }
  assert.deepEqual(errors, [])
  console.log('快捷编辑、组合搜索、空结果、叠加终色、图片焦点、多选混合、断点隔离、撤销重做及 1440/390/320px 通过')
} finally {
  await browser.close()
}
