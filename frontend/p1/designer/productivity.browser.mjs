import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 只操作隔离演示上下文，不复用登录态或访问账号项目。
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
context.setDefaultTimeout(7000)
const errors = []
await context.route('**/api/**', (route) => {
  errors.push('演示模式不应请求业务接口')
  return route.abort()
})
const page = await context.newPage()
page.on('pageerror', (error) => errors.push(error.message))
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const input = (label) => page.locator('input[aria-label="' + label + '"]')
async function fit(selector) {
  const ok = await page.locator(selector).evaluateAll((nodes) => nodes.length && nodes.every((node) => {
    const rect = node.getBoundingClientRect()
    return rect.left >= -1 && rect.right <= innerWidth + 1 && node.scrollWidth <= node.clientWidth + 1
  }))
  assert.ok(ok, selector + ' 缺失或横向溢出')
}
async function escape(selector) {
  await page.keyboard.press('Escape')
  await page.locator(selector).waitFor({ state: 'hidden' })
}

try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await input('项目名称').fill('批量素材与实例验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await click('首屏封面')
  await click('素材库')
  const file = {
    name: '封面一.webp', mimeType: 'image/webp', buffer: await readFile(new URL('../preview.webp', import.meta.url)),
  }
  const files = [file, { ...file, name: '损坏.webp', buffer: Buffer.from('invalid') }, { ...file, name: '封面二.webp' }]
  const picker = page.locator('.media-drop input[type=file]')
  await picker.setInputFiles(files)
  await page.getByText(/可添加 2 张，失败 1 张/).waitFor()
  await fit('.batch-content, .batch-row')
  await escape('.batch-content')
  assert.match(await page.locator('.media-stats').innerText(), /0 \/ 24/)
  await page.locator('.media-upload:focus').waitFor()
  await page.setViewportSize({ width: 320, height: 780 })
  await picker.setInputFiles(files)
  await page.getByText(/可添加 2 张，失败 1 张/).waitFor()
  await fit('.batch-content, .batch-row, .batch-actions')
  await button('添加 2 张图片').press('Enter')
  await button('应用素材 封面二').waitFor()
  await page.locator('.media-upload:focus').waitFor()
  await fit('.media-panel, .media-card, .media-actions')
  await escape('.media-panel')
  await click('撤销')
  await click('素材库')
  await page.locator('.media-stats').filter({ hasText: '0 / 24' }).waitFor()
  await escape('.media-panel')
  await click('重做')
  await click('素材库')
  await click('应用素材 封面一')
  await click('素材库')
  await click('查看素材引用 封面一')
  await page.locator('.usage-row').filter({ hasText: '背景' }).waitFor()
  await input('筛选引用位置').fill('不存在')
  await page.getByText('没有匹配的引用').waitFor()
  await input('筛选引用位置').fill('背景')
  await fit('.usage-content, .usage-row')
  if (await page.locator('.usage-row button').count()) {
    await page.locator('.usage-row button').first().click()
    await page.locator('.media-panel').waitFor({ state: 'hidden' })
  } else {
    await escape('.usage-content')
    await page.locator('[aria-label="查看素材引用 封面一"]:focus').waitFor()
    await escape('.media-panel')
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('项目组件库')
  await click('设为可复用组件')
  await click('插入关联实例')
  const text = page.locator('textarea[aria-label="实例子层文案"]')
  await text.fill('单独修改的文案')
  const summary = page.locator('.diff-summary')
  await summary.press('Enter')
  await page.locator('.diff-value').filter({ hasText: '单独修改的文案' }).waitFor()
  await fit('.instance-panel, .diff-panel, .diff-row')
  await page.locator('.diff-reset').press('Enter')
  await page.getByText('全部跟随源组件').waitFor()
  await page.locator('.diff-summary:focus').waitFor()
  assert.equal(await text.inputValue(), '')
  await click('撤销')
  assert.equal(await text.inputValue(), '单独修改的文案')
  await click('定位源组件')
  await input('搜索关联实例').fill('单独修改')
  await page.locator('.instance-target').click()
  await page.setViewportSize({ width: 320, height: 780 })
  await page.locator('.design-right').waitFor({ state: 'hidden' })
  await click('属性面板')
  await summary.press('Enter')
  await page.locator('.diff-reset').waitFor()
  await fit('.instance-panel, .diff-row')
  await page.locator('.diff-title [aria-label^="定位源子层"]').click()
  await page.locator('.diff-panel').waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log('批量处理、取消、撤销重做、引用筛选、实例差异、定位与窄屏检查通过。')
} finally {
  await browser.close()
}
