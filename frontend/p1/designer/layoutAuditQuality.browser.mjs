import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 单独的演示上下文，剪贴板、项目与数据请求均不触及真实环境。
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('非演示请求')
    return route.abort()
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(value) {
        if (window.rejectCopy) throw new Error('拒绝访问')
        window.localCopy = value
      },
    } })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const dialog = page.getByRole('dialog', { name: '布局检查' })
  const open = async () => {
    await click('画布设置')
    await click('布局检查')
    await dialog.getByText('大面积背景模糊', { exact: true }).waitFor()
  }
  const fits = async () => {
    const items = dialog.locator('.audit-body,.audit-entry,.audit-summary,.audit-filter,.audit-tab,.audit-review,.audit-changes,.audit-actions,.audit-batch')
    assert.deepEqual(await items.evaluateAll(nodes => nodes.filter(el =>
      el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1
    ).map(el => el.className)), [])
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await click('进入设计器')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await page.evaluate(() => {
    const key = 'yk-p1-design-v1'
    const session = JSON.parse(localStorage.getItem(key))
    const project = session[session.space].find(item => item.name === '山野建筑事务所')
    const section = { id: 'private-target', kind: 'section', text: '内部容器',
      style: { blur: 24, minHeight: 320, width: 100 }, children: [] }
    const show = { action: 'show', target: section.id }
    const trigger = { id: 'private-action', kind: 'button', text: '内部操作', href: '#',
      style: { padding: 16 }, children: [],
      steps: [show, show, { action: 'refresh', target: section.id },
        { action: 'navigate', target: 'next' }, { action: 'notice', target: '内部消息' }] }
    project.pages = ['首页', '结果']
    project.design = { schemaVersion: 2, pages: [
      { id: 'home', name: '首页', nodes: [section, trigger] }, { id: 'next', name: '结果', nodes: [] },
    ] }
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.reload()
  await click('移动端')
  await open()
  await click('AI 审阅摘要')
  await click('复制摘要')
  await dialog.getByText('已复制脱敏摘要').waitFor()
  const text = await page.evaluate(() => window.localCopy)
  assert.doesNotMatch(text, /内部|private|next/)
  assert.match(text, /大面积背景模糊/)
  assert.match(text, /第 3 步刷新/)
  await click('获取 AI 建议')
  await click('手动导入')
  const key = text.match(/L\d+/)[0]
  const reply = dialog.getByRole('textbox', { name: '提案 JSON' })
  await reply.fill(JSON.stringify({ reviews: [{ key: 'L9999', advice: '越界' }] }))
  await click('审阅提案')
  await dialog.getByText(/请核对审阅 JSON/).waitFor()
  await reply.fill(JSON.stringify({ reviews: [{ key, advice: '先检查表单流程，再复检。' }] }))
  await click('审阅提案')
  await button('定位建议 ' + key).waitFor()
  await fits()
  await page.setViewportSize({ width: 320, height: 720 })
  await dialog.getByText(/^性能 · 1/).click()
  assert.equal(await dialog.locator('.advisor').count(), 0)
  await click('预览修复')
  await dialog.getByText('画布已变化，请复检。').waitFor()
  await click('复检')
  await click('AI 审阅摘要')
  await dialog.getByText(/^业务流程 · 3/).click()
  const input = dialog.getByRole('textbox', { name: '脱敏问题摘要' })
  assert.doesNotMatch(await input.inputValue(), /大面积背景模糊/)
  await page.evaluate(() => { window.rejectCopy = true })
  await click('复制摘要')
  await dialog.getByText(/无法访问剪贴板/).waitFor()
  assert.ok(await input.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length))
  await fits()
  await click('AI 审阅摘要')
  await dialog.getByText('全选本组', { exact: true }).click()
  await button('预览所选 · 2').waitFor()
  await dialog.getByText(/^性能 · 1/).click()
  await dialog.getByText('全选本组', { exact: true }).click()
  await click('预览所选 · 3')
  await dialog.getByText('全端流程：原第 2 步「显示」→ 移除').waitFor()
  await dialog.getByRole('checkbox', { name: /应用修复：.*第 5 步/ }).press('Space')
  await button('确认修复 · 2').waitFor()
  await dialog.getByText('0 / 4', { exact: true }).waitFor()
  await dialog.getByText('原稿', { exact: true }).click()
  await dialog.getByText('0 / 5', { exact: true }).waitFor()
  await dialog.getByText('提案', { exact: true }).click()
  await click('试演点击')
  await dialog.getByRole('button', { name: '下一步', exact: true }).click()
  await dialog.getByText('模拟刷新：内部容器').waitFor()
  const blur = root => page.locator(root + ' [data-node-id="private-target"]').evaluate(el => getComputedStyle(el).backdropFilter)
  assert.equal(await blur('.design-sheet'), 'blur(24px)')
  assert.equal(await blur('.audit-review'), 'blur(8px)')
  await fits()
  await click('确认修复 · 2')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await blur('.design-sheet'), 'blur(8px)')
  await click('画布设置')
  await click('布局检查')
  await dialog.getByText('跳转后仍有步骤', { exact: true }).waitFor()
  assert.equal(await dialog.getByText('重复设置显隐').count(), 0)
  await dialog.getByText(/^性能 · 0/).click()
  await dialog.getByText('未发现性能问题').waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('撤销')
  await open()
  await dialog.getByText('重复设置显隐', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('桌面与 320px 通过：脱敏、复制回退、跨组预览、键盘反选、确认、复检与整批撤销。')
} finally {
  await browser.close()
}
