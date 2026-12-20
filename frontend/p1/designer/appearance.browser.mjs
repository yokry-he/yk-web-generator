// 仅使用 5182 演示站的全新浏览器上下文，不连接账号或业务数据。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const errors = []
  context.on('page', (tab) => tab.on('pageerror', (error) => errors.push(error.message)))
  await context.route('**/api/**', (route) => {
    errors.push('演示站不应请求业务接口')
    return route.abort()
  })
  const page = await context.newPage()
  context.setDefaultTimeout(8000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const panel = page.locator('.inspector-panel')
  const selected = page.locator('.design-sheet .yk-canvas-selected')
  const input = (name) => panel.locator('input[aria-label="' + name + '"]')
  async function number(name, value) {
    const field = input(name)
    await field.fill(String(value))
    await field.press('Enter')
    await field.blur()
  }
  async function choose(name, value) {
    await click(name)
    await page.getByRole('option', { name: value, exact: true }).click()
  }
  async function expand() {
    for (const name of ['独立圆角', '渐变细节', '多层阴影', '蒙版与混合', '图层滤镜', '排版细节']) {
      if (await button(name).getAttribute('aria-expanded') === 'false') await click(name)
    }
  }
  function read(layer) {
    return layer.evaluate((element) => {
      const { borderRadius, boxShadow, backgroundImage, maskImage, mixBlendMode, filter, letterSpacing } =
        getComputedStyle(element)
      return { borderRadius, boxShadow, backgroundImage, maskImage, mixBlendMode, filter, letterSpacing }
    })
  }
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await click('进入设计器')
  await selected.waitFor()
  await input('渐变终色十六进制值').fill('abcdef')
  await expand()
  for (const [label, value] of [['左上圆角', 15], ['右上圆角', 20], ['左下圆角', 5], ['右下圆角', 9]]) {
    await number(label, value)
  }
  await choose('渐变类型：线性', '径向')
  await input('渐变中间色十六进制值').fill('335566')
  await number('中间色位置', 45)
  await button('蒙版：无蒙版').press('Enter')
  await page.getByRole('option', { name: '线性淡出' }).click()
  await number('蒙版角度', 68)
  await choose('混合模式：正常', '正片叠底')
  await number('字距', 2.5)
  await number('对比度', 110)
  await click('添加阴影')
  await click('添加阴影')
  await number('阴影水平偏移', 4)
  await page.getByRole('switch', { name: '内阴影' }).click()
  await click('上移阴影')
  const desktop = await read(selected)
  assert.equal(desktop.borderRadius, '15px 20px 9px 5px')
  assert.match(desktop.backgroundImage, /^radial-gradient\(.*45%/)
  assert.match(desktop.maskImage, /^linear-gradient\(68deg/)
  assert.match(desktop.boxShadow, /4px 6px .*inset, /)
  assert.equal(desktop.filter, 'contrast(1.1)')
  assert.equal(desktop.mixBlendMode, 'multiply')
  assert.equal(desktop.letterSpacing, '2.5px')
  await click('撤销')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.yk-canvas-selected')).boxShadow.endsWith('inset'))
  await click('重做')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.yk-canvas-selected')).boxShadow.includes('inset,'))
  assert.deepEqual(await read(selected), desktop)

  await click('移动端')
  await expand()
  await number('左上圆角', 0)
  await number('对比度', 90)
  await click('关闭中间色')
  await click('删除阴影')
  await click('删除阴影')
  await choose('蒙版：线性淡出', '无蒙版')
  const mobile = await read(selected)
  assert.equal(mobile.borderRadius, '0px 20px 9px 5px')
  assert.equal(mobile.boxShadow, 'none')
  assert.equal(mobile.filter, 'contrast(0.9)')
  assert.equal(mobile.maskImage, 'none')
  assert.doesNotMatch(mobile.backgroundImage, /45%/)
  await click('平板端')
  assert.deepEqual(await read(selected), desktop)
  await click('桌面端')
  await page.getByRole('status').filter({ hasText: '已保存' }).first().waitFor()
  await page.reload()
  await selected.waitFor()
  assert.deepEqual(await read(selected), desktop)

  await click('预览')
  const [preview] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('link', { name: '独立预览' }).click(),
  ])
  const heading = preview.locator('.yk-canvas-heading').first()
  assert.deepEqual(await read(heading), desktop)
  await preview.setViewportSize({ width: 390, height: 780 })
  await preview.waitForFunction(() => getComputedStyle(document.querySelector('.yk-canvas-heading')).boxShadow === 'none')
  assert.deepEqual(await read(heading), mobile)
  await preview.close()

  await page.reload()
  await selected.waitFor()
  for (const width of [1440, 1120, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    if (width < 1200) {
      await page.locator('.design-right').waitFor({ state: 'hidden' })
      await click('属性面板')
    }
    await panel.waitFor()
    await expand()
    const overflow = await panel.evaluate((root) => {
      const fields = root.querySelectorAll('.appearance-section, .appearance-field, .appearance-input, .shadow-tools, .shadow-picker')
      return [root, ...fields].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className)
    })
    assert.deepEqual(overflow, [], width + 'px 属性栏横向溢出')
    if (width < 1200) {
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }
  }
  assert.deepEqual(errors, [])
  console.log('高级外观通过：编辑、撤销与重做、断点继承、重开、独立预览及五档面板宽度。')
} finally {
  await browser.close()
}
