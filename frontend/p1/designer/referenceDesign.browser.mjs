// 合成一张无沟槽双栏截图。只读本机演示资源，不复用账号或项目。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') &&
      route.request().method() === 'GET') return route.continue()
    errors.push('出现非演示资源请求')
    return route.abort()
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true })
  const panel = page.locator('.reference-design')
  const preview = panel.locator('.plan-preview')
  const sheet = page.locator('.design-sheet')
  const right = button('分区 2 第 2 列')
  const ratio = async () => (await right.boundingBox()).width / (await panel.locator('canvas').boundingBox()).width
  const fits = async () => {
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await panel.locator('.reference-map').evaluate((el) => {
      const { left, right } = el.getBoundingClientRect()
      return [...el.querySelectorAll('input,button')].every((control) => {
        const box = control.getBoundingClientRect()
        return !box.width || (box.left >= left - 1 && box.right <= right + 1)
      })
    }))
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await button('进入设计器').click()
  await button('AI 创作').click()
  await page.locator('.writing-task[aria-label="参考图"]').click()
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 800
    canvas.height = 600
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#102754'
    ctx.fillRect(0, 0, 800, 300)
    ctx.fillStyle = '#227755'
    ctx.fillRect(0, 300, 200, 300)
    ctx.fillStyle = '#ffcc66'
    ctx.fillRect(200, 300, 600, 300)
    return canvas.toDataURL().split(',')[1]
  })
  await panel.locator('input[type=file]').setInputFiles({
    name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
  })
  await preview.locator('[data-columns="2"]').waitFor()
  await button('导入视觉结构').click()
  await field('视觉结构 JSON').fill(JSON.stringify({ regions: [
    { columns: [{ text: '新作预告\n风景展', lines: [
      { role: 'text', fontSize: 14 }, { role: 'heading', fontSize: 52, textAlign: 'center' },
    ] }] },
    { columns: [{ text: '展讯' }, { text: '浏览展览', justify: 'end',
      lines: [{ role: 'button', background: '#334455', textAlign: 'right' }] }] },
  ] }))
  await button('导入并预览').click()
  await preview.locator('.yk-canvas-text').filter({ hasText: '新作预告' }).waitFor()
  await preview.locator('.yk-canvas-heading').filter({ hasText: '风景展' }).waitFor()
  const action = preview.locator('.yk-canvas-button').filter({ hasText: '浏览展览' })
  assert.deepEqual(await action.evaluate((el) => [el.parentElement.style.justifyContent, el.style.alignSelf,
    el.style.backgroundColor, el.querySelectorAll('a[href]').length]), ['end', 'end', 'rgb(51, 68, 85)', 0])
  await fits()
  await button('还原识别布局').click()
  await button('还原').click()
  await panel.getByText('仅生成布局，不含示例文案').click()
  await preview.getByText('精选作品').waitFor({ state: 'hidden' })
  assert.equal(await preview.locator('.yk-canvas-heading').count(), 0)
  await preview.locator('[data-columns="2"]').waitFor()
  await fits()
  assert.ok(Math.abs(await ratio() - 0.75) < 0.01)
  await right.press('Enter')
  assert.equal(await right.getAttribute('aria-pressed'), 'true')
  assert.equal(await field('列宽权重').inputValue(), '75')
  await page.setViewportSize({ width: 320, height: 720 })
  await fits()
  const enter = async (name, value) => {
    await field(name).fill(value)
    await field(name).press('Enter')
  }
  await enter('列宽权重', '25')
  assert.ok(Math.abs(await ratio() - 0.5) < 0.01)
  await enter('分区高度百分比', '60')
  assert.ok(Math.abs((await right.boundingBox()).height / (await panel.locator('canvas').boundingBox()).height - 0.6) < 0.01)
  await button('#102754').click()
  assert.equal(await field('参考背景色十六进制值').inputValue(), '#102754')
  await enter('参考背景色十六进制值', '#334455')
  await field('第 2 列转录文字').fill('右栏标题\n内容')
  await enter('分区边距百分比', '3')
  await enter('分区列距百分比', '4')
  assert.ok(Math.abs(await ratio() - 0.45) < 0.01)
  await panel.locator('.reference-type-summary').click()
  await enter('第 2 列字号', '38')
  await button('第 2 列居中对齐').click()
  await enter('第 2 列文字色十六进制值', '#ffdd99')
  const checkLine = async (root) => {
    const title = root.getByText('右栏标题', { exact: true })
    const style = await title.evaluate((el) => {
      const heading = el.closest('.yk-canvas-heading')
      const grid = heading.closest('[data-columns]')
      return [heading.style.fontSize, heading.style.textAlign, heading.style.color, grid.style.gap]
    })
    assert.deepEqual(style, ['38px', 'center', 'rgb(255, 221, 153)', '44px'])
  }
  await checkLine(preview)
  const cardColor = (root) => root.getByText('右栏标题', { exact: true })
    .evaluate((el) => getComputedStyle(el.closest('.yk-canvas-section')).backgroundColor)
  assert.equal(await cardColor(preview), 'rgb(51, 68, 85)')
  assert.equal(await sheet.getByText('右栏标题').count(), 0)
  await fits()
  await page.setViewportSize({ width: 1440, height: 900 })
  await fits()
  await button('导入视觉结构').click()
  await field('视觉结构 JSON').fill('{"regions":[{"columns":[{"text":"危险跳转","lines":[{"href":"#"}]}]}]}')
  await button('导入并预览').click()
  await panel.getByText(/包含未知字段/).waitFor()
  assert.equal(await button('应用参考图').isDisabled(), true)
  await button('放弃导入').click()
  await button('应用参考图').click()
  await panel.waitFor({ state: 'hidden' })
  await checkLine(sheet)
  assert.equal(await cardColor(sheet), 'rgb(51, 68, 85)')
  await button('撤销').click()
  assert.equal(await sheet.getByText('右栏标题').count(), 0)
  await button('重做').click()
  assert.equal(await cardColor(sheet), 'rgb(51, 68, 85)')
  await checkLine(sheet)
  assert.deepEqual(errors, [])
  console.log('参考图校正通过：通栏拼色、键盘选列、宽高、取色、边距、列距、逐行样式、非法导入、桌面与 320px、预览、应用、撤销与重做。')
} finally {
  await browser.close()
}
