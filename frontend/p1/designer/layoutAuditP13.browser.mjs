import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  })
  const errors = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('非演示请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => errors.push(e.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const dialog = page.getByRole('dialog', { name: '布局检查' })
  const fits = async () => {
    const areas = dialog.locator('.audit-body,.audit-filter,.audit-tab,.audit-summary,.advisor,.advisor-item,.audit-review,.audit-changes,.audit-batch')
    assert.deepEqual(await areas.evaluateAll(nodes => nodes.filter(el => el.clientWidth &&
      (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
    ).map(el => el.className)), [])
  }
  const open = async () => {
    await click('画布设置')
    await click('布局检查')
    await dialog.getByText('移动端横排溢出', { exact: true }).waitFor()
  }
  const advise = async () => {
    await click('AI 审阅摘要')
    const summary = await dialog.getByRole('textbox', { name: '脱敏问题摘要' }).inputValue()
    assert.doesNotMatch(summary, /private|内部/)
    const keys = [...new Set(summary.match(/\bL\d+\b/g))]
    await click('获取 AI 建议')
    await click('手动导入')
    await dialog.getByRole('textbox', { name: '提案 JSON' }).fill(JSON.stringify({
      reviews: keys.map(key => ({ key, advice: '核对窄屏阅读体验与行距' })),
    }))
    await click('审阅提案')
    await dialog.locator('.advisor').waitFor()
    await fits()
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await click('进入设计器')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const data = JSON.parse(localStorage.getItem(key))
    const project = data[data.space].find(item => item.name === '山野建筑事务所')
    const copy = id => ({ id, kind: 'text', text: '内部' + id + '\n多行正文', style: { fontSize: 16, lineHeight: 1.1 }, children: [] })
    const row = { id: 'private-row', kind: 'section', text: '内部横排', style: { direction: 'row', gap: 12 },
      children: ['a', 'b'].map(id => ({ ...copy(id), text: '内容', style: { widthMode: 'fixed', widthPx: 260 } })) }
    const nodes = [row, copy('private-body'), { ...copy('locked'), locked: true },
      { ...copy('bound'), tokenRefs: [{ field: 'lineHeight', tokenId: 'reading' }] }]
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes }],
      styleTokens: [{ id: 'reading', name: '行高', kind: 'lineHeight', value: 1.1 }] }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  await click('移动端')
  await open()
  await dialog.getByText(/^无障碍 · 3/).click()
  await advise()
  assert.equal(await dialog.locator('.advisor-note').count(), 2)
  const body = page.locator('.design-sheet [data-node-id="private-body"]')
  await dialog.locator('.advisor-item').filter({ hasText: '内部private-body' }).getByRole('button').press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await body.getAttribute('aria-current'), 'true')
  await page.setViewportSize({ width: 320, height: 720 })
  await open()
  await advise()
  await button('按建议选中 · 0 / 2').press('Enter')
  await click('预览所选 · 2')
  await dialog.getByText('正文行高：1.1 → 1.5 倍').waitFor()
  const wrap = root => page.locator(root + ' [data-node-id="private-row"]').evaluate(el => getComputedStyle(el).flexWrap)
  assert.equal(await wrap('.design-sheet'), 'nowrap')
  assert.equal(await wrap('.audit-review'), 'wrap')
  await fits()
  await dialog.getByText('原稿', { exact: true }).click()
  assert.equal(await wrap('.audit-review'), 'nowrap')
  await dialog.getByText('提案', { exact: true }).click()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await button('按建议选中 · 2 / 2').waitFor()
  const box = dialog.getByRole('checkbox', { name: /^建议修复：.*正文行距过紧/ })
  await box.press('Space')
  await button('预览所选 · 1').waitFor()
  await box.press('Space')
  await click('预览所选 · 2')
  await click('确认修复 · 2')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await wrap('.design-sheet'), 'wrap')
  assert.equal(await body.evaluate(el => getComputedStyle(el).lineHeight), '24px')
  await click('画布设置')
  await click('布局检查')
  await dialog.getByText(/^无障碍 · 2/).waitFor()
  assert.equal(await dialog.getByText('移动端横排溢出', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('撤销')
  assert.equal(await wrap('.design-sheet'), 'nowrap')
  assert.equal(await body.evaluate(el => getComputedStyle(el).lineHeight), '17.6px')
  assert.deepEqual(errors, [])
  console.log('通过：桌面与 320px、匿名建议、真实定位、锁定与令牌、键盘勾选、原稿对照、取消、确认、复检、整批撤销')
} finally {
  await browser.close()
}
