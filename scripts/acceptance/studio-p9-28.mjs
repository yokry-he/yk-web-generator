// 只使用新建的本地演示上下文；真实鼠标拖放覆盖窄屏布局，不连接账号或模型。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(6000)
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
  const saved = () => page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await page.goto('http://localhost:5182/p1/')
  await btn('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('跨容器预演验收')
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
    const section = (id, name, children = []) => ({
      id, name, kind: 'section', text: '', children, style: { padding: 16, gap: 12, minHeight: 112 },
    })
    const title = (id) => ({
      id, text: '标题' + id, kind: 'heading', children: [],
      style: { fontSize: 18, widthMode: 'fixed', widthPx: 144, heightMode: 'fixed', heightPx: 36 },
    })
    const nodes = [
      section('from', '原容器', [title('a')]),
      section('to', '目标容器', [title('b')]),
      { ...section('locked', '锁定容器'), locked: true },
      section('empty', '空容器'),
    ]
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes }] }
    localStorage.setItem(key, JSON.stringify(store))
  })
  await page.reload()
  const layer = (id) => page.locator('.design-sheet [data-node-id="' + id + '"]')
  const box = page.locator('.yk-drop-placeholder')
  const caption = page.locator('.yk-drop-caption')
  const parent = () => layer('a').evaluate((el) => el.parentElement.dataset.nodeId)
  const order = () => layer('to').evaluate((el) => Array.from(el.children, (child) => child.dataset.nodeId))
  async function moveTo(id, dy) {
    const rect = await layer(id).boundingBox()
    assert.ok(rect)
    await page.mouse.move(rect.x + 70, rect.y + dy, { steps: 8 })
    await page.mouse.move(rect.x + 71, rect.y + dy)
  }
  async function hover() {
    await layer('a').hover()
    await page.mouse.down()
    await moveTo('to', 84)
    await box.waitFor()
    await caption.filter({ hasText: '目标容器' }).waitFor()
    assert.match(await caption.innerText(), /第 2 位/)
    assert.match(await caption.innerText(), /144 × 36/)
    assert.equal(await parent(), 'from')
    assert.deepEqual(await order(), ['b'])
    const rect = await box.boundingBox()
    const source = await layer('a').boundingBox()
    const target = await layer('to').boundingBox()
    assert.ok(Math.abs(rect.width - source.width) <= 1 && Math.abs(rect.height - source.height) <= 1)
    assert.ok(rect.y >= target.y && rect.y + rect.height <= target.y + target.height + 1)
    const label = await caption.boundingBox()
    const { width, height } = page.viewportSize()
    assert.ok(label.x >= 0 && label.y >= 0 && label.x + label.width <= width && label.y + label.height <= height)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
  }
  await layer('a').waitFor()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 840 })
    if (width === 390) await btn('移动端').click()
    await hover()
    await moveTo('empty', 52)
    await caption.filter({ hasText: '空容器' }).waitFor()
    assert.match(await caption.innerText(), /第 1 位/)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await box.waitFor({ state: 'detached' })
    assert.equal(await parent(), 'from')
    await hover()
    await moveTo('locked', 48)
    await caption.waitFor({ state: 'detached' })
    await page.mouse.up()
    assert.equal(await parent(), 'from')
    await hover()
    await page.mouse.up()
    await layer('to').locator('> [data-node-id="a"]').waitFor()
    assert.deepEqual(await order(), ['b', 'a'])
    assert.equal(await box.count(), 0)
    await page.keyboard.press('Control+z')
    await layer('from').locator('> [data-node-id="a"]').waitFor()
    assert.deepEqual(await order(), ['b'])
    await page.keyboard.press('Control+Shift+z')
    await layer('to').locator('> [data-node-id="a"]').waitFor()
    await page.keyboard.press('Control+z')
    await layer('from').locator('> [data-node-id="a"]').waitFor()
    assert.equal(await page.evaluate(() => window.scrollY), 0)
  }
  assert.deepEqual(errors, [])
  console.log('P9.28 通过：1440 / 390 跨容器预演、尺寸、切换目标、取消、禁止、提交、撤销与重做。')
} finally {
  await browser.close()
}
