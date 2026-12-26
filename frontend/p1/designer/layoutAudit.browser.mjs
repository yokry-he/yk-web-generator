import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 独立演示项目，不允许业务请求或访问外链。
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('非演示请求')
    return route.abort()
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.getByLabel('项目名称', { exact: true }).fill('链接修复验收')
  await page.locator('button[type=submit]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const data = JSON.parse(localStorage.getItem(key))
    const project = data[data.space].find((item) => String(item.id) === decodeURIComponent(location.hash.split('/').at(-1)))
    if (project?.name !== '链接修复验收' || location.pathname !== '/p1/') throw Error('未找到隔离项目')
    const nodes = [12, 24, 12].map((gap, i) => ({
      id: 'card' + i, kind: 'section', text: '内容' + i, style: { gap, padding: 8, background: '#ffffff' },
      children: [
        { id: 'copy' + i, kind: 'text', text: '正文' + i, style: { color: '#222222' }, children: [] },
        { id: 'button' + i, kind: 'button', text: '详情' + i, href: i === 1 ? '#' : '#next',
          style: { fontSize: 16, hoverColor: i === 1 ? '#222222' : '#ffffff', hoverBackground: '#111111' }, children: [] },
      ],
    }))
    project.pages = ['首页', '详情页面']
    project.design = { schemaVersion: 2, pages: [
      { id: 'home', name: '首页', nodes }, { id: 'next', name: '详情页面', nodes: [] },
    ] }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const dialog = page.getByRole('dialog', { name: '布局检查' })
  const open = async () => {
    await click('画布设置')
    await click('布局检查')
    await dialog.getByText('同组间距不一致', { exact: true }).waitFor()
  }
  const fits = async () => {
    const items = dialog.locator('.audit-body, .audit-entry, .audit-filter, .audit-review, .audit-changes, .audit-actions, .audit-batch')
    for (const el of await items.all())
      assert.ok(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), await el.getAttribute('class'))
  }
  await click('移动端')
  await open()
  await fits()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 320, height: 720 })
  await open()
  await fits()
  await dialog.getByText('链接', { exact: true }).click()
  await dialog.locator('.audit-destination').click()
  await page.getByText('2 · 详情页面', { exact: true }).last().click()
  await button('预览所选 · 1').waitFor()
  await fits()
  await dialog.getByText(/^设计审查 ·/).click()
  await dialog.getByText('全选本组', { exact: true }).click()
  await click('预览所选 · 3')
  await dialog.getByText('全端链接：未设置 → 2 · 详情页面').waitFor()
  const hover = dialog.getByRole('checkbox', { name: /应用修复：详情1，悬停对比度不足/ })
  await hover.press('Space')
  await button('确认修复 · 2').waitFor()
  const gap = (root) => page.locator(root + ' [data-node-id="card1"]').evaluate((el) => getComputedStyle(el).rowGap)
  assert.equal(await gap('.design-sheet'), '24px')
  assert.equal(await gap('.audit-review'), '12px')
  await fits()
  await click('确认修复 · 2')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await gap('.design-sheet'), '12px')
  await click('画布设置')
  await click('布局检查')
  await dialog.getByText('悬停对比度不足', { exact: true }).waitFor()
  assert.equal(await dialog.getByText('按钮链接为空', { exact: true }).count(), 0)
  assert.equal(await dialog.getByText('同组间距不一致', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('撤销')
  assert.equal(await gap('.design-sheet'), '24px')
  assert.ok(await button('撤销').isDisabled())
  await open()
  await dialog.getByText('按钮链接为空', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('布局审查通过：桌面与 320px、链接选择、跨组批量预览、键盘取舍、单次撤销。')
} finally {
  await browser.close()
}
