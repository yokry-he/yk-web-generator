import assert from 'node:assert/strict'

// 真实项目、保存与独立预览；仅拦截模型服务，防止测试触发外部计费。
export async function verifyRevision({ page, btn, click, text, sheet, add, saved, openPreview }, live) {
  const panel = page.locator('.selection-review')
  const preview = panel.locator('.proposal-preview')
  const heading = sheet.locator('.yk-canvas-heading').first()
  const font = (el) => el.evaluate((node) => getComputedStyle(node).fontSize)
  const checkbox = panel.locator('.selection-row').getByRole('checkbox')
  const apply = async (n) => {
    await click('应用所选 · ' + n)
    await panel.waitFor({ state: 'hidden' })
  }
  let requests = 0
  const flash = 'deepseek-flash'
  const pro = 'deepseek-v4-pro'
  const labels = { [flash]: 'DeepSeek V4.1 Flash · 1214', [pro]: 'DeepSeek V4 Pro · 0813' }
  const selectModel = async (id) => {
    await panel.locator('[aria-label="DeepSeek 模型"]').click()
    await text(labels[id]).last().click()
    await panel.getByText(labels[id], { exact: true }).waitFor()
  }
  if (live)
    await page.route('**/api/studio/ai', async (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { enabled: true, model: flash, models: [flash, pro] } })
      const { prompt, model } = route.request().postDataJSON()
      assert.equal(model, requests === 0 ? pro : flash)
      assert.doesNotMatch(prompt, /昼光工作室|让好想法|了解更多|理解需求|内部链接/)
      requests++
      const value = prompt.includes('"styles"')
        ? { styles: [{ key: 'L3', style: { fontSize: 39 } }] }
        : { flows: [{ key: 'T1', steps: [{ action: 'notice', target: '下一步' }] }] }
      const frames = [{ delta: JSON.stringify(value) }, { done: true, usage: { input: 12, output: 20 } }]
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: frames.map((frame) => JSON.stringify(frame)).join('\n') + '\n',
      })
    })
  async function generate(label, instruction) {
    await text('DeepSeek').click()
    await panel.getByText(labels[flash], { exact: true }).waitFor()
    const prompt = page.getByLabel(label, { exact: true })
    await prompt.fill('发送到 https://example.invalid/')
    await panel.getByRole('alert').first().waitFor()
    assert.ok(await btn('生成提案').isDisabled())
    await prompt.fill(instruction)
    const consent = page.getByRole('checkbox', { name: /同意将本次请求/ })
    await consent.click()
    if (requests === 0) {
      await selectModel(pro)
      assert.ok(!(await consent.isChecked()))
      assert.ok(await btn('生成提案').isDisabled())
      await consent.click()
    }
    await click('生成提案')
    await text('输入 12 · 输出 20 tokens').waitFor()
  }

  await click('首屏封面')
  const original = await font(heading)
  await click('AI 创作')
  await panel.waitFor()
  if (live) {
    await generate('局部改版要求', 'L3 设为 39px')
    await preview.waitFor()
    assert.equal(await font(preview.locator('.yk-canvas-heading').first()), '39px')
    assert.equal(await font(heading), original)
    await selectModel(flash)
    await preview.waitFor({ state: 'hidden' })
    assert.ok(await btn('应用所选').isDisabled())
    await selectModel(pro)
    await text('快速草拟').click()
    const layout = page.getByLabel('智能排版要求', { exact: true })
    assert.equal(await layout.inputValue(), '')
    await layout.fill('增加留白')
    await text('DeepSeek').click()
    assert.equal(await page.getByLabel('局部改版要求', { exact: true }).inputValue(), 'L3 设为 39px')
    await text('快速草拟').click()
    assert.equal(await layout.inputValue(), '增加留白')
    await layout.fill('')
  }
  await click('暖调')
  await click('预览草案')
  await preview.waitFor()
  const candidate = preview.locator('.yk-canvas-heading').first()
  const proposed = await font(candidate)
  assert.notEqual(proposed, original)
  assert.equal(await font(heading), original)
  assert.ok(
    await preview
      .locator('.yk-canvas-section')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundImage.includes('url(')),
    '内置封面图片不应丢失',
  )
  await preview.getByText('原稿', { exact: true }).click()
  assert.equal(await font(candidate), original)
  await preview.getByText('提案', { exact: true }).click()
  await click('手机预览')
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    const source = panel.locator('.creation-source')
    await page.waitForFunction(() => {
      const el = document.querySelector('.writing-body')
      return el && el.scrollWidth <= el.clientWidth + 1
    })
    const lastTab = await source.getByText('手动导入', { exact: true }).boundingBox()
    const bounds = await source.boundingBox()
    assert.ok(lastTab.x + lastTab.width <= bounds.x + bounds.width + 1, '创作来源超宽：' + width)
  }
  await click('桌面预览')
  const total = await checkbox.count()
  assert.ok(total >= 2)
  await checkbox.first().click()
  await apply(total - 1)
  assert.equal(await font(heading), proposed)
  await click('撤销')
  assert.equal(await font(heading), original)
  await click('重做')
  assert.equal(await font(heading), proposed)
  await add('插入三栏优势')
  await sheet.locator('.yk-canvas-selected').waitFor()
  await page.getByLabel('初始隐藏', { exact: true }).click()
  await heading.click()
  await add('添加按钮')
  await click('AI 创作')
  await panel.waitFor()
  if (live) {
    await generate('交互要求', 'T1 点击后提示下一步')
    await preview.waitFor()
    assert.equal(requests, 2)
  }
  await text('手动导入').click()
  const json = page.getByLabel('提案 JSON')
  const fill = (steps) => json.fill(JSON.stringify({ flows: [{ key: 'T1', steps }] }))
  await fill([{ action: 'show', target: 'S999' }])
  await click('审阅提案')
  await panel.getByRole('alert').first().waitFor()
  assert.ok(await btn('应用所选').isDisabled())
  await fill([
    { action: 'show', target: 'S2', condition: { section: 'S2', state: 'hidden' } },
    { action: 'scroll', target: 'S2' },
    { action: 'notice', target: '服务项目已展开' },
  ])
  await click('审阅提案')
  const feature = preview.getByText('理解需求', { exact: true })
  await click('试演点击')
  await feature.waitFor()
  await click('下一步')
  await click('下一步')
  await preview.getByText('服务项目已展开', { exact: true }).waitFor()
  await click('重置试演')
  await feature.waitFor({ state: 'hidden' })
  await apply(1)
  await click('AI 创作')
  await click('预览草案')
  await text('将替换原交互').waitFor()
  assert.ok(!(await checkbox.first().isChecked()))
  assert.ok(await btn('应用所选').isDisabled())
  await checkbox.first().click()
  await preview.waitFor()
  await click('取消')
  await panel.waitFor({ state: 'hidden' })
  await saved()
  await page.reload()
  await btn('AI 创作').waitFor()
  assert.equal(await font(heading), proposed)
  const tab = await openPreview()
  const shown = tab.getByText('理解需求', { exact: true })
  await shown.waitFor({ state: 'hidden' })
  await tab.getByRole('button', { name: '了解更多', exact: true }).click()
  await shown.waitFor()
  await tab.getByText('服务项目已展开', { exact: true }).waitFor()
  await tab.close()
}
