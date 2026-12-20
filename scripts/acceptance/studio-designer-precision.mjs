import assert from 'node:assert/strict'

// 使用实际工具栏、画布和属性面板编辑，同一场景兼容演示存储及账号沙箱。
export async function verifyDesignPrecision({ page, btn, click, text, sheet, saved, add, named, openPreview }) {
  const input = (name) => page.locator('input[aria-label="' + name + '"]')
  const field = async (name, value) => {
    await input(name).fill(String(value))
    await input(name).blur()
  }
  const choose = async (name, option) => {
    await page
      .locator('[aria-label="' + name + '"]')
      .first()
      .click()
    await text(option).last().click()
  }
  const menu = async (name) => {
    await click('图层操作')
    await text(name).last().click()
  }
  const settings = () => click('画布设置')
  await settings()
  await click('320')
  for (const [width, device] of [
    [320, '移动端'],
    [700, '移动端'],
    [701, '平板端'],
    [1024, '平板端'],
    [1025, '桌面端'],
  ]) {
    if (width !== 320) await field('画布宽度', width)
    await page.waitForFunction((w) => document.querySelector('.design-sheet').clientWidth === w, width)
    assert.equal(await btn(device).getAttribute('aria-pressed'), 'true')
  }
  await click('恢复默认')
  await page.keyboard.press('Escape')
  await btn('布局检查').waitFor({ state: 'hidden' })
  assert.ok(await btn('画布设置').evaluate((el) => el === document.activeElement))

  await click('首屏封面')
  const layers = sheet.locator('.yk-canvas-section > [data-node-id]')
  const ids = await layers.evaluateAll((els) => els.map((el) => el.dataset.nodeId))
  assert.ok(ids.length >= 3)
  const item = (i) => sheet.locator('[data-node-id="' + ids[i] + '"]')
  const row = (i) => page.locator('[data-layer-id="' + ids[i] + '"]')
  await row(2).dragTo(row(0), { targetPosition: { x: 68, y: 3 } })
  await page.waitForFunction(
    (id) => document.querySelector('.yk-canvas-section > [data-node-id]').dataset.nodeId === id,
    ids[2],
  )
  await click('撤销')
  assert.equal(await layers.first().getAttribute('data-node-id'), ids[0])
  for (const [i, x, y] of [
    [0, 5, 12],
    [1, 40, 132],
    [2, 73, 224],
  ]) {
    await row(i).click()
    await choose('定位', '绝对定位')
    await field('宽度', 20)
    // 保证两段文字明显重叠；小角标叠在大型图层上不属于冲突。
    if (i !== 1) await field('最小高度', 100)
    await field('水平位置', x)
    await field('垂直位置', y)
  }
  const axes = async (axis) => Promise.all([0, 1, 2].map(async (i) => (await item(i).boundingBox())[axis]))
  const before = await axes('y')
  await row(0).click({ modifiers: ['Shift'] })
  await row(1).click({ modifiers: ['Shift'] })
  await click('顶部对齐')
  const top = await axes('y')
  assert.ok(Math.max(...top) - Math.min(...top) < 1)
  await click('水平等距分布')
  const x = await axes('x')
  assert.ok(Math.abs(x[1] * 2 - x[0] - x[2]) < 2)
  await click('撤销')
  await click('撤销')
  assert.deepEqual(await axes('y'), before)
  await btn('左对齐').waitFor()
  await click('左对齐')
  await click('顶部对齐')
  await settings()
  await click('布局检查')
  await page
    .getByRole('button', { name: /^定位图层：/ })
    .first()
    .click()
  await btn('关闭布局检查').waitFor({ state: 'hidden' })
  assert.equal(await sheet.locator('.yk-canvas-selected').count(), 1)
  await click('撤销')
  await click('撤销')
  await click('取消选择')
  await row(1).click()
  const handle = sheet.locator('.transform-move')
  const grip = await handle.boundingBox()
  const p = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }
  const dx = (await item(0).boundingBox()).x - (await item(1).boundingBox()).x + 2
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + dx, p.y + 8, { steps: 6 })
  await sheet.locator('.transform-peer-guide').first().waitFor()
  await page.keyboard.down('Alt')
  await sheet.locator('.transform-peer-guide').first().waitFor({ state: 'hidden' })
  await page.keyboard.up('Alt')
  await page.mouse.up()
  await click('撤销')
  await named('新增页面', '组件测试')
  await add('添加按钮')
  await text('点按切换').click()
  await text('选中').last().click()
  await field('选中背景色十六进制值', '#005599')
  await settings()
  await click('1440')
  await btn('恢复默认').press('Enter')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Escape')
  assert.equal(await sheet.locator('.yk-canvas-button').count(), 1)
  await menu('设为可复用组件')
  await click('新建变体')
  await field('变体名称', '蓝色强调')
  await field('变体背景色十六进制值', '#2468ab')
  await btn('重置变体背景色').press('Enter')
  assert.ok(await page.evaluate(() => document.activeElement !== document.body))
  // 模拟焦点意外落回 body。弹窗保持打开，画布不得响应删除、撤销等快捷键。
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Control+z')
  assert.equal(await sheet.locator('.yk-canvas-button').count(), 1)
  await field('变体背景色十六进制值', '#2468ab')
  await page.setViewportSize({ width: 390, height: 760 })
  await page.locator('.design-right').waitFor({ state: 'detached' })
  assert.equal(await input('变体名称').inputValue(), '蓝色强调')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('.design-right').waitFor()
  assert.equal((await input('变体背景色十六进制值').inputValue()).toLowerCase(), '#2468ab')
  await click('应用变体')
  await menu('插入关联实例')
  await choose('选择实例变体', '蓝色强调')
  const instance = sheet.locator('.yk-instance-scope .yk-canvas-button')
  const checkColor = async () =>
    assert.equal(await instance.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(36, 104, 171)')
  await checkColor()
  await field('圆角', 23)
  await click('清除局部覆盖')
  await text('桌面端 · 变体：蓝色强调').waitFor()
  await checkColor()
  await saved()
  await page.reload()
  await choose('选择页面', '组件测试')
  await instance.waitFor()
  await checkColor()
  const tab = await openPreview()
  const buttons = tab.locator('[aria-pressed]')
  assert.equal(await buttons.count(), 2)
  await buttons.last().click()
  assert.equal(await buttons.last().getAttribute('aria-pressed'), 'true')
  assert.equal(await buttons.first().getAttribute('aria-pressed'), 'false')
  assert.equal(
    await tab
      .locator('.yk-instance-scope .yk-canvas-button')
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(0, 85, 153)',
  )
  await tab.close()
  await click('退出预览')
  await page.setViewportSize({ width: 675, height: 720 })
  await btn('画布设置').press('Enter')
  await btn('布局检查').waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '画布宽度')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const snap = page.getByRole('switch', { name: '智能吸附' })
  await snap.click()
  assert.equal(await snap.getAttribute('aria-checked'), 'false')
  await page.keyboard.press('Escape')
  await btn('布局检查').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 320, height: 720 })
  await settings()
  assert.equal(await snap.getAttribute('aria-checked'), 'false')
  await click('375')
  assert.equal(await sheet.evaluate((el) => el.clientWidth), 375)
  assert.ok(
    await page
      .locator('.canvas-options')
      .evaluate((el) => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1),
  )
  await page.keyboard.press('Escape')
  await btn('布局检查').waitFor({ state: 'hidden' })
  assert.ok(await page.locator('.design-strip').evaluate((el) => el.scrollWidth <= el.clientWidth))
}
