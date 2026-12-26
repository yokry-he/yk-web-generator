import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const desktop = { width: 1440, height: 920 }
  const context = await browser.newContext({ viewport: desktop, reducedMotion: 'reduce', serviceWorkers: 'block' })
  const errors = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) errors.push(url.pathname)
    return url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(7000)
  const modal = page.locator('.dataset-modal')
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const field = name => modal.getByLabel(name, { exact: true })
  const feed = field('公开数据源标识')
  const select = field('CMS 公开集合')
  const simulation = modal.locator('.dataset-simulation')
  const fit = async () => {
    const overflow = await page.locator('.dataset-modal,.dataset-body,.dataset-section,.dataset-source,.dataset-simulation')
      .evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 1 ||
        node.getBoundingClientRect().right > innerWidth + 1).map(node => node.className))
    assert.deepEqual(overflow, [])
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await click('进入设计器')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  // 仅在全新上下文的演示副本中注入集合定义，不创建或读取 CMS 记录。
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const session = JSON.parse(localStorage.getItem(key))
    const project = session[session.space].find(item => item.name === '山野建筑事务所')
    const fields = [
      { key: 'internal', label: '内部备注', kind: 'body', required: false },
      { key: 'count', label: '数量', kind: 'number', required: true },
      { key: 'title', label: '名称', kind: 'text', required: true },
    ]
    project.design.collections = [
      { key: 'stock', name: '库存', fields, publish: { label: 'title', value: 'count' } },
      { key: 'notes', name: '说明', fields, publish: { label: 'title', value: 'internal' } },
      { key: 'draft', name: '未公开集合', fields },
    ]
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.reload()
  await page.locator('.layer-tab-label').last().click()
  await click('添加表格')
  await click('绑定数据集')
  await field('数据源').fill('[{"internal":"内部备注","count":7,"title":"按键匹配"}]')
  await select.click()
  await page.getByText('库存 · stock', { exact: true }).click()
  await simulation.getByText('按键匹配').waitFor()
  assert.equal(await simulation.getByText('内部备注').count(), 0)
  await click('清除绑定')
  await field('数据源').fill('[{"时间":"原快照","人数":7,"备注":"不保存"}]')
  await select.click()
  await page.getByText('说明 · notes', { exact: true }).waitFor()
  assert.equal(await page.getByText('未公开集合 · draft').count(), 0)
  await page.keyboard.type('stock')
  await page.keyboard.press('Enter')
  await modal.getByText('GET /api/public/datasets/stock').waitFor()
  assert.equal(await feed.inputValue(), 'stock')
  assert.deepEqual(await modal.locator('.grid-published').allInnerTexts(), ['CMS · title', 'CMS · count'])
  await simulation.getByText('原快照').waitFor()
  await field('响应样例').fill('[{"title":"仅模拟","internal":3}]')
  await modal.getByRole('alert').filter({ hasText: 'count' }).waitFor()
  assert.ok(await button('应用数据集').isDisabled())
  await field('响应样例').fill('[]')
  await simulation.getByText('暂无数据').waitFor()
  await field('响应样例').fill('[{"title":"仅模拟","count":3}]')
  await simulation.getByText('仅模拟').waitFor()
  await simulation.getByRole('radio', { name: '失败' }).click()
  await simulation.getByText('原快照').waitFor()
  await fit()
  await page.setViewportSize({ width: 320, height: 714 })
  await page.locator('.design-right').waitFor({ state: 'detached' })
  await fit()
  await click('清除绑定')
  assert.equal(await feed.inputValue(), '')
  assert.equal(await field('第 1 列名称').inputValue(), '时间')
  await feed.fill('draft')
  await modal.getByRole('alert').filter({ hasText: '未公开' }).waitFor()
  assert.ok(await button('应用数据集').isDisabled())
  await select.click()
  await page.getByText('库存 · stock', { exact: true }).click()
  await fit()
  await page.setViewportSize(desktop)
  await click('应用数据集')
  await page.locator('.design-sheet .widget-table').getByText('原快照').waitFor()
  await click('撤销')
  await button('绑定数据集').waitFor()
  await click('重做')
  await click('管理数据集')
  assert.equal(await feed.inputValue(), 'stock')
  assert.equal(await field('第 1 列名称').inputValue(), 'title')
  assert.equal(await field('第 2 列名称').inputValue(), 'count')
  assert.equal(await field('第 3 列名称').count(), 0)
  assert.equal(await field('响应样例').inputValue(), '')
  await click('清除绑定')
  await click('应用数据集')
  await modal.waitFor({ state: 'hidden' })
  await click('管理数据集')
  await simulation.getByText('原快照').waitFor()
  assert.equal(await feed.inputValue(), '')
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  await modal.waitFor({ state: 'hidden' })
  await page.locator('.layer-tab-label').last().click()
  await click('添加条形图')
  await click('绑定数据集')
  await feed.fill('notes')
  await modal.getByRole('alert').filter({ hasText: '数字类型' }).waitFor()
  assert.ok(await button('应用数据集').isDisabled())
  await feed.fill('stock')
  await field('数据源').fill('[{"internal":"不应显示","count":8,"title":"已映射"}]')
  await simulation.getByText('已映射').waitFor()
  await click('应用数据集')
  await page.locator('.design-sheet .widget-chart').getByText('已映射').waitFor()
  assert.deepEqual(errors, [])
  console.log('CMS 数据绑定通过：键盘、快照、样例与空错态、窄屏、撤销重做、解绑、图表类型和零业务请求。')
} finally {
  await browser.close()
}
