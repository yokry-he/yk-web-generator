// 仅使用临时演示数据，禁止访问账号、模型和外部资源。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('出现非演示请求')
    return route.abort()
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const text = (name) => page.getByText(name, { exact: true })
  const panel = page.locator('.selection-review')
  const preview = panel.locator('.proposal-preview')
  const sheet = page.locator('.design-sheet')
  const hero = sheet.locator('.yk-canvas-section').filter({ has: page.locator('.yk-canvas-heading') }).first()
  const heading = (root) => root.locator('.yk-canvas-heading').first()
  const font = (root) => heading(root).evaluate((node) => getComputedStyle(node).fontSize)
  const fit = async (width) => {
    await page.setViewportSize({ width, height: 830 })
    await page.waitForFunction(() => ['.writing-body', '.selection-review', '.selection-part'].every((selector) => {
      const node = document.querySelector(selector)
      return node && node.scrollWidth <= node.clientWidth + 1
    }))
  }
  const apply = async () => {
    await click('应用所选 · 1')
    await panel.waitFor({ state: 'hidden' })
  }
  await page.goto('http://localhost:5182/p1/')
  await text('山野建筑事务所').first().click()
  await click('进入设计器')
  await hero.evaluate((el) => el.click())
  const original = await font(hero)
  await click('AI 创作')
  await text('按要求改版').click()
  const input = page.getByLabel('选区改版要求', { exact: true })
  await input.fill('L99 字号 29')
  assert.ok(await button('预览草案').isDisabled())
  await input.fill('把标题的字号改成 29px，右对齐')
  await click('预览草案')
  await preview.waitFor()
  assert.equal(await font(preview), '29px')
  assert.equal(await font(hero), original)
  await fit(1440)
  await fit(320)
  await button('撤销 L2 字号').press('Enter')
  assert.equal(await font(preview), original)
  await click('撤销 L2 对齐')
  assert.ok(await button('应用所选').isDisabled())
  await click('恢复 L2 字号')
  await fit(1440)
  await apply()
  assert.equal(await font(hero), '29px')
  assert.notEqual(await heading(hero).evaluate((node) => node.style.textAlign), 'right')
  await click('撤销')
  assert.equal(await font(hero), original)

  const openFlow = async () => {
    await hero.locator('.yk-canvas-button').first().evaluate((node) => node.click())
    await click('AI 创作')
    await text('按要求编排').click()
    await page.getByLabel('选区交互要求', { exact: true }).fill('点击 T1 后提示「第一步」，再提示「已完成」')
    await click('预览草案')
  }
  await openFlow()
  await text('将替换原交互').waitFor()
  assert.ok(await button('应用所选').isDisabled())
  await click('继续修改')
  await page.getByLabel('交互要求', { exact: true }).fill('T1 第 2 步改为提示「续改完成」')
  await click('预览草案')
  await panel.locator('.selection-part').filter({ hasText: '续改完成' }).waitFor()
  const check = panel.locator('.selection-row').getByRole('checkbox')
  await check.click()
  await click('试演点击')
  await preview.getByText('第一步', { exact: true }).waitFor()
  await click('撤销 T1 第 1 步')
  assert.ok(await button('应用所选').isDisabled())
  await check.click()
  await fit(320)
  await click('试演点击')
  await preview.getByText('续改完成', { exact: true }).waitFor()
  assert.equal(await preview.getByText('第一步', { exact: true }).count(), 0)
  await fit(1440)
  await apply()
  await click('撤销')
  await openFlow()
  assert.match(await panel.locator('.selection-diff').first().innerText(), /页面链接/)
  await click('取消')
  assert.deepEqual(errors, [])
  console.log('通过：断点与选区预览、字段撤销与恢复、步骤试演与替换确认、320/1440px、应用及撤销。')
} finally {
  await browser.close()
}
