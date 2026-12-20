import assert from 'node:assert/strict'

async function checkScroll(page) {
  const right = page.locator('.design-right')
  await right.locator('[aria-describedby$="-width-hint"]').waitFor()
  const description = await right
    .locator('[aria-describedby$="-width-hint"]')
    .evaluate((el) => document.getElementById(el.getAttribute('aria-describedby'))?.textContent.trim())
  assert.equal(description, '0 表示不限宽度')
  // 滚动到长属性面板和画布底部，再尝试滚动根文档；顶栏、三栏都应留在视口。
  const bounds = await page.evaluate(() => {
    const panel = document.querySelector('.design-right')
    const viewport = document.querySelector('.design-viewport')
    panel.scrollTop = panel.scrollHeight
    viewport.scrollTop = viewport.scrollHeight
    window.scrollTo(0, document.documentElement.scrollHeight)
    return {
      gap: document.documentElement.scrollHeight - innerHeight,
      top: document.querySelector('.design-toolbar').getBoundingClientRect().top,
      bottom: innerHeight - viewport.getBoundingClientRect().bottom,
      offset: panel.scrollTop,
    }
  })
  assert.ok(bounds.offset > 0, '属性栏未独立滚动')
  assert.equal(bounds.gap, 0, '长属性面板撑高了整页')
  assert.equal(bounds.top, 0)
  assert.ok(Math.abs(bounds.bottom) <= 1)
}

async function checkWidget({ page, click, sheet, saved }) {
  const photo = sheet.locator('.widget-photo')
  await click('编辑第 2 项：艺术展馆')
  assert.equal(await photo.getAttribute('alt'), '艺术展馆')
  await click('上移第 2 项')
  await page.locator('[aria-label="编辑第 1 项：艺术展馆"][aria-pressed="true"]').waitFor()
  await click('撤销')
  await page.locator('[aria-label="编辑第 2 项：艺术展馆"][aria-pressed="true"]').waitFor()
  await saved()
  await click('预览')
  assert.equal(await photo.getAttribute('alt'), '山间小屋', '编辑选片污染了访客预览')
  await click('退出预览')
  const widget = sheet.locator('.yk-canvas-widget')
  await widget.click({ button: 'right', position: { x: 40, y: 12 } })
  await page.getByText('复制样式', { exact: true }).waitFor()
  await page.keyboard.press('Delete')
  assert.equal(await widget.count(), 1, '菜单打开时误删了图层')
  await page.keyboard.press('Escape')
  await page.locator('[data-canvas-key-scope]').waitFor({ state: 'detached' })
  assert.equal(await sheet.locator('.yk-canvas-widget.yk-canvas-selected').count(), 1)
  const search = page.getByLabel('搜索图层', { exact: true })
  await search.fill('不存在的图层')
  await page.locator('.layer-search-status').filter({ hasText: '无匹配' }).waitFor()
  await click('多选图层')
  await search.fill('标题')
  await search.press('Enter')
  await sheet.locator('.yk-canvas-heading.yk-canvas-selected').waitFor()
  assert.equal(await sheet.locator('.yk-canvas-additional').count(), 0)
  await search.fill('艺术展馆')
  await search.press('ArrowDown')
  await sheet.locator('.yk-canvas-widget.yk-canvas-selected').waitFor()
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
}

async function checkView({ page, click, text, sheet, btn }) {
  const view = page.locator('.design-viewport')
  const zoom = async (label) => {
    await click('画布缩放')
    await text(label).last().click()
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
  }
  await click('画布设置')
  await click('1920')
  await page.keyboard.press('Escape')
  await btn('布局检查').waitFor({ state: 'hidden' })
  await zoom('适合宽度')
  for (const width of [1800, 1440, 810, 390, 320, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.waitForFunction(() => {
      const el = document.querySelector('.design-viewport')
      const content = el.clientWidth - 2 * parseFloat(getComputedStyle(el).paddingLeft)
      const sheet = el.querySelector('.design-sheet').getBoundingClientRect()
      return Math.abs(content - sheet.width) < 20 && el.scrollWidth <= el.clientWidth + 1
    })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    if (width === 810) {
      await btn('平移画布').tap()
      const heading = await sheet.locator('.yk-canvas-heading').first().boundingBox()
      await page.touchscreen.tap(heading.x + heading.width / 2, heading.y + heading.height / 2)
      assert.equal(await sheet.locator('.yk-canvas-widget.yk-canvas-selected').count(), 1)
      await btn('平移画布').tap()
    }
    if (width === 390) {
      const full = sheet.locator('.yk-canvas-section').first()
      await full.click({ position: { x: 3, y: 3 } })
      await sheet.locator('.yk-canvas-section.yk-canvas-selected').waitFor()
      await page.waitForFunction(() => document.querySelector('.design-viewport').scrollWidth <= 390)
      await sheet.locator('.yk-canvas-widget').click()
    }
    if (width === 320) {
      await click('画布缩放')
      await text('聚焦选区').last().waitFor()
      await page.keyboard.press('Escape')
      await click('属性面板')
      await click('编辑第 2 项：艺术展馆')
      const field = page.locator('.widget-editor-fields input').first()
      await field.focus()
      assert.ok(
        await field.evaluate(
          (el) =>
            !el.dispatchEvent(
              new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }),
            ),
        ),
        '属性抽屉没有接管保存快捷键',
      )
      const editor = page.locator('.widget-editor')
      assert.ok(
        await editor.evaluate(
          (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
        ),
      )
      await page.keyboard.press('Escape')
      await editor.waitFor({ state: 'hidden' })
      assert.equal(await sheet.locator('.widget-photo').getAttribute('alt'), '艺术展馆')
    }
  }
  await zoom('150%')
  const surface = sheet.locator('.yk-canvas-design').first()
  await surface.focus()
  await page.keyboard.press('Shift+Digit1')
  await page.locator('.design-zoom.is-fitting').waitFor()
  await zoom('150%')
  const bounds = await view.boundingBox()
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2
  const position = () => view.evaluate((el) => [el.scrollLeft, el.scrollTop])
  const pan = async (button, delta) => {
    const before = await position()
    await page.mouse.move(x, y)
    await page.mouse.down({ button })
    await page.mouse.move(x - delta, y, { steps: 6 })
    await page.mouse.up({ button })
    assert.ok(Math.abs((await position())[0] - before[0] - delta) < 2, '未按手势移动视野')
    assert.equal(await sheet.locator('.yk-canvas-widget.yk-canvas-selected').count(), 1)
  }
  await pan('middle', 120)
  await sheet.locator('.yk-canvas-selected').focus()
  await page.keyboard.down('Space')
  await pan('left', -60)
  await page.keyboard.up('Space')
  await click('平移画布')
  await pan('left', -90)
  await page.keyboard.press('Escape')
  await page.locator('.design-viewport:not(.is-panning)').waitFor()
  const localX = async () =>
    sheet.evaluate((el, x) => (x - el.getBoundingClientRect().left) / parseFloat(getComputedStyle(el).zoom), x)
  await page.mouse.move(x, y)
  const before = await localX()
  // 低速触控板连续帧单次不足 1%，不能因为每帧取整而完全无响应。
  await view.evaluate(
    async (el, { x, y }) => {
      for (let i = 0; i < 8; i++) {
        el.dispatchEvent(
          new WheelEvent('wheel', { deltaY: -1, ctrlKey: true, cancelable: true, clientX: x, clientY: y }),
        )
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
    },
    { x, y },
  )
  assert.ok(await sheet.evaluate((el) => parseFloat(getComputedStyle(el).zoom) > 1.5))
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -90)
  await page.keyboard.up('Control')
  await page.waitForFunction(
    () => parseFloat(getComputedStyle(document.querySelector('.design-sheet')).zoom) > 1.6,
  )
  assert.ok(Math.abs((await localX()) - before) < 3, '缩放没有锚定光标')
  await zoom('聚焦选区')
  const box = await sheet.locator('.yk-canvas-selected').boundingBox()
  assert.ok(
    box.x >= bounds.x &&
      box.y >= bounds.y &&
      box.x + box.width <= bounds.x + bounds.width + 1 &&
      box.y + box.height <= bounds.y + bounds.height + 1,
    '缩放后未能完整呈现选区',
  )
  await click('桌面端')
  await zoom('100%')
  await checkScroll(page)
}

async function checkEditing({ page, sheet, click, text, btn }) {
  const layers = sheet.locator('.yk-canvas-section > [data-node-id]')
  const ids = await layers.evaluateAll((els) => els.map((el) => el.dataset.nodeId))
  const row = (i) => page.locator('[data-layer-id="' + ids[i] + '"]')
  const item = (i) => sheet.locator('[data-node-id="' + ids[i] + '"]')
  const menu = async (label) => {
    await click('图层操作')
    await text(label).last().click()
    await page.locator('[data-canvas-key-scope]').waitFor({ state: 'detached' })
  }
  const size = (i) => item(i).evaluate((el) => getComputedStyle(el).fontSize)
  const sizes = await Promise.all([size(0), size(1), size(2)])
  assert.notEqual(sizes[0], sizes[1])
  await item(1).click()
  for (const key of ['Control+d', 'Control+z', 'Control+Shift+z']) {
    await page.keyboard.press(key)
    await page.waitForFunction(() => document.activeElement.matches('.yk-canvas-heading.yk-canvas-selected'))
  }
  await page.keyboard.press('F2')
  await sheet.locator('.yk-canvas-heading.yk-canvas-selected .yk-canvas-input').waitFor()
  assert.equal(await item(1).locator('.yk-canvas-input').count(), 0, '复制后修改到了原件')
  await page.keyboard.press('Escape')
  await click('撤销')
  await row(1).click()
  await page.keyboard.press('Control+Alt+c')
  await row(2).click()
  await page.keyboard.press('Control+Alt+v')
  assert.equal(await size(2), sizes[1])
  await click('撤销')
  await row(2).click()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Delete')
  assert.equal(await item(2).count(), 1)
  await row(1).click()
  await menu('复制样式')
  await row(0).click()
  await row(2).click({ modifiers: ['Shift'] })
  await menu('粘贴样式')
  assert.deepEqual(await Promise.all([size(0), size(2)]), [sizes[1], sizes[1]])
  assert.equal(await sheet.locator('.yk-canvas-additional').count(), 1)
  await click('撤销')
  assert.deepEqual(await Promise.all([size(0), size(2)]), [sizes[0], sizes[2]])
  for (const i of [0, 2]) {
    await row(i).click()
    await page.locator('[aria-label="定位"]').first().click()
    await text('绝对定位').last().click()
  }
  await row(0).click({ modifiers: ['Shift'] })
  await item(0).focus()
  const positions = () => Promise.all([0, 2].map(async (i) => (await item(i).boundingBox()).y))
  const initial = await positions()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  assert.deepEqual(
    await positions(),
    initial.map((value) => value + 11),
  )
  await click('撤销')
  assert.deepEqual(await positions(), initial, '连续微移没有合并撤销')
  await btn('重做').waitFor()
}

export async function verifyDesignNavigation(fixture) {
  const { page, click, add, saved } = fixture
  await page.setViewportSize({ width: 1800, height: 1037 })
  await click('首屏封面')
  await add('添加图片轮播')
  await checkScroll(page)
  await checkWidget(fixture)
  await checkView(fixture)
  await checkEditing(fixture)
  await saved()
}
