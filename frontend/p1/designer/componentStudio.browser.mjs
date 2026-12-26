// 在独立演示上下文中预置两个项目，不读取账号数据。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, reducedMotion: 'reduce' })
const page = await context.newPage()
page.setDefaultTimeout(8000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
await context.route('**/*', route => {
  const url = new URL(route.request().url())
  return url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort()
})
const byText = text => page.getByText(text, { exact: true }).first()
const button = name => page.getByRole('button', { name, exact: true })
const click = name => button(name).click()
const sheet = page.locator('.design-sheet')
const panel = page.locator('.reuse-content')
const title = sheet.locator('[data-node-id="heading"]').first()
const update = panel.locator('.component-update')
async function fit(selector) {
  const over = await page.locator(selector).evaluateAll(items => items.filter(el =>
    el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1
  ).map(el => el.className))
  assert.deepEqual(over, [])
}
async function select(label, query) {
  const input = page.getByLabel(label, { exact: true })
  await input.fill(query)
  await input.press('Enter')
}

try {
  await page.goto('http://localhost:5182/p1/')
  await byText('山野建筑事务所').click()
  await click('进入设计器')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const session = JSON.parse(localStorage.getItem(key))
    const projects = session[session.space]
    const project = projects.find(item => item.name === '山野建筑事务所')
    function design(remote) {
      const heading = { id: 'heading', kind: 'heading', text: remote ? '新版标题' : '本地标题', style: {}, children: [] }
      const slot = { id: 'slot', kind: 'section', text: '介绍', style: {}, children: [], hidden: true }
      const root = {
        id: 'source', kind: 'section', text: '卡片源', reusable: true, style: { padding: 24 }, children: [heading, slot],
        componentProps: [
          { id: 'title', kind: 'text', targetId: 'heading', name: '主标题' },
          { id: 'visible', kind: 'visible', targetId: 'slot', name: '显示简介' },
        ],
        variants: [
          { id: 'v1', name: '圆角', style: remote ? { radius: 20 } : { radius: 8, opacity: 80 } },
          { id: 'v2', name: '强调', style: { background: '#003355', radius: 12 } },
          { id: 'v3', name: '边框', style: { borderWidth: 2, radius: 16 } },
        ],
      }
      const copy = { id: 'copy', kind: 'instance', name: '定制卡片', text: '', children: [],
        sourceId: root.id, variantId: 'v1', style: { radius: 0 }, propValues: [{ id: 'title', value: '保留原文' }] }
      return { schemaVersion: 2, pages: [{ id: 'main', name: '首页', nodes: [root, copy] }] }
    }
    project.pages = ['首页']
    project.design = design(false)
    projects.push({ ...project, id: 'source-library', name: '新版来源', design: design(true) })
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.reload()
  await title.click()
  await click('选中上一级')
  await click('变体矩阵')
  await click('圆角 叠加 强调')
  await click('强调 叠加 边框')
  await click('全部基础优先')
  await fit('.matrix-content,.matrix-pair')
  await page.setViewportSize({ width: 320, height: 800 })
  await fit('.matrix-content,.matrix-pair')
  await button('新增 2 个变体').press('Enter')
  await page.setViewportSize({ width: 1440, height: 920 })
  await byText('5 / 8').waitFor()
  await click('撤销')
  await byText('3 / 8').waitFor()
  await click('重做')
  await byText('5 / 8').waitFor()
  await click('项目组件库')
  await panel.locator('.slot-summary').click()
  await click('批量设置插槽')
  await byText('全选可用插槽（2）').click()
  await click('固定源值（2）')
  await panel.getByText('已固定：隐藏').waitFor()
  await click('插入关联实例')
  await panel.waitFor({ state: 'hidden' })
  await click('组合状态')
  await click('批量设置插槽')
  await byText('恢复跟随').click()
  await byText('全选可用插槽（2）').click()
  await click('恢复跟随（2）')
  await byText('待应用 2 项').waitFor()
  await click('应用组合')
  await page.locator('.state-dialog').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 320, height: 800 })
  await click('项目组件库')
  await panel.getByText('其他项目', { exact: true }).click()
  await panel.locator('[aria-label="选择来源项目"]').click()
  await select('搜索来源项目', '新版来源')
  await byText('更新已有组件').click()
  await panel.locator('[aria-label="更新目标组件"]').click()
  await select('搜索更新目标', '卡片源')
  await click('选取可用项（2）')
  await update.getByText(/不透明度：80%/).click()
  await update.getByText('保留相关局部覆盖 · 1 个直接实例').waitFor()
  await update.locator('.sample-sheet').getByText('新版标题').waitFor()
  await byText('更新前').click()
  await update.locator('.sample-sheet').getByText('本地标题').waitFor()
  await byText('更新后').click()
  await update.locator('[aria-label="更新预览对象"]').click()
  await select('搜索预览变体或实例', '圆角')
  const sample = update.locator('.sample-sheet .yk-canvas-section').first()
  const appearance = () => sample.evaluate(el => [el.style.borderRadius, el.style.opacity])
  assert.deepEqual(await appearance(), ['20px', '0.8'])
  await byText('更新前').click()
  assert.deepEqual(await appearance(), ['8px', '0.8'])
  await byText('更新后').click()
  await update.locator('[aria-label="更新预览对象"]').click()
  await select('搜索预览变体或实例', '定制卡片')
  await update.locator('.sample-sheet').getByText('保留原文').waitFor()
  assert.equal((await appearance())[0], '0px')
  await update.getByText('实例优先：主标题、圆角').waitFor()
  await fit('.component-update,.update-difference,.sample-frame,.saved-review,.reuse-content')
  await button('应用所选更新（2）').press('Enter')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await title.textContent(), '新版标题')
  await sheet.getByText('保留原文').waitFor()
  await click('撤销')
  assert.equal(await title.textContent(), '本地标题')
  await click('重做')
  assert.equal(await title.textContent(), '新版标题')
  assert.deepEqual(errors, [])
  console.log('矩阵批量新增、插槽固定与恢复、跨项目字段保留、实例前后对照、撤销重做和 320px 布局通过')
} finally {
  await browser.close()
}
