// 在新上下文中建立千层演示，验证增量更新的结果和交互，不计时。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(7000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('演示访问了非本地资源或业务接口')
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true })
  const text = (name) => page.getByText(name, { exact: true })
  const sheet = page.locator('.design-sheet')
  const title = sheet.locator('[data-node-id="n0"]')
  const sibling = sheet.locator('[data-node-id="n1"]')
  const color = (el) => el.evaluate((item) => getComputedStyle(item).color)
  const saved = () => page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await page.goto('http://localhost:5182/p1/')
  await btn('新建项目').first().click()
  await text('空白项目').first().click()
  await field('项目名称').fill('千层令牌验收')
  await page.locator('button[type="submit"]').click()
  await btn('新建项目').last().click()
  await btn('进入设计器').click()
  await saved()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const store = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const project = store[store.space].find((item) => String(item.id) === id)
    if (!project || location.pathname !== '/p1/') throw new Error('当前不是隔离演示项目')
    const children = Array.from({ length: 999 }, (_, i) => ({
      id: 'n' + i, kind: 'heading', text: i ? '图层 ' + i : '{{brand}}', style: { fontSize: 18 },
      mobile: i ? undefined : { color: '#334455' }, children: [],
      tokenRefs: [{ field: 'color', tokenId: i ? 'main' : 'accent' }],
    }))
    const group = { id: 'group', text: '', kind: 'section', style: { padding: 16, gap: 8 }, children }
    project.pages = ['首页']
    project.design = {
      schemaVersion: 2,
      variables: [{ key: 'brand', value: '原文' }],
      styleTokens: [
        { id: 'accent', name: '强调色', kind: 'color', value: '#123456' },
        { id: 'main', name: '正文色', kind: 'color', value: '#456789' },
      ],
      pages: [{ id: 'home', name: '首页', nodes: [group] }],
    }
    localStorage.setItem(key, JSON.stringify(store))
  })
  await page.reload()
  await title.waitFor()
  assert.equal(await sheet.locator('[data-node-id]').count(), 1000)
  assert.equal(await title.innerText(), '原文')
  assert.equal(await color(title), 'rgb(18, 52, 86)')
  const original = await sibling.elementHandle()
  await title.click()
  await field('标题').fill('修改后')
  await title.filter({ hasText: '修改后' }).waitFor()
  await btn('撤销').click()
  await title.filter({ hasText: '原文' }).waitFor()
  await btn('项目数据').click()
  await text('样式令牌').click()
  await btn('编辑令牌').click()
  assert.equal(await field('令牌名称').inputValue(), '强调色')
  await field('令牌值').fill('#abcdee')
  await btn('应用令牌').click()
  await btn('编辑令牌').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.token-panel').waitFor({ state: 'hidden' })
  assert.equal(await color(title), 'rgb(171, 205, 238)')
  assert.equal(await color(sibling), 'rgb(69, 103, 137)')
  await page.setViewportSize({ width: 390, height: 844 })
  await btn('移动端').click()
  assert.equal(await color(title), 'rgb(51, 68, 85)')
  await title.click()
  await title.press('F2')
  const editor = title.locator('.yk-canvas-input')
  await editor.fill('窄屏改字')
  await editor.press('Enter')
  await title.filter({ hasText: '窄屏改字' }).waitFor()
  await page.keyboard.press('Control+z')
  await title.filter({ hasText: '原文' }).waitFor()
  assert.equal(await color(title), 'rgb(51, 68, 85)')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
  await page.setViewportSize({ width: 1440, height: 900 })
  await btn('桌面端').click()
  assert.equal(await color(title), 'rgb(171, 205, 238)')
  assert.ok(await sibling.evaluate((el, previous) => el === previous, original))
  await saved()
  await page.reload()
  await title.waitFor()
  assert.equal(await color(title), 'rgb(171, 205, 238)')
  assert.deepEqual(errors, [])
  console.log('P9.40 通过：千层改字与撤销、令牌改色、390 行内编辑、断点覆盖、兄弟节点复用和重开。')
} finally {
  await browser.close()
}
