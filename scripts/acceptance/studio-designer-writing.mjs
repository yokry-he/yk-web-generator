import assert from 'node:assert/strict'

// 两条路径都不依赖本机已安装模型；替身只在隔离页面内存在，不改变用户设置。
export async function verifyWriting({ page, click, sheet, saved }) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const title = sheet.locator('.yk-canvas-heading').first()
  const drawer = page.locator('.writing-body').first()
  const open = async () => {
    await page.keyboard.press('Control+k')
    await field('搜索命令').fill('文案提案')
    await page.keyboard.press('Enter')
    await drawer.waitFor()
  }
  const proposal = (changes) => JSON.stringify({ changes })
  const heading = { key: 'T2', text: '从清晨出发' }
  await page.evaluate(
    () => Object.defineProperty(window, 'LanguageModel', { configurable: true, value: undefined }) && true,
  )
  await click('首屏封面')
  const original = await title.textContent()
  await open()
  await page.getByText('本机中文模型不可用', { exact: false }).waitFor()
  await page.getByText('手动导入', { exact: true }).click()
  await field('改写要求').fill('清新简练')
  await field('提案 JSON').fill(proposal([{ key: 'T9', text: '无效' }]))
  await click('审阅提案')
  await page.getByRole('alert').filter({ hasText: '范围外' }).waitFor()
  await field('提案 JSON').fill(proposal([heading, { key: 'T3', text: '未勾选的正文' }]))
  await click('审阅提案')
  await page.setViewportSize({ width: 320, height: 740 })
  assert.ok(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth))
  const toast = page.locator('.studio-messages')
  if (await toast.count()) {
    const top = await toast.evaluate((el) => el.getBoundingClientRect().top)
    const apply = await page.getByRole('button', { name: '应用所选', exact: true }).boundingBox()
    assert.ok(top < apply.y, '提示消息不应盖住确认操作')
  }
  assert.ok(await page.getByRole('button', { name: '应用所选', exact: true }).isDisabled())
  await page.getByText('T2 · 标题', { exact: true }).click()
  await click('应用所选 · 1')
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(await title.textContent(), heading.text)
  assert.ok(!(await sheet.innerText()).includes('未勾选的正文'))
  await click('撤销')
  assert.equal(await title.textContent(), original)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => {
    window.LanguageModel = {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => JSON.stringify({ changes: [{ key: 'T1', text: '新标题' }] }),
        destroy() {},
      }),
    }
  })
  await title.click()
  await click('图层操作')
  await page.getByText('文案提案', { exact: true }).click()
  await field('改写要求').fill('精简')
  await click('生成提案')
  await page.getByText('新标题', { exact: true }).waitFor()
  assert.equal(await title.textContent(), original)
  await page.getByText('T1 · 标题', { exact: true }).click()
  await click('应用所选 · 1')
  await drawer.waitFor({ state: 'hidden' })
  await saved()
  await page.reload()
  await title.waitFor()
  assert.equal(await title.textContent(), '新标题')
}
