// 仅使用新建的演示上下文、合成图和 Prompt API 测试桩。禁止访问业务服务和外站。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(9000)
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') && route.request().method() === 'GET')
      return route.continue()
    errors.push('不应请求外站、上传图片或调用业务接口')
    return route.abort()
  })
  await context.addInitScript(() => {
    const probe = window.referenceProbe = { decoded: 0, closed: 0, prompts: [] }
    const decode = window.createImageBitmap.bind(window)
    window.createImageBitmap = async (...args) => {
      probe.decoded++
      const bitmap = await decode(...args)
      const close = bitmap.close.bind(bitmap)
      bitmap.close = () => { probe.closed++; close() }
      if (args[0].name === 'slow.png') await new Promise((resolve) => { probe.release = resolve })
      return bitmap
    }
    Object.defineProperty(window, 'LanguageModel', { value: {
      availability: async () => 'available',
      create: async () => ({
        destroy() {},
        async prompt(text) {
          probe.prompts.push(text)
          if (probe.prompts.length === 1) throw Error('模拟不可用')
          return JSON.stringify({ pages: [{ name: '测试', blocks: [
            { kind: 'hero', title: '生成的作品集', description: '摘要方案' },
          ] }] })
        },
      }),
    } })
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const field = (name) => page.getByLabel(name, { exact: true })
  const panel = page.locator('.reference-design')
  const preview = panel.locator('.plan-preview')
  const sheet = page.locator('.design-sheet')
  const open = async () => {
    await click('AI 创作')
    await page.locator('.writing-task[aria-label="参考图"]').click()
    await panel.waitFor()
  }
  const checkWidth = async () => {
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), '参考图面板横向溢出')
    const rect = await button('应用参考图').boundingBox()
    assert.ok(rect.x >= 0 && rect.x + rect.width <= page.viewportSize().width)
  }

  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await field('项目名称').fill('不公开的项目甲')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await open()
  assert.ok(await button('应用参考图').isDisabled())
  const images = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 800
    canvas.height = 600
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, 800, 600)
    ctx.fillStyle = '#154565'
    ctx.fillRect(0, 0, 800, 300)
    for (const [i, color] of ['#c73b20', '#23775a', '#dfad45'].entries()) {
      ctx.fillStyle = color
      ctx.fillRect(40 + 250 * i, 340, 220, 220)
    }
    return ['png', 'jpeg', 'webp'].map((type) => canvas.toDataURL('image/' + type, 0.98).split(',')[1])
  })
  const png = Buffer.from(images[0], 'base64')
  const choose = (name, buffer = png, mimeType = 'image/png') =>
    panel.locator('input[type=file]').setInputFiles({ name, mimeType, buffer })
  const invalid = Buffer.from(png)
  invalid.writeUInt32BE(30000, 16)
  await choose('large.png', invalid)
  await panel.getByRole('alert').filter({ hasText: '尺寸' }).waitFor()
  assert.equal(await page.evaluate(() => window.referenceProbe.decoded), 0)

  // 旧解码晚于新图完成，不能复活旧草案，且每个位图都要释放。
  await choose('slow.png')
  await page.waitForFunction(() => !!window.referenceProbe.release)
  await choose('private-photo.jpeg', Buffer.from(images[1], 'base64'), 'image/jpeg')
  await preview.waitFor()
  const current = await panel.locator('.reference-canvas').elementHandle()
  await page.evaluate(() => window.referenceProbe.release())
  await page.waitForFunction(() => window.referenceProbe.closed === 2)
  assert.ok(await current.evaluate((el) => el.isConnected && el.width > 0), '旧解码不能替换新画布')
  await choose('photo.webp', Buffer.from(images[2], 'base64'), 'image/webp')
  await page.waitForFunction(() => window.referenceProbe.closed === 3)
  assert.ok(await current.evaluate((el) => !el.isConnected && el.width === 0), '换图后释放旧画布')
  await current.dispose()
  await preview.waitFor()
  await choose('EXIF-private.png')
  await panel.locator('.reference-swatch[aria-label="#154565"]').waitFor()
  await panel.getByText('1 列 / 3 列', { exact: true }).waitFor()
  await preview.locator('[data-columns="3"]').waitFor()
  assert.equal(await sheet.locator('.yk-canvas-heading').count(), 0)
  await checkWidth()
  await click('手机提案')
  await preview.locator('[data-columns="1"]').waitFor()
  await click('桌面提案')
  await preview.locator('[data-columns="3"]').waitFor()
  await click('应用参考图')
  await panel.waitFor({ state: 'hidden' })
  await sheet.locator('[data-columns="3"]').waitFor()
  const headings = sheet.locator('.yk-canvas-heading')
  assert.equal(await headings.count(), 5)
  await click('撤销')
  assert.equal(await headings.count(), 0)
  await click('重做')
  assert.equal(await headings.count(), 5)
  await click('撤销')

  await open()
  await page.setViewportSize({ width: 375, height: 750 })
  await choose('EXIF-private.png')
  await preview.waitFor()
  await checkWidth()
  const mode = (name) => panel.getByText(name, { exact: true }).click()
  await mode('AI 辅助')
  await click('生成提案')
  await panel.getByRole('alert').waitFor()
  assert.ok(await button('应用参考图').isDisabled())
  await mode('本机识别')
  await preview.locator('[data-columns="3"]').waitFor()
  await page.setViewportSize({ width: 320, height: 720 })
  await checkWidth()
  await page.setViewportSize({ width: 375, height: 750 })
  await mode('AI 辅助')
  await click('生成提案')
  await preview.getByText('生成的作品集', { exact: true }).waitFor()
  const prompts = await page.evaluate(() => window.referenceProbe.prompts)
  assert.equal(prompts.length, 2)
  for (const prompt of prompts) {
    assert.match(prompt, /#154565/)
    assert.match(prompt, /widths/)
    assert.doesNotMatch(prompt, /不公开|private|\.png|EXIF|base64|https?:|blob:|data:|\/Users|pixels?|rgba|iVBOR|800|600/i)
  }
  await checkWidth()
  await click('应用参考图')
  await panel.waitFor({ state: 'hidden' })
  await sheet.getByText('生成的作品集', { exact: true }).waitFor()
  await click('撤销')
  assert.equal(await headings.count(), 0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open()
  await choose('sample.png')
  await preview.waitFor()
  await mode('AI 辅助')
  await mode('手动导入')
  await field('提案 JSON').fill('{"pages":[]}')
  await click('审阅提案')
  await panel.getByRole('alert').waitFor()
  assert.ok(await button('应用参考图').isDisabled())
  await click('移除参考图')
  assert.equal(await panel.locator('canvas').count(), 0)
  await click('取消')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await headings.count(), 0)
  assert.ok(await page.evaluate(() => window.referenceProbe.closed === window.referenceProbe.decoded))
  assert.deepEqual(errors, [])
  console.log('参考图通过：三种格式、超限拦截、换图释放、色板与分栏、桌面与窄屏、批量撤销重做、模拟生成与离线回退、隐私边界。')
} finally {
  await browser.close()
}
