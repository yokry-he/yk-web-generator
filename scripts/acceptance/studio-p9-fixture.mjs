import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

export async function withCover(test) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(8500)
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== 'http://localhost:5182' || url.pathname.startsWith('/api/')) {
        errors.push('演示不应访问外部资源或业务接口')
        return route.abort()
      }
      return route.continue()
    })
    await page.goto('http://localhost:5182/p1/')
    await click('新建项目')
    await page.getByText('空白项目', { exact: true }).first().click()
    await page.getByLabel('项目名称', { exact: true }).fill('松间咖啡')
    await page.locator('button[type=submit]').click()
    await page.getByRole('button', { name: '新建项目', exact: true }).last().click()
    await click('进入设计器')
    await click('首屏封面')
    await test(page, click)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
