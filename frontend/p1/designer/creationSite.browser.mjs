// 仅在全新的演示上下文操作本地规则，阻止业务接口、模型调用和外部资源。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  const errors = []
  context.setDefaultTimeout(8000)
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('出现非演示请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const panel = page.locator('.plan-body')
  const sheet = page.locator('.design-sheet')
  const preview = panel.locator('.plan-paper')
  const links = () => preview.locator('.yk-canvas-link').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('aria-label')))
  const applied = () => sheet.locator('.yk-canvas-button').allInnerTexts()
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await click('进入设计器')
  await click('AI 创作')
  await page.locator('.writing-tasks').getByText('新建页面', { exact: true }).click()
  await click('作品集整站')
  await click('智能排版 · 生成三版')
  await preview.waitFor()
  await page.locator('.writing-range').getByText('项目', { exact: true }).click()
  assert.equal(await page.getByLabel('创作要求').inputValue(), '')
  assert.ok(await button('应用所选').isDisabled())
  assert.equal(await preview.count(), 0)
  assert.ok(!await panel.getByRole('checkbox', { name: '请求附带项目名、目标与页名' }).isChecked())

  await click('服务整站')
  await click('智能排版 · 生成三版')
  await preview.waitFor()
  assert.equal((await links()).at(-1), '在线预约')
  assert.equal(new Set(await panel.locator('.site-row').allTextContents()).size, 3)
  await click('品牌叙事')
  assert.equal((await links()).at(-1), '服务价格')
  await click('精选目录')
  await click('手机提案')
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    for (const selector of ['.writing-body', '.plan-body', '.site-context', '.site-goal', '.site-route', '.plan-preview', '.plan-paper']) {
      const fits = await page.locator(selector).evaluateAll((nodes) =>
        nodes.length && nodes.every((node) => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1))
      assert.ok(fits, selector + ' 在 ' + width + 'px 溢出')
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('桌面提案')
  await click('预约直达')
  await click('排除整页 在线预约')
  const expected = await links()
  assert.equal(expected.at(-1), '联系表单')
  assert.ok(!expected.includes('在线预约'))
  const before = await sheet.innerText()
  await page.getByRole('button', { name: /^应用所选 · / }).click()
  await panel.waitFor({ state: 'hidden' })
  assert.deepEqual(await applied(), expected)
  await click('撤销')
  assert.equal(await sheet.innerText(), before)
  await click('重做')
  assert.deepEqual(await applied(), expected)
  assert.deepEqual(errors, [])
  console.log('整站范围重置、三版访问路径、320–1440px、排除页面、应用和撤销重做通过')
} finally {
  await browser.close()
}
