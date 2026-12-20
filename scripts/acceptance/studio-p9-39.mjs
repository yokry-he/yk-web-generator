import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 仅操作全新上下文中的演示项目。AI 止于选区指令预填，不连接账号、模型或外站。
const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(8000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('禁止外站或业务请求')
    return route.abort()
  })
  await context.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { value: undefined }))
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('批量审查验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const data = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const project = data[data.space].find((item) => String(item.id) === id)
    if (location.pathname !== '/p1/' || project?.name !== '批量审查验收') throw Error('未找到隔离验收项目')
    const nodes = [{
      id: 'group', kind: 'section', text: '参观服务', style: { gap: 20, padding: 24, background: '#ffffff' },
      mobile: { gap: 80, padding: 72 },
      children: [
        { id: 'body', kind: 'text', text: '开放时间', style: { fontSize: 16, color: '#222222' },
          mobile: { fontSize: 11, color: '#aaaaaa' }, children: [] },
        { id: 'locked', kind: 'text', text: '已锁定', locked: true, style: { color: '#aaaaaa' }, children: [] },
      ],
    }]
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes }] }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const dialog = page.getByRole('dialog', { name: '布局检查' })
  const entry = (label) => dialog.locator('.audit-entry').filter({ hasText: label })
  const canvas = page.locator('.design-sheet')
  const preview = dialog.locator('.proposal-preview')
  const styles = (root) => root.locator('[data-node-id="group"]').evaluate((group) => {
    const body = getComputedStyle(group.querySelector('[data-node-id="body"]'))
    const parent = getComputedStyle(group)
    return [body.fontSize, body.color, parent.rowGap, parent.paddingLeft]
  })
  const original = ['11px', 'rgb(170, 170, 170)', '80px', '72px']
  const draft = ['12px', 'rgb(118, 118, 118)', '16px', '72px']
  const desktop = ['16px', 'rgb(34, 34, 34)', '20px', '24px']
  const fits = async () => {
    const box = await dialog.boundingBox()
    assert.ok(box.x >= -1 && box.x + box.width <= page.viewportSize().width + 1, '抽屉越界')
    const controls = dialog.locator('.audit-body, .audit-entry, .audit-batch, .audit-review, .audit-changes, .audit-actions')
    for (const item of await controls.all())
      assert.ok(await item.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), '检查或修复预览横向溢出')
  }
  async function open() {
    await click('画布设置')
    await click('布局检查')
    await entry('正文字号偏小').waitFor()
    assert.equal(await entry('已锁定').getByRole('checkbox').count(), 0)
    assert.ok(await button('预览所选 · 0').isDisabled())
    await fits()
  }
  const pick = (name) => entry(name).getByRole('checkbox').click()
  await click('移动端')
  await open()
  await dialog.getByText(/^设计审查 ·/).click()
  await dialog.getByText('全选本组', { exact: true }).click()
  await button('预览所选 · 2').waitFor()
  await dialog.getByText('布局', { exact: true }).click()
  await pick('间距过大')
  await click('预览所选 · 3')
  assert.equal(await dialog.locator('.audit-change').count(), 3)
  assert.deepEqual(await styles(preview), draft)
  assert.deepEqual(await styles(canvas), original)
  await dialog.getByText('原稿', { exact: true }).click()
  assert.deepEqual(await styles(preview), original)
  await dialog.getByText('提案', { exact: true }).click()
  await click('桌面预览', preview)
  assert.deepEqual(await styles(preview), desktop)
  await click('取消', dialog)
  await click('预览所选 · 3')
  await click('确认修复 · 3')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await styles(canvas), draft)
  await click('桌面端')
  assert.deepEqual(await styles(canvas), desktop)
  await click('移动端')
  await click('撤销')
  assert.deepEqual(await styles(canvas), original)
  assert.ok(await button('撤销').isDisabled(), '整批应仅产生一条历史')
  await click('重做')
  assert.deepEqual(await styles(canvas), draft)
  await click('撤销')

  await page.setViewportSize({ width: 320, height: 720 })
  await open()
  const size = dialog.getByRole('checkbox', { name: /选择修复：开放时间，正文字号偏小/ })
  await size.focus()
  await page.keyboard.press('Space')
  await pick('间距过大')
  await click('预览所选 · 2')
  await preview.waitFor()
  await fits()
  // 只变更当前上下文的渲染证据，不修改项目数据。确认时应拒绝整批。
  const body = canvas.locator('[data-node-id="body"]')
  await body.evaluate((el) => { el.style.fontSize = '13px' })
  await click('确认修复 · 2')
  await dialog.getByRole('alert').filter({ hasText: '请复检' }).waitFor()
  await body.evaluate((el) => { el.style.fontSize = '11px' })
  assert.deepEqual(await styles(canvas), original)
  await click('复检', dialog)
  await entry('正文字号偏小').waitFor()
  assert.ok(await button('预览所选 · 0').isDisabled())
  await click('AI 调整', entry('正文字号偏小'))
  await dialog.waitFor({ state: 'hidden' })
  const input = page.getByLabel('局部改版要求', { exact: true })
  assert.match(await input.inputValue(), /正文字号偏小.*12 px.*窄屏/)
  await page.keyboard.press('Escape')
  await input.waitFor({ state: 'hidden' })
  assert.ok(await button('撤销').isDisabled())
  assert.deepEqual(errors, [])
  console.log('P9.39 通过：混选、合并、原稿与提案、跨端预览、取消、单次撤销重做、窄屏键盘、冲突复检、AI 预填。')
} finally {
  await browser.close()
}
