import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, reducedMotion: 'reduce' })
const page = await context.newPage()
page.setDefaultTimeout(5500)
const errors = []
page.on('pageerror', error => errors.push(error.message))
await context.route('**/*', route => {
  const url = new URL(route.request().url())
  return url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort()
})
const button = name => page.getByRole('button', { name, exact: true })
const click = name => button(name).click()
const text = name => page.getByText(name, { exact: true }).first()
const width = width => page.setViewportSize({ width, height: 840 })
async function fit(selector) {
  const items = page.locator(selector)
  await items.first().waitFor()
  assert.deepEqual(await items.evaluateAll(nodes => nodes.filter(el => {
    const rect = el.getBoundingClientRect()
    return el.scrollWidth > el.clientWidth + 1 || rect.left < -1 || rect.right > innerWidth + 1
  }).map(el => el.className)), [])
}
try {
  await page.goto('http://localhost:5182/p1/')
  await text('山野建筑事务所').click()
  await click('进入设计器')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const session = JSON.parse(localStorage.getItem(key))
    const project = session[session.space].find(item => item.name === '山野建筑事务所')
    const title = { id: 'title', kind: 'heading', text: '内层标题', children: [], style: {} }
    const badge = { ...title, id: 'badge', reusable: true, text: '标志' }
    const slot = { ...title, id: 'slot', name: '角标', text: '', kind: 'instance', sourceId: 'badge' }
    const inner = { ...title, id: 'inner', kind: 'section', text: '内层', reusable: true, allowNested: true,
      children: [title, slot], componentProps: [{ id: 'caption', name: '主标题', kind: 'text', targetId: 'title' }] }
    const outer = { ...inner, id: 'outer', text: '外层', children: [inner], componentProps: [],
      variants: [
        { id: 'a', name: '基础', style: { radius: 0, opacity: 80 } },
        { id: 'b', name: '强调', style: { radius: 8, color: '#112233' } },
        { id: 'c', name: '描边', style: { radius: 16, borderWidth: 2 } },
      ] }
    const donor = { ...slot, id: 'donor', sourceId: 'inner', name: '已有实例',
      propValues: [{ id: 'caption', value: '同步标题' }] }
    const target = { ...slot, id: 'target', sourceId: 'inner', name: '目标实例',
      textOverrides: [{ id: 'title', text: '原有标题' }] }
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'main', name: '首页', nodes: [outer, badge, donor, target] }] }
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.reload()
  await page.locator('.design-sheet [data-node-id="title"]').first().click()
  await click('选中上一级')
  await click('选中上一级')
  await page.locator('.exposure-title').press('Enter')
  await page.locator('.exposure').getByText(/新增 主标题/).click()
  await fit('.exposure')
  await button('应用内层属性（1）').press('Enter')
  await button('重命名属性：主标题').waitFor()
  await click('撤销')
  await button('重命名属性：主标题').waitFor({ state: 'hidden' })
  await click('重做')
  await button('重命名属性：主标题').waitFor()
  await click('组合变体')
  await page.locator('[aria-label="追加变体"]').click()
  const extra = page.getByLabel('搜索追加变体', { exact: true })
  await extra.fill('描边')
  await extra.press('Enter')
  await text('已组合 3 个变体 · 1 项冲突').waitFor()
  await page.locator('.variant-conflict').getByText('基础 0px').click()
  await fit('.variant-editor,.variant-conflict')
  await width(320)
  await fit('.variant-editor,.variant-conflict')
  await button('应用变体').press('Enter')
  await width(1440)
  await text('4 / 8').waitFor()
  await click('编辑变体')
  assert.equal(await page.getByLabel('变体圆角', { exact: true }).inputValue(), '0')
  assert.equal(await page.getByLabel('变体边框宽度', { exact: true }).inputValue(), '2')
  await page.keyboard.press('Escape')
  await click('撤销')
  await text('3 / 8').waitFor()
  await click('重做')
  await text('4 / 8').waitFor()
  await click('项目组件库')
  await page.locator('.dependency-title').press('Enter')
  await text('2 个源 · 2 条关系').waitFor()
  await fit('.dependency-edge,.dependency-tools')
  await width(320)
  await fit('.dependency-edge,.dependency-tools')
  await button('定位依赖源：标志').press('Enter')
  await page.locator('.reuse-content').waitFor({ state: 'hidden' })
  await width(1440)
  await click('项目组件库')
  await page.locator('.dependency-title').press('Enter')
  await text('被依赖').click()
  await button('定位依赖源：外层').waitFor()
  await page.keyboard.press('Escape')
  const sheet = page.locator('.design-sheet')
  await sheet.locator('[data-node-id="target"]').first().click()
  await page.locator('.sync-title').press('Enter')
  const search = page.getByLabel('搜索同步来源实例', { exact: true })
  await search.fill('已有实例')
  await search.press('Enter')
  await text('原有标题 → 同步标题').click()
  await button('同步至当前实例（1）').press('Enter')
  await sheet.getByText('原有标题', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await sheet.getByText('同步标题', { exact: true }).count(), 2)
  await click('撤销')
  await sheet.getByText('原有标题', { exact: true }).first().waitFor()
  assert.deepEqual(errors, [])
  console.log('内层属性、实例同步、三变体组合、双向依赖定位、撤销重做、键盘与 320px 布局通过')
} finally {
  await browser.close()
}
