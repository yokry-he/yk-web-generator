// 仅在全新演示上下文创建临时项目，不复用任何用户存储、业务接口或外部服务。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(7000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') &&
        route.request().method() === 'GET') return route.continue()
    errors.push('非演示请求')
    return route.abort()
  })
  await context.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { value: undefined }))
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const input = (name) => page.getByLabel(name, { exact: true })
  const text = (name) => page.getByText(name, { exact: true })
  const panel = page.locator('.design-properties')
  const sheet = page.locator('.design-sheet')
  const title = sheet.locator('.yk-canvas-heading').first()
  const body = sheet.locator('.yk-canvas-text').last()
  const styles = (key) => Promise.all([title, body].map((item) =>
    item.evaluate((el, field) => getComputedStyle(el)[field], key)))
  const enter = async (name, value) => {
    await input(name).fill(value)
    await input(name).press('Enter')
  }
  async function jump(query, label, result) {
    await click('搜索属性')
    const search = page.getByRole('textbox', { name: '搜索属性' })
    await search.fill(query)
    if (result) await text(result).click()
    else await search.press('Enter')
    await page.waitForFunction((name) => {
      const active = document.activeElement
      return active.closest('[aria-label="' + name + '"]') && active.closest('.design-properties')
    }, label)
    const active = page.locator(':focus')
    const box = await active.boundingBox()
    const header = await panel.locator('.design-properties-title').boundingBox()
    assert.ok(box.y >= header.y + header.height - 1 && box.y + box.height <= page.viewportSize().height,
      '搜索目标被遮挡：' + label)
  }
  async function fits() {
    for (const item of [panel, panel.locator('.inspector-panel, .batch-panel')]) {
      const box = await item.boundingBox()
      assert.ok(box.x >= -1 && box.x + box.width <= page.viewportSize().width + 1, '属性栏超出视口')
      assert.ok(await item.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), '属性栏横向溢出')
    }
  }

  await page.goto('http://localhost:5182/p1/')
  await btn('新建项目').first().click()
  await text('空白项目').first().click()
  await input('项目名称').fill('属性搜索与批量样式验收')
  await page.locator('button[type="submit"]').click()
  await btn('新建项目').last().click()
  await click('进入设计器')
  await click('首屏封面')
  await jump('padding', '内边距')
  await title.click()
  await click('文字')
  await jump('font-size', '字号')
  await jump('字距', '字距')
  await jump('填充', '背景色十六进制值', '背景色 · 外观')
  await jump('粗细', '字重')
  await jump('旋转角度', '旋转角度')
  await fits()
  await click('搜索属性')
  await page.getByRole('textbox', { name: '搜索属性' }).fill('无此属性')
  await text('没有匹配的属性').waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await btn('搜索属性').evaluate((el) => document.activeElement === el))
  await click('锁定当前层')
  await body.click({ modifiers: ['Shift'] })
  await text('选区中包含锁定的图层').waitFor()
  assert.equal(await panel.locator('.batch-panel').count(), 0)
  await title.click()
  await click('解锁当前层')

  // 用编辑器的本地令牌面板绑定标题，批量改文字色不能改动该层或解除绑定。
  await click('项目数据')
  await text('样式令牌').click()
  await click('创建基础令牌')
  await page.getByRole('button', { name: /^绑定令牌：/ }).click()
  await page.getByRole('option').first().click()
  await btn('解绑').click({ trial: true })
  await page.keyboard.press('Escape')
  await page.locator('.token-panel').waitFor({ state: 'hidden' })
  await panel.getByText('令牌生效 · 显示基础值').waitFor()
  const colors = await styles('color')
  const sizes = await styles('fontSize')
  await body.click({ modifiers: ['Shift'] })
  await panel.getByText('令牌保护 1 层').waitFor()
  assert.equal(await input('批量字号').getAttribute('placeholder'), '混合')
  await jump('文字颜色', '批量文字色十六进制值')
  await enter('批量文字色十六进制值', '#663399')
  assert.deepEqual(await styles('color'), [colors[0], 'rgb(102, 51, 153)'])
  await click('撤销')
  assert.deepEqual(await styles('color'), colors)
  await enter('批量不透明度', '45')
  assert.deepEqual(await styles('opacity'), ['0.45', '0.45'])
  await click('撤销')
  assert.deepEqual(await styles('opacity'), ['1', '1'])
  const backgrounds = await styles('backgroundColor')
  await click('批量背景色')
  const hex = page.getByPlaceholder('HEX')
  for (const color of ['#447700', '#248766']) {
    await hex.fill(color)
    await hex.press('Enter')
  }
  assert.deepEqual(await styles('backgroundColor'), backgrounds)
  await click('确认')
  assert.deepEqual(await styles('backgroundColor'), ['rgb(36, 135, 102)', 'rgb(36, 135, 102)'])
  await click('撤销')
  assert.deepEqual(await styles('backgroundColor'), backgrounds)
  await click('移动端')
  const mobile = await styles('fontSize')
  await enter('批量字号', '23')
  assert.deepEqual(await styles('fontSize'), ['23px', '23px'])
  await click('桌面端')
  assert.deepEqual(await styles('fontSize'), sizes)
  await click('移动端')
  await click('撤销')
  assert.deepEqual(await styles('fontSize'), mobile)
  await click('重做')
  assert.deepEqual(await styles('fontSize'), ['23px', '23px'])
  await fits()

  await page.setViewportSize({ width: 390, height: 780 })
  await btn('属性面板').tap()
  await panel.locator('.batch-panel').waitFor()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 720 })
    await jump('圆角', '批量圆角')
    await fits()
  }
  await enter('批量圆角', '11')
  assert.deepEqual(await styles('borderRadius'), ['11px', '11px'])
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await title.tap()
  await btn('属性面板').tap()
  await jump('透明度', '不透明度')
  await fits()
  assert.deepEqual(errors, [])
  console.log('属性面板通过：搜索、折叠聚焦、空结果、混合值、锁定、令牌、断点、撤销重做、1440/390/320 布局。')
} finally {
  await browser.close()
}
