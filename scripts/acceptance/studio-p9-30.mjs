// 仅使用隔离演示存储。深层同名图层同时覆盖搜索结果和图层树的虚拟滚动。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: true,
  })
  const errors = []
  const origin = 'http://localhost:5182'
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('意外的外站或业务请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const search = page.getByLabel('搜索图层', { exact: true })
  const status = page.locator('.layer-search-status')
  const row = id => page.locator('[data-layer-id="' + id + '"]')
  const layer = id => page.locator('.design-sheet [data-node-id="' + id + '"]')
  const treeTop = async () => {
    await page.locator('.layer-tree-area').hover()
    await page.mouse.wheel(0, -3000)
    await row('outer').waitFor()
  }
  const selected = async id => {
    await page.locator('.design-sheet .yk-canvas-selected[data-node-id="' + id + '"]').waitFor()
    await page.locator('[data-layer-id="' + id + '"][aria-selected="true"]').waitFor()
  }
  const fits = async () => {
    const bad = await page.locator('.layer-panel,.layer-navigation,.layer-isolation,.layer-search,.layer-hit,.layer-row')
      .evaluateAll(items => items.filter(item => {
        const rect = item.getBoundingClientRect()
        return rect.width && (rect.left < -1 || rect.right > innerWidth + 1 || item.scrollWidth > item.clientWidth + 1)
      }).map(item => item.className))
    assert.deepEqual(bad, [])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.goto(origin + '/p1/')
  await button('新建项目').first().waitFor()
  const id = await page.evaluate(async () => {
    const { makeProject, persist } = await import('/p1/studio.ts')
    const { validateBackup } = await import('/p1/recovery/backup.ts')
    const project = makeProject('隔离与定位', 2, 'custom', 0, 'v2', true)
    const leaf = id => ({ id, kind: 'text', text: '同名正文', children: [], style: {} })
    const section = (id, text, children) => ({ id, text, kind: 'section', children, style: { padding: 8 } })
    const deep = section('deep', '内容', Array.from({ length: 48 }, (_, i) => leaf('item' + i)))
    const inner = section('inner', '作品与服务详情'.repeat(6), [deep])
    const outer = section('outer', '作品', [inner, leaf('sibling')])
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [outer, leaf('end')] }] }
    validateBackup(project)
    if (!await persist(project)) throw new Error('隔离演示保存失败')
    return project.id
  })
  await page.reload()
  await page.goto(origin + '/p1/#/design/' + id)
  await search.fill('同名正文')
  await status.filter({ hasText: '50 项' }).waitFor()
  await row('outer').locator('.layer-isolate-button').press('Enter')
  await button('退出隔离').waitFor()
  assert.equal(await search.inputValue(), '')
  await row('inner').locator('.layer-isolate-button').click()
  assert.equal(await row('outer').count(), 0)
  assert.equal(await row('inner').getAttribute('aria-level'), '1')
  await search.fill('同名正文')
  await status.filter({ hasText: '48 项' }).waitFor()
  await fits()
  await search.press('ArrowUp')
  await selected('item47')
  assert.equal(await status.innerText(), '48/48')
  await page.locator('.layer-hit[aria-current="true"]').waitFor()
  await search.press('Escape')
  await search.press('Escape')
  await button('定位隔离容器：作品').waitFor()
  await click('退出隔离')
  assert.equal(await search.inputValue(), '同名正文')
  await selected('item47')
  await search.fill('#1.1.1.1')
  await page.locator('.layer-hit').click()
  await selected('item0')
  await search.fill('')
  await treeTop()
  await row('inner').locator('.layer-isolate-button').click()
  await selected('item0')
  await layer('end').click()
  await selected('end')
  assert.equal(await button('退出隔离').count(), 0)
  await search.fill('作品与服务')
  await search.press('Enter')
  await search.press('Escape')
  await row('inner').locator('.layer-isolate-button').click()
  await page.locator('.layer-tab-label').getByText('添加', { exact: true }).click()
  await click('添加标题')
  await layer('inner').locator('.yk-canvas-heading').waitFor()
  await click('撤销')
  await layer('inner').locator('.yk-canvas-heading').waitFor({ state: 'detached' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 740 })
    await button('页面与图层').tap()
    await treeTop()
    await row('outer').locator('.layer-isolate-button').tap()
    await row('inner').locator('.layer-isolate-button').tap()
    await search.fill('同名正文')
    await status.filter({ hasText: width === 390 ? '48 项' : '1/48' }).waitFor()
    await fits()
    await page.locator('.layer-hit').first().tap()
    await selected('item0')
    await search.press('Escape')
    await search.press('Escape')
    await button('定位隔离容器：作品').waitFor()
    await button('退出隔离').tap()
    await search.press('Escape')
    await search.waitFor({ state: 'hidden' })
  }
  assert.deepEqual(errors, [])
  console.log('P9.30 通过：嵌套隔离、深层定位、搜索返回、画布改选、插入撤销、1440/390/320px。')
} finally {
  await browser.close()
}
