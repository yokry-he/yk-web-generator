// 在独立演示上下文验证新页令牌，不连接业务 API 或模型。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(7000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') &&
      route.request().method() === 'GET') return route.continue()
    errors.push('创作不应访问业务接口或外站')
    return route.abort()
  })
  await context.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { value: undefined }))
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const text = (name) => page.getByText(name, { exact: true })
  const panel = page.locator('.plan-body')
  const options = panel.locator('.plan-tokens')
  const checkbox = options.getByRole('checkbox')
  const summary = options.locator('.plan-token-summary')
  const preview = panel.locator('.plan-paper')
  const canvas = page.locator('.design-sheet')
  const style = (view) => view.locator('.yk-canvas-heading').first().getAttribute('style')
  const count = async () => {
    const match = (await summary.innerText()).match(/新增 (\d+) 个令牌 · 绑定 (\d+) 处/)
    assert.ok(match)
    return match.slice(1).map(Number)
  }
  async function inspect(total) {
    await click('项目数据')
    await text('样式令牌').click()
    const tokens = page.locator('.token-panel')
    await tokens.getByText(total + ' / 64', { exact: true }).waitFor()
    if (total) {
      await tokens.getByText(/· [1-9]\d* 处引用/).waitFor()
      assert.ok(await button('删除令牌').isDisabled())
    } else await tokens.getByText('暂无令牌', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await tokens.waitFor({ state: 'hidden' })
  }
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await text('空白项目').first().click()
  await page.getByLabel('项目名称').fill('公用样式验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await click('AI 创作')
  await click('品牌官网')
  await click('预览草案')
  await preview.waitFor()
  assert.equal(await checkbox.isChecked(), false)
  assert.equal(await summary.count(), 0)
  const original = await style(preview)
  await text('关联全站样式').click()
  const [total, bindings] = await count()
  assert.ok(total > 0 && bindings >= total * 2)
  assert.equal(await style(preview), original)
  await summary.focus()
  await page.keyboard.press('Enter')
  const rows = options.locator('.plan-token')
  assert.equal(await rows.count(), total)
  const actualUses = (await rows.allInnerTexts()).reduce((sum, row) => {
    const match = row.match(/(\d+) 页 · (\d+) 处/)
    assert.ok(match && Number(match[1]) >= 2)
    return sum + Number(match[2])
  }, 0)
  assert.equal(actualUses, bindings)
  await panel.locator('.plan-looks').getByText('书刊').click()
  const book = await style(preview)
  assert.notEqual(book, original)
  const next = await count()
  assert.notDeepEqual(next, [total, bindings])
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 740 })
    await summary.scrollIntoViewIfNeeded()
    for (const target of [panel, options, summary, ...await rows.all()]) {
      assert.ok(await target.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return box.x >= -1 && box.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1
      }), '令牌统计在 ' + width + 'px 横向溢出')
    }
  }
  await click('手机提案')
  await text('关联全站样式').click()
  assert.equal(await summary.count(), 0)
  await text('关联全站样式').click()
  assert.deepEqual(await count(), next)
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('桌面提案')
  const last = panel.locator('.plan-list').last().getByRole('checkbox')
  await last.first().click()
  await last.last().click()
  assert.ok((await count())[1] < next[1])
  await last.first().click()
  await last.last().click()
  assert.deepEqual(await count(), next)
  await click('应用所选 · 6')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await style(canvas), book)
  await inspect(next[0])
  await click('撤销')
  assert.equal(await canvas.locator('.yk-canvas-heading').count(), 0)
  await inspect(0)
  await click('重做')
  assert.equal(await style(canvas), book)
  await inspect(next[0])
  assert.deepEqual(errors, [])
  console.log('P9.38 通过：默认关闭、视觉方向、勾选统计、320/375px、实际绑定、整批撤销重做；新增 ' + next[0] + ' 个令牌，绑定 ' + next[1] + ' 处。')
} finally {
  await browser.close()
}
