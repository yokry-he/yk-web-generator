// 本机合成两排非等宽图文卡片，禁止访问接口、账号数据及外部资源。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') && route.request().method() === 'GET')
      return route.continue()
    errors.push('非演示请求')
    return route.abort()
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByLabel(name, { exact: true })
  const enter = async (name, value) => {
    await field(name).fill(value)
    await field(name).press('Enter')
  }
  const panel = page.locator('.reference-design')
  const preview = panel.locator('.plan-preview')
  const sheet = page.locator('.design-sheet')
  const fits = async () => {
    assert.ok(await panel.evaluate(el => {
      const { left, right } = el.getBoundingClientRect()
      return el.scrollWidth <= el.clientWidth + 1 &&
        [...el.querySelectorAll('.region-editor button,.region-editor input,.region-editor textarea')].every(control => {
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
    canvas.width = 256
    canvas.height = 180
    const ctx = canvas.getContext('2d')
    const fill = (color, ...args) => {
      ctx.fillStyle = color
      ctx.fillRect(...args)
    }
    fill('#ffffff', 0, 0, 256, 180)
    fill('#d2d2d2', 10, 6, 152, 90)
    fill('#457763', 164, 6, 82, 90)
    fill('#233455', 18, 12, 136, 48)
    for (let x = 20; x < 120; x += 5) {
      fill('#111111', x, 66, 3, 8)
      fill('#111111', x, 82, 3, 4)
    }
    fill('#887755', 10, 99, 60, 75)
    fill('#445566', 72, 99, 80, 75)
    fill('#f2bc12', 154, 99, 92, 75)
    return canvas.toDataURL().split(',')[1]
  })
  await panel.locator('input[type=file]').setInputFiles({
    name: 'mixed.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
  })
  await preview.locator('[data-columns="3"]').waitFor()
  await preview.locator('.yk-canvas-image').waitFor()
  assert.equal(await field('列宽权重').inputValue(), '59')
  await field('第 1 列转录文字').fill('山海展览\n展览说明')
  await enter('第 1 列配图 1 高度', '164')
  await fits()
  await page.setViewportSize({ width: 320, height: 720 })
  await panel.locator('.reference-type-summary').click()
  await button('第 1 列下移行').press('Enter')
  assert.equal(await field('第 1 列转录文字').inputValue(), '展览说明\n山海展览')
  await panel.locator('.picture-position').first().click()
  await page.getByText('第 1 行后 · 展览说明', { exact: true }).last().click()
  await fits()
  await enter('拆分后上区高度百分比', '35')
  await button('拆分区域').press('Enter')
  await button('分区 3 第 3 列').waitFor()
  assert.equal(await field('第 1 列转录文字').inputValue(), '展览说明')
  await button('合并下区').click()
  await button('撤销校对').press('Enter')
  await button('分区 3 第 3 列').waitFor()
  await button('重做校对').press('Enter')
  assert.equal(await field('第 1 列转录文字').inputValue(), '展览说明\n山海展览')
  await fits()
  const verify = async root => {
    const heading = root.locator('.yk-canvas-heading').filter({ hasText: '山海展览' })
    await heading.waitFor()
    assert.deepEqual(await heading.evaluate(el => {
      const picture = el.previousElementSibling
      return [picture.classList.contains('yk-canvas-image'), picture.style.height,
        picture.previousElementSibling.textContent.trim(), el.parentElement.parentElement.style.gridTemplateColumns]
    }), [true, '164px', '展览说明', 'minmax(0px, 59fr) minmax(0px, 32fr)'])
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await verify(preview)
  assert.equal(await sheet.getByText('山海展览').count(), 0)
  await button('应用参考图').click()
  await verify(sheet)
  await button('撤销').click()
  await sheet.getByText('山海展览').waitFor({ state: 'hidden' })
  await button('重做').click()
  await verify(sheet)
  assert.deepEqual(errors, [])
  console.log('混排卡片通过：两排非等宽、配图和行排序、按比例拆合、草稿与项目撤销重做、桌面和 320px。')
} finally {
  await browser.close()
}
