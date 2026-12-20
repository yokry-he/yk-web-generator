import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

// 仅使用新建的临时上下文，两个演示项目均由界面创建。禁止业务接口和真实账号请求。
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
const errors = []
await context.route('**/api/**', (route) => {
  errors.push('演示组件库不应请求业务接口')
  return route.abort()
})
const page = await context.newPage()
page.setDefaultTimeout(7000)
page.on('pageerror', (error) => errors.push(error.message))
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const input = (name) => page.locator('input[aria-label="' + name + '"]')
const saved = () => page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
const library = page.locator('.reuse-content')
const sheet = page.locator('.design-sheet')
const sourceName = '已保存的品牌组件'
const targetName = '目标画布'
const stored = (name) => page.evaluate((title) => {
  const session = JSON.parse(localStorage.getItem('yk-p1-design-v1'))
  return session[session.space].find((p) => p.name === title)
}, name)

async function blank(title) {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await input('项目名称').fill(title)
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
}
async function review() {
  await click('项目组件库')
  await library.getByText('其他项目', { exact: true }).click()
  await library.locator('[aria-label="选择来源项目"]').click()
  await input('搜索来源项目').fill(sourceName)
  await input('搜索来源项目').press('Enter')
  await library.locator('.sample-sheet .yk-canvas-section').first().waitFor()
  await library.getByText(/1 张上传图片/).waitFor()
  assert.equal(await button('复制到当前页').isEnabled(), true)
  assert.equal(await sheet.locator('.yk-canvas-section').count(), 0)
  const overflow = await library.evaluate((root) =>
    [root, ...root.querySelectorAll('[aria-label="组件库视图"], .other-projects, .saved-review, .sample-frame')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
      .map((el) => ({
        area: el.className, width: el.clientWidth, content: el.scrollWidth,
        right: el.getBoundingClientRect().right, font: getComputedStyle(el).fontSize,
      })),
  )
  assert.deepEqual(overflow, [])
}

try {
  await blank(sourceName)
  await click('首屏封面')
  await click('素材库')
  await page.locator('.media-drop input').setInputFiles(fileURLToPath(new URL('../preview.webp', import.meta.url)))
  await input('素材名称').fill('品牌封面')
  await click('添加到素材库')
  await click('应用素材 品牌封面')
  await click('项目组件库')
  await click('设为可复用组件')
  await button('导出组件').waitFor()
  await page.keyboard.press('Escape')
  await library.waitFor({ state: 'hidden' })
  await saved()

  await blank(targetName)
  await saved()
  const source = await stored(sourceName)
  assert.ok(source.design.pages[0].nodes[0].reusable)
  await review()
  await page.keyboard.press('Escape')
  await library.waitFor({ state: 'hidden' })
  await button('首屏封面').waitFor()
  await page.setViewportSize({ width: 320, height: 780 })
  await page.locator('.design-left').waitFor({ state: 'hidden' })
  await review()
  await button('复制到当前页').press('Enter')
  await library.waitFor({ state: 'hidden' })
  await sheet.locator('.yk-canvas-section').first().waitFor()
  await click('撤销')
  await button('首屏封面').waitFor()
  await click('重做')
  await saved()
  await page.reload()
  await sheet.locator('.yk-canvas-section').first().waitFor()
  const target = await stored(targetName)
  const root = target.design.pages[0].nodes[0]
  assert.ok(root.reusable)
  assert.notEqual(root.id, source.design.pages[0].nodes[0].id)
  assert.equal(target.design.media.length, 1)
  assert.notEqual(target.design.media[0].id, source.design.media[0].id)
  assert.equal(root.style.backgroundImage, target.design.media[0].id)
  assert.equal(target.design.media[0].src, source.design.media[0].src)
  assert.deepEqual(await stored(sourceName), source)
  assert.deepEqual(errors, [])
  console.log('已验证跨项目组件预览、键盘复制、素材重映射、撤销重做、刷新、来源不变及窄屏布局。')
} finally {
  await browser.close()
}
