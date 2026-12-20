// 新演示上下文只读本机静态资源。使用合成图和 TextDetector 测试桩，不调用视觉服务。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  const errors = []
  context.setDefaultTimeout(7000)
  await context.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') &&
      request.method() === 'GET' && !decodeURIComponent(url.href).includes('私密')) return route.continue()
    errors.push('不可上传文件、转录文字或请求外部服务')
    return route.abort()
  })
  await context.addInitScript(() => {
    Object.defineProperty(window, 'LanguageModel', { value: undefined })
    const probe = window.ocrProbe = { mode: 'off', calls: 0 }
    class TestDetector {
      async detect(bitmap) {
        probe.calls++
        if (bitmap.width !== 800 || bitmap.height !== 600) throw Error('不能使用压缩缩略图识别')
        if (probe.mode === 'waiting') {
          probe.bitmap = bitmap
          await new Promise((resolve) => { probe.release = resolve })
        }
        if (probe.mode === 'fail') throw Error('private-ocr-error')
        const row = (rawValue, x, y) => ({ rawValue, boundingBox: { x, y, width: 80, height: 24 } })
        return [row('右栏', 590, 400), row('私密正文', 90, 120), row('左栏', 100, 450), row('私密标题', 90, 50)]
      }
    }
    Object.defineProperty(window, 'TextDetector', { get: () => probe.mode === 'off' ? undefined : TestDetector })
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const field = (name) => page.getByLabel(name, { exact: true })
  const panel = page.locator('.reference-design')
  const preview = panel.locator('.plan-preview')
  const sheet = page.locator('.design-sheet')
  const mode = (name) => panel.getByText(name, { exact: true }).click()
  const input = (col) => field('第 ' + col + ' 列转录文字')
  const select = async (index, name) => {
    await field(index === 0 ? '校对分区' : '分区列数').click()
    await page.getByText(name, { exact: true }).last().click()
  }
  const fits = async () => {
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), '参考图窄屏横向溢出')
    for (const button of await panel.locator('button').all()) {
      const box = await button.boundingBox()
      if (box) assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width + 1, '按钮超出屏幕')
    }
  }
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await field('项目名称').fill('私密测试项目')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 800
    canvas.height = 600
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#102754'
    ctx.fillRect(0, 0, 800, 300)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 300, 800, 300)
    ctx.fillStyle = '#d27838'
    ctx.fillRect(40, 340, 340, 220)
    ctx.fillStyle = '#429678'
    ctx.fillRect(420, 340, 340, 220)
    return canvas.toDataURL().split(',')[1]
  })
  const choose = () => panel.locator('input[type=file]').setInputFiles({
    name: '私密原图.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
  })
  const open = async () => {
    await click('AI 创作')
    await page.locator('.writing-task[aria-label="参考图"]').click()
    await choose()
    await preview.waitFor()
    await panel.getByText('1 列 / 2 列', { exact: true }).waitFor()
  }
  const applyUndo = async (title) => {
    await click('应用参考图')
    await panel.waitFor({ state: 'hidden' })
    await sheet.getByText(title, { exact: true }).waitFor()
    await click('撤销')
    assert.equal(await sheet.locator('.yk-canvas-heading').count(), 0)
  }
  await open()
  await panel.getByText(/本机不支持 OCR/).waitFor()
  await input(1).fill('私密转录标题\n一段正文')
  await preview.getByText('一段正文', { exact: true }).waitFor()
  await select(0, '分区 2 · 50%')
  await select(1, '3 列')
  await input(3).fill('校对第三列')
  await preview.locator('[data-columns="3"]').getByText('校对第三列').waitFor()
  await click('拆分区域')
  await panel.getByText('1 列 / 3 列 / 3 列', { exact: true }).waitFor()
  await click('合并下区')
  assert.equal(await input(3).inputValue(), '校对第三列')
  await mode('AI 辅助')
  const request = await panel.locator('.creation-request').textContent()
  assert.match(request, /widths/)
  assert.doesNotMatch(request, /私密|校对第三列|一段正文|base64|data:|blob:|\.png/)
  await mode('本机识别')
  await applyUndo('私密转录标题')

  await page.evaluate(() => { window.ocrProbe.mode = 'waiting' })
  await open()
  await click('识别文字')
  await page.waitForFunction(() => !!window.ocrProbe.release)
  assert.ok(await button('应用参考图').isDisabled())
  await choose()
  await page.waitForFunction(() => window.ocrProbe.bitmap.width === 0)
  await page.evaluate(() => window.ocrProbe.release())
  await preview.waitFor()
  assert.equal(await input(1).inputValue(), '')
  await page.evaluate(() => { window.ocrProbe.mode = 'fail' })
  await click('识别文字')
  await panel.getByRole('alert').filter({ hasText: '本机识别失败' }).waitFor()
  assert.doesNotMatch(await panel.innerText(), /private-ocr-error/)
  await page.evaluate(() => { window.ocrProbe.mode = 'ok' })
  await click('识别文字')
  await preview.getByText('私密标题', { exact: true }).waitFor()
  assert.equal(await input(1).inputValue(), '私密标题\n私密正文')
  await select(0, '分区 2 · 50%')
  assert.equal(await input(1).inputValue(), '左栏')
  assert.equal(await input(2).inputValue(), '右栏')
  await input(2).fill('右栏校对')
  await preview.getByText('右栏校对', { exact: true }).waitFor()
  await page.setViewportSize({ width: 375, height: 740 })
  await fits()
  await applyUndo('私密标题')

  await page.setViewportSize({ width: 1440, height: 900 })
  await open()
  await page.setViewportSize({ width: 320, height: 700 })
  await click('导入视觉结构')
  await mode('JSON 格式示例')
  await fits()
  await field('视觉结构 JSON').fill('{"regions":[{"columns":[{"text":"{{brand}}"}]}]}')
  await click('导入并预览')
  await panel.getByRole('alert').filter({ hasText: '纯文字' }).waitFor()
  assert.ok(await button('应用参考图').isDisabled())
  await field('视觉结构 JSON').fill(JSON.stringify({ regions: [{ height: 100, columns: [
    { width: 40, text: '展览日程\n周六' }, { width: 60, text: '参观须知', background: '#aadbdd' },
  ] }] }))
  await click('导入并预览')
  await preview.getByText('展览日程', { exact: true }).waitFor()
  await preview.locator('[data-columns="2"]').waitFor()
  await click('手机提案')
  await preview.locator('[data-columns="1"]').waitFor()
  await fits()
  await applyUndo('展览日程')
  assert.equal(await page.evaluate(() => window.ocrProbe.calls), 3)
  assert.deepEqual(errors, [])
  console.log('P9.37 通过：无 OCR、转录与校对、分区分栏、模拟 OCR 定位/失败/换图、视觉导入、摘要隔离、320/375px、应用撤销。')
} finally {
  await browser.close()
}
