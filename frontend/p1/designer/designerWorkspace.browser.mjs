// 只在新的演示上下文中操作工作区，不读取日常浏览器的偏好和项目。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
context.setDefaultTimeout(8000)
const errors = []
await context.route('**/api/**', (route) => {
  errors.push('演示不应请求业务接口')
  return route.abort()
})
const page = await context.newPage()
page.on('pageerror', (error) => errors.push(error.message))
const button = (name) => page.getByRole('button', { name, exact: true })
const left = page.getByRole('separator', { name: '页面与图层面板宽度' })
const right = page.getByRole('separator', { name: '属性面板宽度' })
const input = page.getByRole('combobox', { name: '搜索命令' })
const dialog = page.getByRole('dialog', { name: '命令面板' })
const width = async (divider) => Number(await divider.getAttribute('aria-valuenow'))
const resize = async (width) => {
  await page.setViewportSize({ width, height: 820 })
  await page.waitForFunction((width) => document.querySelector('.design-body')?.clientWidth === width, width)
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}
async function drag(divider, delta, cancel = false) {
  const box = await divider.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + delta, y, { steps: 4 })
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
}
async function open() {
  await button('命令面板').click()
  await input.waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '搜索命令')
}
async function checkLayout() {
  const bad = await page.evaluate(() => {
    const regions = document.querySelectorAll(
      '.designer,.design-toolbar,.design-strip,.design-left,.design-right,.design-command-panel,.design-command-item',
    )
    return [...regions].filter((el) => el.scrollWidth > el.clientWidth + 1 ||
      el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.className)
  })
  assert.deepEqual(bad, [], '工作区或命令栏不应横向溢出')
}

try {
  await page.goto('http://localhost:5182/p1/')
  if (process.argv.includes('--ink')) {
    await button('工作台外观').click()
    await button('夜幕').click()
    await page.getByText('紧凑', { exact: true }).click()
    await button('应用').click()
    await page.locator('html[data-theme="ink"][data-density="compact"]').waitFor()
  }
  await page.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await button('进入设计器').click()
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  const initial = [await width(left), await width(right)]
  await drag(left, 64)
  await drag(right, -80)
  assert.deepEqual([await width(left), await width(right)], [initial[0] + 64, initial[1] + 80])
  await drag(left, -40, true)
  assert.equal(await width(left), initial[0] + 64)
  await right.press('Shift+ArrowRight')
  await left.press('ArrowRight')
  const saved = [initial[0] + 72, initial[1] + 48]
  assert.deepEqual([await width(left), await width(right)], saved)
  await page.reload()
  await left.waitFor()
  await resize(1200)
  assert.ok((await page.locator('.design-workarea').boundingBox()).width >= 640)
  await checkLayout()
  await resize(1440)
  assert.deepEqual([await width(left), await width(right)], saved)
  await left.press('End')
  assert.equal(await width(left), Number(await left.getAttribute('aria-valuemax')))
  await right.press('Home')
  assert.equal(await width(right), Number(await right.getAttribute('aria-valuemin')))
  await left.dblclick()
  await right.press('Enter')
  assert.deepEqual([await width(left), await width(right)], initial)
  await left.press('End')
  await right.press('End')
  await open()
  await input.fill('重置面板')
  await input.press('Enter')
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual([await width(left), await width(right)], initial)
  assert.equal(await page.evaluate(() => localStorage.getItem('yk-designer-panels-v1:demo')), null)

  await page.getByLabel('搜索图层', { exact: true }).press('Control+k')
  assert.equal(await dialog.count(), 0)
  await left.press('Control+k')
  await input.fill('不存在的命令')
  await input.press('Enter')
  await page.getByText('没有匹配的命令').waitFor()
  await input.fill('端')
  await input.press('ArrowUp')
  await input.press('Enter')
  await dialog.waitFor({ state: 'detached' })
  await page.locator('.sheet-mobile').waitFor()
  await open()
  await input.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.ok(await button('命令面板').evaluate((el) => el === document.activeElement))
  await button('预览').click()
  assert.equal(await left.count(), 0)
  await button('退出预览').press('Control+k')
  assert.equal(await dialog.count(), 0)
  await button('退出预览').click()

  for (const w of [1199, 901, 900, 768, 501, 390, 320]) {
    await resize(w)
    assert.equal(await left.count(), 0)
    assert.equal(await right.count(), 0)
    await checkLayout()
  }
  await open()
  await checkLayout()
  await input.fill('撤销')
  await input.press('Enter')
  assert.equal(await dialog.getByRole('option').getAttribute('aria-disabled'), 'true')
  await input.fill('属性')
  await input.press('Enter')
  await page.locator('.design-properties').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.design-properties').waitFor({ state: 'hidden' })
  await button('页面与图层').click()
  await page.getByLabel('搜索图层', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByLabel('搜索图层', { exact: true }).waitFor({ state: 'hidden' })
  await button('预览').click()
  await checkLayout()
  await button('退出预览').click()
  await resize(1440)
  await button('返回项目').click()
  await button('进入设计器').waitFor()
  await page.keyboard.press('Control+k')
  await page.getByRole('textbox', { name: '搜索项目或资源', exact: true }).waitFor()
  assert.equal(await dialog.count(), 0)
  assert.deepEqual(errors, [])
  console.log('工作区验收通过：双栏调宽、取消与记忆、命令检索、焦点、快捷键隔离和窄屏抽屉。')
} finally {
  await browser.close()
}
