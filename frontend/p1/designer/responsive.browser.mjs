// 使用独立演示上下文，不访问账号和业务服务。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 820 }, reducedMotion: 'reduce' })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const input = (name) => page.locator('input[aria-label="' + name + '"]')
  const modal = page.getByRole('dialog', { name: '响应式断点' })
  async function open() {
    await button('画布设置').press('Enter')
    await button('响应式断点').press('Enter')
    await modal.waitFor()
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await button('进入设计器').click()
  await button('画布设置').click()
  await input('画布宽度').fill('670')
  await input('画布宽度').press('Enter')
  await button('响应式断点').click()
  await input('平板端上限').fill('650')
  await modal.getByRole('alert').waitFor()
  assert.ok(await button('应用').isDisabled())
  await input('移动端上限').fill('640')
  await input('平板端上限').fill('900')
  await modal.getByRole('switch').click()
  await input('容器单列阈值').fill('630')
  await button('应用').click()
  await modal.waitFor({ state: 'hidden' })
  assert.equal(await button('平板端').getAttribute('aria-pressed'), 'true')
  await button('撤销').click()
  assert.equal(await button('移动端').getAttribute('aria-pressed'), 'true')
  await button('重做').click()
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await button('预览').click()
  const link = page.getByRole('link', { name: '独立预览' })
  const visitor = await context.newPage()
  visitor.setDefaultTimeout(6000)
  await visitor.goto(new URL(await link.getAttribute('href'), page.url()).href)
  // Mori 导航两侧各留 20px，670px 视口刚好得到 630px 内容宽度。
  for (const [width, flow, font] of [[671, 'row', '44px'], [670, 'column', '44px'], [641, 'column', '44px'], [640, 'column', '28px']]) {
    await visitor.setViewportSize({ width, height: 740 })
    await visitor.waitForFunction(({ flow, font }) => {
      const heading = document.querySelector('.yk-canvas-heading')
      return heading && getComputedStyle(heading).fontSize === font &&
        document.querySelector('.yk-canvas-section')?.getAttribute('data-flow') === flow
    }, { flow, font })
  }
  await visitor.close()
  await button('退出预览').click()
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 720 })
    await open()
    assert.equal(await input('容器单列阈值').inputValue(), '630')
    await modal.locator('summary').first().press('Enter')
    assert.ok(await modal.evaluate((root) => [root, ...root.querySelectorAll('.responsive-content,.responsive-line,.responsive-child')]
      .every((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1)), width + 'px 溢出')
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    assert.ok(await button('画布设置').evaluate((el) => document.activeElement === el))
  }
  assert.deepEqual(errors, [])
  console.log('响应式断点：阈值校验、切端、撤销重做、继承、焦点和四档宽度通过。')
} finally {
  await browser.close()
}
