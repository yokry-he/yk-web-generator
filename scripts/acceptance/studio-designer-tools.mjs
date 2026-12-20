import assert from 'node:assert/strict'

// 在独立空白验收项目执行，复用 studio-designer-next 的登录、错误收集和保存检查。
export async function verifyDesignTools({ page, btn, click, text, sheet, saved, add, named, openPreview }) {
  const layer = sheet.locator('.yk-canvas-selected')
  const heading = sheet.locator('.yk-canvas-heading').first()
  const expectSize = (size) =>
    page.waitForFunction(
      (px) => getComputedStyle(document.querySelector('.design-sheet .yk-canvas-heading')).fontSize === px,
      size,
    )
  const menu = async (name) => {
    await click('图层操作')
    await text(name).last().click()
  }
  const drag = async (handle, dx, dy) => {
    const grip = sheet.locator('.transform-' + handle)
    await grip.waitFor()
    await grip.hover()
    const box = await grip.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
    await page.mouse.up()
  }
  const number = async (name, value) => {
    const input = page.locator('input[aria-label="' + name + '"]')
    await input.fill(String(value))
    await input.blur()
  }
  await click('首屏封面')
  if (new URL(page.url()).pathname === '/studio/') {
    await saved()
    // 仅在验收浏览器中模拟一次服务端 413，不改变真实服务的限制。
    const endpoint = '**/api/studio/projects/*'
    await page.route(
      endpoint,
      (route) =>
        route.request().method() === 'PUT' ? route.fulfill({ status: 413, json: {} }) : route.continue(),
      { times: 1 },
    )
    await click('锁定图层')
    await btn('重试保存').waitFor()
    await click('撤销')
    await saved()
    assert.equal(await btn('重试保存').count(), 0)
    await click('重做')
    await saved()
    await click('解锁并编辑')
  }
  await heading.click()
  await menu('重命名图层')
  await page.getByLabel('图层名称').fill('展览标题')
  await click('确定')
  await page.locator('.design-strip').filter({ hasText: '展览标题' }).waitFor()
  await click('平板端')
  await number('字号', 36)
  await expectSize('36px')
  await click('移动端')
  await expectSize('28px')
  await click('桌面端')
  await expectSize('48px')
  await click('专注模式')
  assert.equal(await page.locator('.design-left,.design-right').count(), 0)
  await click('退出专注模式')
  await click('画布缩放')
  await text('75%').click()
  const width = (await heading.boundingBox()).width
  await drag('width', -60, 0)
  assert.ok((await heading.boundingBox()).width < width - 40, '缩放时拖宽没有生效')
  await click('撤销')
  assert.ok(Math.abs((await heading.boundingBox()).width - width) < 2, '一次拖拽应只需撤销一次')
  await click('画布缩放')
  await text('100%').click()
  await page.locator('[aria-label="定位"]').click()
  await text('绝对定位').click()
  await drag('move', 48, 56)
  await page.waitForFunction(() => {
    const el = document.querySelector('.yk-canvas-selected')
    return el && parseFloat(el.style.left) > 0 && parseFloat(el.style.top) > 0
  })
  await click('撤销')
  await click('撤销')
  assert.notEqual(await heading.evaluate((el) => el.style.position), 'absolute')
  await heading.click({ button: 'right' })
  await text('锁定图层').last().click()
  await heading.dblclick()
  assert.equal(await sheet.locator('.yk-canvas-input,.transform-handle').count(), 0)
  await click('解锁并编辑')
  await sheet
    .locator('.yk-canvas-text')
    .first()
    .click({ modifiers: ['Shift'] })
  await click('组合图层')
  await layer.locator('.yk-canvas-heading').waitFor()
  await click('撤销')
  await btn('组合图层').waitFor()
  await click('重做')
  await menu('取消组合')
  await heading.click()
  await menu('设为可复用组件')
  await heading.press('Escape')
  await add('添加按钮')
  await text('切换显隐').click()
  await page.locator('[aria-label="目标容器"]').click()
  await text('1 · 首屏封面').click()
  // 同一次跨页粘贴必须把按钮指向新的容器。
  await sheet
    .locator('.yk-canvas-section')
    .first()
    .click({ position: { x: 10, y: 12 }, modifiers: ['Shift'] })
  await btn('组合图层').waitFor()
  await menu('复制')
  await named('新增页面', '复用页')
  await menu('粘贴')
  assert.equal(await sheet.locator('.yk-canvas-additional').count(), 1)
  await click('预览')
  await sheet.getByRole('button', { name: '了解更多' }).click()
  await heading.waitFor({ state: 'hidden' })
  await click('退出预览')
  await heading.click()
  await click('项目组件库')
  await click('插入独立副本')
  assert.equal(await sheet.locator('.yk-canvas-heading').count(), 2)
  await click('撤销')
  assert.equal(await sheet.locator('.yk-canvas-heading').count(), 1)
  await heading.press('Escape')
  for (const title of ['选项卡', '折叠问答', '图片轮播', '条形图', '表格']) await add('添加' + title)
  assert.equal(await sheet.locator('.yk-canvas-widget').count(), 5)
  await click('素材库')
  await page.locator('.media-drop input[type=file]').setInputFiles('frontend/p1/preview.webp')
  await page.getByLabel('素材名称').fill('验收封面')
  await page.getByLabel('裁剪比例').click()
  await text('正方形 1:1').click()
  await click('添加到素材库')
  await click('收藏 验收封面')
  await click('应用素材 验收封面')
  const photo = sheet.locator('.yk-canvas-photo').last()
  await photo.waitFor()
  assert.ok(
    await photo.evaluate(async (el) => {
      await el.decode()
      return el.naturalWidth > 0 && el.naturalWidth === el.naturalHeight
    }),
  )
  await saved()
  await page.reload()
  await page.locator('[aria-label="选择页面"]').click()
  await text('复用页').click()
  await photo.waitFor()
  const preview = await openPreview()
  await preview.getByRole('tab', { name: '交通路线' }).click()
  await preview.getByText(/从艺术中心站/).waitFor()
  await preview.getByRole('button', { name: '可以拍照吗？' }).click()
  await preview.getByText(/除特别标注/).waitFor()
  await preview.getByRole('button', { name: '下一张' }).click()
  await preview.getByText('艺术展馆', { exact: true }).waitFor()
  for (const width of [320, 768, 1440, 2560]) {
    await preview.setViewportSize({ width, height: 840 })
    await preview.waitForFunction(
      (w) =>
        getComputedStyle(document.querySelector('.yk-canvas-heading')).fontSize ===
        (w === 320 ? '28px' : w === 768 ? '36px' : '48px'),
      width,
    )
    assert.ok(await preview.locator('.yk-canvas-surface').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  await preview.close()
}
