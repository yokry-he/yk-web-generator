// 仅在独立 Chromium 上下文构造本机演示快照，不打开账号项目、不请求外部服务。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = 'http://localhost:5182'
const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(8000)
  const errors = []
  let failImage = true
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname.startsWith('/api/')) {
      errors.push('出现非演示请求')
      return route.abort()
    }
    if (failImage && url.pathname.endsWith('login-forest-1024.webp')) return route.fulfill({ status: 404 })
    return route.continue()
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const report = page.getByRole('region', { name: '智能交付检查' })
  const status = report.getByRole('status')
  const items = report.getByRole('listitem')
  const open = button('交付工程')
  const download = button('下载源码包')
  const saved = () => page.evaluate(() => localStorage.getItem('yk-p1-design-v1'))

  await page.goto(origin + '/p1/')
  await button('新建项目').first().waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const session = JSON.parse(localStorage.getItem(key))
    const node = (id, kind, text, fields) => ({ id, kind, text, style: {}, children: [], ...fields })
    const picture = node('photo', 'image', '森林', { asset: 'forest' })
    const article = node('note', 'text', '正文')
    const link = node('broken', 'button', '旧链接', { href: '#missing' })
    const narrow = node('narrow', 'button', '', {
      href: '#more', mobile: { heightMode: 'fixed', heightPx: 18, widthMode: 'fixed', widthPx: 430 },
    })
    const example = (id, nodes, ...other) => {
      const pages = [{ id: 'home', name: '首页', nodes }, ...other]
      return {
        ...session.demo[0], id, name: '交付预检' + id, pages: pages.map(p => p.name),
        design: { schemaVersion: 2, pages },
      }
    }
    session.demo = [
      example('issues', [link, narrow, picture, ...Array.from({ length: 16 }, (_, i) =>
        node('noop' + i, 'button', '操作' + i + 'W'.repeat(60)))],
        { id: 'more', name: '详情', nodes: [article] }, { id: 'empty', name: '空白页', nodes: [] }),
      example('normal', [picture, article]),
      example('missing', [{ ...picture, asset: 'unknown' }]),
      example('empty', []),
    ]
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.reload()
  async function inspect(id) {
    await page.goto(origin + '/p1/#/project/' + id)
    await page.getByRole('heading', { name: '交付预检' + id }).waitFor()
    await open.focus()
    await page.keyboard.press('Enter')
    await download.waitFor()
  }
  async function close() {
    await page.keyboard.press('Escape')
    await page.locator('.delivery-body').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '交付工程')
  }
  async function geometry(width) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await report.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return rect.left >= 0 && rect.right <= innerWidth + 1 &&
        [document.documentElement, el, ...el.querySelectorAll('.preflight-item, .preflight-pages')]
          .every(node => node.scrollWidth <= node.clientWidth + 1)
    }), '报告横向溢出：' + width)
    const box = await download.boundingBox()
    assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height, '下载操作应保持可见')
  }

  await inspect('issues')
  await status.filter({ hasText: '需修复 2 · 待核对 20' }).waitFor()
  const snapshot = await saved()
  assert.equal(await items.count(), 3)
  assert.match(await items.first().innerText(), /首页 \/ 1 · 旧链接/)
  assert.match(await report.innerText(), /不能替代浏览器实测/)
  assert.ok(await download.isEnabled())
  await geometry(1440)
  await button('下一页问题').focus()
  await page.keyboard.press('Enter')
  await items.filter({ hasText: '操作0' }).waitFor()
  assert.ok(await report.getByRole('list', { name: '预检问题第 2 页' }).evaluate(el => el === document.activeElement))
  // 连续缩放也不能出现旧断点的工具栏间距撑宽整页。
  for (const width of [768, 390, 320, 768, 320]) await geometry(width)
  const category = report.getByLabel('问题类别')
  await category.click()
  await page.getByText('资源 · 1', { exact: true }).click()
  await items.filter({ hasText: '图片读取失败' }).waitFor()
  assert.equal(await items.count(), 1)
  failImage = false
  await button('复检').focus()
  await page.keyboard.press('Enter')
  await status.filter({ hasText: /复检完成.*待核对 19/ }).waitFor()
  assert.equal(await items.count(), 3)
  assert.equal(await saved(), snapshot, '预检和复检不应修改已保存设计')
  await geometry(320)
  await close()

  await inspect('missing')
  await items.filter({ hasText: '图片尚未就绪' }).waitFor()
  assert.ok(await download.isDisabled())
  await close()
  await inspect('empty')
  await page.getByRole('alert').filter({ hasText: '首页为空' }).waitFor()
  assert.equal(await report.count(), 0)
  assert.ok(await download.isDisabled())
  await close()
  await inspect('normal')
  await status.filter({ hasText: '未发现预检问题' }).waitFor()
  assert.equal(await items.count(), 0)
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  assert.match(file.suggestedFilename(), /\.tar(\.gz)?$/)
  assert.equal(await file.failure(), null)
  await button('再次下载').waitFor()
  await close()
  assert.deepEqual(errors, [])
  console.log('智能交付检查通过：分级、分页、图片恢复、只读复检、键盘、窄屏、校验与源码下载。')
} finally {
  await browser.close()
}
