import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, reducedMotion: 'reduce' })
const page = await context.newPage()
page.setDefaultTimeout(6000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
await context.route('**/*', (route) => {
  const url = new URL(route.request().url())
  return url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort()
})
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const panel = page.locator('.reuse-content')
const sheet = page.locator('.design-sheet')
const input = (name) => page.locator('input[aria-label="' + name + '"]')
const title = sheet.locator('[data-node-id="heading"]').first()
async function fits() {
  const overflow = await panel.evaluate((el) =>
    [el, ...el.querySelectorAll('.impact,.slot-row,.component-update,.update-difference,.sample-frame,.saved-review')]
      .filter((item) => item.scrollWidth > item.clientWidth + 1 || item.getBoundingClientRect().right > innerWidth + 1)
      .map((item) => item.className))
  assert.deepEqual(overflow, [])
}

try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await input('项目名称').fill('组件组合验证')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  // 只在本次隔离上下文预置两个演示项目和一份本机修订。
  await page.evaluate(async () => {
    const { cachePrevious } = await import('/p1/history/local.ts')
    const key = 'yk-p1-design-v1'
    const session = JSON.parse(localStorage.getItem(key))
    const projects = session[session.space]
    const project = projects.find((item) => item.name === '组件组合验证')
    function design(text) {
      const heading = { id: 'heading', kind: 'heading', text, style: {}, children: [] }
      const slot = { id: 'slot', kind: 'section', text: '内容区', style: { padding: 24 }, children: [heading] }
      const root = {
        id: 'source', kind: 'section', text: '卡片源', reusable: true, style: { padding: 24 }, children: [slot],
        componentProps: [{ id: 'prop', kind: 'text', targetId: 'heading', name: '主标题' }],
        variants: [
          { id: 'v1', name: '圆角', style: { radius: 8, opacity: 80 } },
          { id: 'v2', name: '强调', style: { background: '#003355', radius: 12 } },
        ],
      }
      const badge = { id: 'badge', kind: 'button', text: '标记', reusable: true, style: {}, children: [] }
      return { schemaVersion: 2, pages: [{ id: 'main', name: '首页', nodes: [root, badge] }] }
    }
    project.pages = ['首页']
    project.design = design('当前标题')
    const source = { ...project, id: 'source-library', name: '修订来源', design: design('新版标题') }
    projects.push(source)
    await cachePrevious(session.space, { ...source, updated: source.updated - 5000, design: design('历史标题') })
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.reload()
  await title.click()
  await click('选中上一级')
  await click('选中上一级')
  await click('组合变体')
  await page.getByText('叠加值优先：圆角').waitFor()
  await input('变体名称').fill('复合外观')
  await click('应用变体')
  await page.getByText('3 / 8', { exact: true }).waitFor()
  await click('项目组件库')
  await panel.locator('.slot-summary').click()
  await page.getByLabel('插槽文本：主标题', { exact: true }).fill('实例自定标题')
  await panel.locator('.sample-sheet').getByText('实例自定标题').waitFor()
  await click('插入关联实例')
  await panel.waitFor({ state: 'hidden' })
  await sheet.getByText('实例自定标题').waitFor()
  await click('项目组件库')
  await panel.locator('.impact-summary').click()
  await panel.getByText(/1 项覆盖/).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await sheet.locator('[data-node-id="source"]').first().click({ position: { x: 8, y: 8 } })
  await click('项目组件库')
  await panel.locator('[aria-label="搜索项目组件"]').first().click()
  await input('搜索项目组件').fill('标记')
  await input('搜索项目组件').press('Enter')
  await panel.locator('[aria-label="嵌入目标插槽"]').click()
  await page.getByText('1 · 内容区', { exact: true }).click()
  await click('嵌入选中源容器')
  await panel.waitFor({ state: 'hidden' })
  await sheet.locator('[data-node-id="slot"] > .yk-canvas-instance').first().waitFor()
  await click('撤销')
  assert.equal(await sheet.locator('[data-node-id="slot"] > .yk-canvas-instance').count(), 0)
  await page.setViewportSize({ width: 320, height: 780 })
  await click('项目组件库')
  await panel.getByText('其他项目', { exact: true }).click()
  await panel.locator('[aria-label="选择来源项目"]').click()
  await input('搜索来源项目').fill('修订来源')
  await input('搜索来源项目').press('Enter')
  await panel.getByText('新版标题').waitFor()
  await click('查看来源版本')
  await panel.locator('[aria-label="选择来源版本"]').click()
  await page.getByText(/^修订 1 ·/).click()
  await panel.getByText('历史标题').waitFor()
  await panel.getByText('更新已有组件', { exact: true }).click()
  await panel.locator('[aria-label="更新目标组件"]').click()
  await input('搜索更新目标').fill('卡片源')
  await input('搜索更新目标').press('Enter')
  await panel.getByText('属性 · 主标题', { exact: true }).click()
  await panel.locator('.component-update .sample-sheet').getByText('历史标题').waitFor()
  await fits()
  await button('应用所选更新（1）').press('Enter')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await title.textContent(), '历史标题')
  await sheet.getByText('实例自定标题').waitFor()
  await click('撤销')
  assert.equal(await title.textContent(), '当前标题')
  await click('重做')
  assert.equal(await title.textContent(), '历史标题')
  assert.deepEqual(errors, [])
  console.log('已验证组合变体、内容插槽、影响范围、嵌套、来源历史、窄屏选择性更新与撤销重做')
} finally {
  await browser.close()
}
