// 在独立的演示存储中创建临时项目，禁止访问业务接口和外站。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const desktop = { width: 1440, height: 920 }
  const context = await browser.newContext({ viewport: desktop, reducedMotion: 'reduce', serviceWorkers: 'block' })
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('检测到非演示请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const text = (name) => page.getByText(name, { exact: true })
  const field = (name) => page.getByLabel(name, { exact: true })
  const sheet = page.locator('.design-sheet')
  const layer = (id) => sheet.locator('[data-node-id="' + id + '"]').first()
  const panel = page.locator('.instance-panel')
  const combo = page.locator('.state-body')
  const copy = layer('card-copy')
  const preview = combo.locator('.sample-sheet')
  const saved = () => page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  const fits = async () => {
    const targets = page.locator('.state-body,.state-controls,.state-preview,.variant-editor,.variant-conflict,' +
      '.instance-panel,.variant-panel,.diff-panel,.diff-filter,.diff-review,.prop-row,.diff-row')
    const bad = await targets.evaluateAll((items) => items.filter((item) => {
      const box = item.getBoundingClientRect()
      return box.width && (box.left < -1 || box.right > innerWidth + 1 || item.scrollWidth > item.clientWidth + 1)
    }).map((item) => item.className))
    assert.deepEqual(bad, [])
  }
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await text('空白项目').first().click()
  await field('项目名称').fill('状态组合验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await saved()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const session = JSON.parse(localStorage.getItem(key))
    const project = session[session.space].find((item) => item.name === '状态组合验收')
    const node = (id, kind, text, extra = {}) => ({ id, kind, text, style: {}, children: [], ...extra })
    const badge = node('badge', 'button', '查看', {
      reusable: true, style: { disabledBackground: '#777777' },
      componentProps: [{ id: 'action', kind: 'text', targetId: 'badge', name: '操作文案' }],
      variants: [{ id: 'green', name: '绿色', style: { background: '#225522' } }],
    })
    const source = node('card', 'section', '活动卡片', {
      reusable: true, allowNested: true, style: { padding: 20 },
      children: [
        node('title', 'heading', '默认标题'),
        node('details', 'section', '介绍', { children: [node('body', 'text', '更多内容')] }),
        node('inner', 'instance', '', { sourceId: 'badge', customText: '报名' }),
      ],
      variants: [
        { id: 'light', name: '浅色', style: { background: '#eeeeee', radius: 0 } },
        { id: 'dark', name: '深色', style: { background: '#113344', radius: 12, color: '#ffffff' } },
      ],
      componentProps: [
        { id: 'show', kind: 'visible', targetId: 'details', name: '显示介绍' },
        { id: 'name', kind: 'text', targetId: 'title', name: '活动名称' },
      ],
    })
    const instance = node('card-copy', 'instance', '', {
      sourceId: 'card', variantId: 'light', style: { padding: 12 }, mobile: { radius: 5 },
      textOverrides: [{ id: 'title', text: '原有标题' }, { id: 'body', text: '详情覆盖' }],
    })
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'main', name: '首页', nodes: [source, instance, badge] }] }
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.reload()
  await layer('card').click({ position: { x: 8, y: 8 } })
  await click('组合变体')
  await text('基础 0px').click()
  await field('变体名称').fill('深色直角')
  await fits()
  await click('应用变体')
  await text('3 / 8').waitFor()
  await copy.click()
  await click('组合状态')
  await combo.getByText('深色直角', { exact: true }).click()
  await combo.getByLabel('属性：活动名称', { exact: true }).fill('周末工作坊')
  await combo.getByLabel('显示：显示介绍').click()
  await preview.getByText('周末工作坊').waitFor()
  assert.ok(await preview.getByText('报名').isVisible())
  assert.equal(await preview.getByText('详情覆盖').isVisible(), false)
  await combo.getByText('当前实例').click()
  await preview.getByText('原有标题').waitFor()
  await combo.getByText('组合预览').click()
  await preview.getByText('周末工作坊').waitFor()
  assert.ok(await copy.getByText('原有标题').isVisible())
  await fits()
  await click('应用组合')
  await copy.getByText('周末工作坊').waitFor()
  assert.equal(await copy.getByText('详情覆盖').isVisible(), false)
  const style = await copy.locator('.yk-canvas-section').first().evaluate((el) => {
    const css = getComputedStyle(el)
    return [css.backgroundColor, css.borderTopLeftRadius, css.paddingTop]
  })
  assert.deepEqual(style, ['rgb(17, 51, 68)', '0px', '12px'])
  await click('撤销')
  await copy.getByText('原有标题').waitFor()
  await copy.getByText('详情覆盖').waitFor()
  await click('重做')
  await copy.getByText('周末工作坊').waitFor()

  await click('锁定图层')
  await panel.locator('.diff-summary').click()
  assert.ok(await button('还原：外观变体').isDisabled())
  await click('组合状态')
  assert.ok(await button('应用组合').isDisabled())
  assert.ok(await combo.getByLabel('属性：活动名称', { exact: true }).isDisabled())
  await page.keyboard.press('Escape')
  await combo.waitFor({ state: 'hidden' })
  await click('解锁图层')
  await layer('inner').click()
  await panel.getByText(/关联 1 个外层实例/).waitFor()
  await click('组合状态')
  await combo.getByLabel('属性：操作文案', { exact: true }).fill('已结束')
  await combo.locator('[aria-label="组合按钮模式"]').click()
  await page.getByRole('listbox', { name: '组合按钮模式' }).getByRole('option', { name: '禁用', exact: true }).click()
  await preview.locator('[data-button-state="disabled"]').waitFor()
  await click('应用组合')
  await copy.getByText('已结束').waitFor()
  await click('撤销')
  await copy.getByText('报名').waitFor()
  await panel.locator('.diff-summary').click()
  await click('还原：属性 · 操作文案（旧文案）')
  await page.locator('.diff-review').getByText(/关联 1 个外层实例/).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.diff-review').waitFor({ state: 'hidden' })
  await copy.getByText('报名').waitFor()

  await copy.click()
  await page.setViewportSize({ width: 320, height: 720 })
  await click('属性面板')
  await click('组合状态')
  await combo.getByText('浅色', { exact: true }).click()
  await fits()
  await click('取消')
  await combo.waitFor({ state: 'hidden' })
  await panel.locator('.diff-summary').click()
  await field('搜索覆盖差异').fill('不存在')
  await text('无匹配覆盖').waitFor()
  await click('清除筛选')
  await panel.locator('[aria-label="筛选覆盖类型"]').click()
  await page.getByRole('option', { name: '命名属性 · 2' }).click()
  await text('全选 2 项').click()
  await click('还原所选（2）')
  await text('还原 2 项，保留 4 项').waitFor()
  await fits()
  await button('确认还原').press('Enter')
  await text('覆盖差异 · 4 项').waitFor()
  await fits()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await page.setViewportSize(desktop)
  await copy.getByText('默认标题').waitFor()
  await copy.getByText('详情覆盖').waitFor()
  await click('撤销')
  await copy.getByText('周末工作坊').waitFor()
  assert.equal(await copy.getByText('详情覆盖').isVisible(), false)
  await click('重做')
  await copy.getByText('默认标题').waitFor()
  await saved()
  await page.reload()
  await copy.getByText('默认标题').waitFor()
  await copy.getByText('详情覆盖').waitFor()
  assert.deepEqual(errors, [])
  console.log('组件状态通过：变体冲突、组合预览、嵌套、锁定、筛选还原、撤销重做、保存重开、1440/320px。')
} finally {
  await browser.close()
}
