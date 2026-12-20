// 两个插槽引用同一个按钮源；从另一页的外层副本定位，验证预览不会写入真实节点。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const desktop = { width: 1440, height: 900 }
  const context = await browser.newContext({ viewport: desktop, serviceWorkers: 'block', reducedMotion: 'reduce' })
  const origin = 'http://localhost:5182'
  const errors = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('意外的业务或外站请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const text = name => page.getByText(name, { exact: true })
  const sheet = page.locator('.design-sheet')
  const selected = id => sheet.locator('.yk-canvas-selected[data-node-id="' + id + '"]')
  const combo = page.locator('.state-body')
  const preview = combo.locator('.sample-sheet')
  const review = page.locator('.diff-review')
  const restored = review.locator('.sample-sheet')
  const fits = async () => {
    const bad = await page.locator('.state-body,.state-controls,.state-preview,.state-diff,.nested-detail,' +
      '.prop-row,.instance-reset-preview,.diff-review,.sample-toolbar,.slot-row').evaluateAll(items =>
      items.filter(item => item.clientWidth && item.scrollWidth > item.clientWidth + 1).map(item => item.className))
    assert.deepEqual(bad, [])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.goto(origin + '/p1/')
  await button('新建项目').first().waitFor()
  const id = await page.evaluate(async () => {
    const { makeProject, persist } = await import('/p1/studio.ts')
    const { validateBackup } = await import('/p1/recovery/backup.ts')
    const project = makeProject('插槽与变体', 2, 'custom', 0, 'v2', true)
    const node = (id, kind, text, extra = {}) => ({ id, kind, text, style: {}, children: [], ...extra })
    const source = node('source', 'button', '报名', {
      reusable: true, variants: [{ id: 'green', name: '青绿', style: { background: '#225533', radius: 8 } }],
      componentProps: [{ id: 'caption', kind: 'text', targetId: 'source', name: '操作文字' }],
    })
    const card = node('card', 'section', '卡片', {
      reusable: true, allowNested: true, style: { padding: 12, gap: 8 },
      children: [
        node('title', 'heading', '活动标题'),
        node('area', 'section', '操作区', {
          children: [
            node('first', 'instance', '', { sourceId: 'source', customText: '旧报名' }),
            node('second', 'instance', '', { sourceId: 'source', customText: '另一个入口' }),
          ],
        }),
      ],
      componentProps: [
        { id: 'name', kind: 'text', name: '名称', targetId: 'title' },
        { id: 'visible', kind: 'visible', name: '操作区', targetId: 'area' },
      ],
    })
    const copy = node('copy', 'instance', '', { sourceId: 'card' })
    project.pages = ['首页', '来源']
    project.design = { schemaVersion: 2, pages: [
      { id: 'home', name: '首页', nodes: [copy] }, { id: 'components', name: '来源', nodes: [card, source] },
    ] }
    validateBackup(project)
    if (!await persist(project)) throw new Error('演示项目保存失败')
    return project.id
  })
  await page.reload()
  await page.goto(origin + '/p1/#/design/' + id)
  await sheet.locator('[data-node-id="copy"]').click()
  await selected('copy').waitFor()
  await page.locator('.nested-summary').click()
  await page.locator('.nested-detail').getByText(/卡片 \/ 操作区/).waitFor()
  await page.locator('.nested-detail').getByText(/旧报名/).waitFor()
  await fits()
  await click('定位嵌套实例')
  await selected('first').waitFor()
  await click('组合状态')
  await text('在外层组件中预览').click()
  await preview.getByText('另一个入口').waitFor()
  await combo.getByText('青绿', { exact: true }).click()
  const caption = combo.getByLabel('属性：操作文字', { exact: true })
  await caption.fill('预约')
  await preview.getByText('预约', { exact: true }).waitFor()
  assert.equal(await selected('first').innerText(), '旧报名')
  await text('待应用 2 项').waitFor()
  await click('撤回改动：操作文字')
  await preview.getByText('旧报名').waitFor()
  await text('待应用 1 项').waitFor()
  const color = () => preview.locator('[data-node-id="first"] .yk-canvas-button')
    .evaluate(el => getComputedStyle(el).backgroundColor)
  assert.equal(await color(), 'rgb(34, 85, 51)')
  await click('撤回全部改动')
  assert.ok(await button('应用组合').isDisabled())
  await combo.getByText('青绿', { exact: true }).click()
  await caption.fill('预约')
  await combo.getByText('当前实例').click()
  await preview.getByText('旧报名').waitFor()
  await combo.getByText('组合预览').click()
  await fits()
  await click('应用组合')
  await selected('first').getByText('预约').waitFor()
  await sheet.getByText('另一个入口').waitFor()
  await click('撤销')
  await selected('first').getByText('旧报名').waitFor()
  await click('重做')
  await selected('first').getByText('预约').waitFor()

  await page.setViewportSize({ width: 320, height: 740 })
  await click('属性面板')
  await click('组合状态')
  await text('在外层组件中预览').click()
  await caption.fill('未提交')
  await preview.getByText('未提交').waitFor()
  await fits()
  await click('取消')
  await combo.waitFor({ state: 'hidden' })
  await page.locator('.diff-summary').click()
  await text('全选 2 项').click()
  await click('还原所选（2）')
  await restored.getByText('报名', { exact: true }).waitFor()
  await review.getByText('还原前', { exact: true }).click()
  await restored.getByText('预约', { exact: true }).waitFor()
  await fits()
  await click('取消')
  await review.waitFor({ state: 'hidden' })
  assert.equal(await selected('first').innerText(), '预约')
  await click('还原所选（2）')
  await restored.getByText('报名', { exact: true }).waitFor()
  await click('确认还原')
  await text('覆盖差异 · 0 项').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.instance-panel').waitFor({ state: 'hidden' })
  await page.setViewportSize(desktop)
  await selected('first').getByText('报名', { exact: true }).waitFor()
  await click('撤销')
  await selected('first').getByText('预约').waitFor()
  await click('重置属性：操作文字')
  await button('确认重置').waitFor()
  assert.equal(await selected('first').innerText(), '预约')
  await click('确认重置')
  await selected('first').getByText('报名', { exact: true }).waitFor()
  await sheet.getByText('另一个入口').waitFor()
  await click('撤销')
  await selected('first').getByText('预约').waitFor()
  await click('定位属性目标：操作文字')
  await selected('source').waitFor()
  await click('项目组件库')
  await page.locator('.slot-summary').click()
  const field = page.locator('.slot-input textarea').first()
  await field.fill('插槽预览')
  await page.locator('.slot-change').filter({ hasText: '插槽预览' }).waitFor()
  await click('重置全部插槽')
  await click('重置')
  await page.locator('.slot-change').waitFor({ state: 'detached' })
  assert.equal(await field.inputValue(), '')
  assert.deepEqual(errors, [])
  console.log('P9.33 通过：跨页插槽定位、外层变体预览、逐项撤回、还原对照、取消与撤销、1440/320px。')
} finally {
  await browser.close()
}
