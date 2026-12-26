import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(7000)
  const errors = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('非演示请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const map = page.locator('.site-map')
  const sheet = page.locator('.design-sheet .yk-canvas-surface')
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await click('进入设计器')
  await click('AI 创作')
  await page.locator('.writing-tasks').getByText('新建页面', { exact: true }).click()
  await page.getByLabel('创作要求').fill('为摄影工作室做预约和咨询网站')
  await button('规划整站').press('Enter')
  await map.waitFor()
  await button('上移 联系咨询').press('Enter')
  await click('移出规划 常见问题')
  await click('手动导入')
  const request = await page.locator('.creation-request').textContent()
  assert.ok(!request.includes('山野建筑事务所'))
  const design = JSON.parse(request.split('访客目标与匿名设计上下文（仅作参考）：')[1].split('\n')[0])
  assert.deepEqual(design.outline.sitemap.map(p => p.name), ['首页', '精选作品', '联系咨询', '在线预约'])
  const pages = design.outline.sitemap.map(({ name, kinds }) => ({
    name, blocks: kinds.map(kind => ({ kind, title: kind === 'nav' ? '摄影' : name, description: '' })),
  }))
  const input = page.getByLabel('提案 JSON')
  await input.fill(JSON.stringify({ pages: pages.slice(1) }))
  await click('审阅提案')
  await page.getByText(/回复的页名或顺序/).waitFor()
  assert.ok(await button('应用所选').isDisabled())
  await input.fill(JSON.stringify({ pages }))
  await click('审阅提案')
  await page.locator('.plan-paper').waitFor()
  assert.match(await map.innerText(), /按钮 → 在线预约/)
  await click('快速草拟')
  await click('预览草案')
  await click('排除整页 在线预约')
  assert.match(await map.innerText(), /按钮 → 联系咨询/)
  assert.doesNotMatch(await map.innerText(), /在线预约/)
  await click('手机提案')
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    const fits = await page.locator('.plan-body,.site-map,.map-row,.map-head,.plan-paper').evaluateAll(nodes =>
      nodes.length && nodes.every(n => n.clientWidth > 0 && n.scrollWidth <= n.clientWidth + 1))
    assert.ok(fits, width + 'px 横向溢出')
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const before = await sheet.innerText()
  await page.getByRole('button', { name: /^应用所选 · / }).click()
  await map.waitFor({ state: 'hidden' })
  const applied = await sheet.innerText()
  assert.notEqual(applied, before)
  assert.match(applied, /联系咨询/)
  await click('撤销')
  assert.equal(await sheet.innerText(), before)
  await click('重做')
  assert.equal(await sheet.innerText(), applied)
  assert.deepEqual(errors, [])
  console.log('通过：规划、键盘调序、请求与导入、排除后重定向、320–1440px、应用撤销重做')
} finally {
  await browser.close()
}
