import assert from 'node:assert/strict'

export async function verifyCreation({ page, sheet, click, btn, text, saved }, live) {
  const panel = page.locator('.plan-body')
  const preview = panel.locator('.plan-paper')
  await click('AI 创作')
  await panel.waitFor()
  if (!live) assert.equal(await text('DeepSeek').count(), 0)
  await panel.getByText('品牌官网', { exact: true }).click()
  await click('预览草案')
  await preview.waitFor()
  assert.equal(await panel.locator('.plan-list').count(), 3)
  const middle = panel.locator('.plan-list').nth(1)
  await middle.getByRole('checkbox').first().click()
  await middle.getByRole('checkbox').last().click()
  assert.equal(await preview.locator('.yk-canvas-link').first().getAttribute('aria-label'), '首页 2')
  assert.equal(await preview.locator('.yk-canvas-link[aria-label="产品展示"]').count(), 0)
  assert.ok(!(await preview.innerText()).includes('产品展示'))
  await click('手机提案')
  assert.equal(await sheet.locator('.yk-canvas-heading').count(), 0)
  for (const width of [320, 390, 500, 501, 768, 1280, 320, 1920]) {
    await page.setViewportSize({ width, height: 800 })
    // 断点切换首帧也不能被桌面侧栏或工具挤出视口。
    const strip = page.locator('.design-strip')
    assert.ok(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), '切换宽度时工具栏溢出：' + width)
    await page.waitForFunction(() => {
      const body = document.querySelector('.writing-body')
      return body && body.scrollWidth <= body.clientWidth + 1
    })
    assert.ok(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), '工具栏溢出：' + width)
  }
  await click('应用所选 · 4')
  await panel.waitFor({ state: 'hidden' })
  await sheet.locator('.yk-canvas-heading').first().waitFor()
  assert.ok(!(await sheet.innerText()).includes('产品展示'))
  await click('撤销')
  assert.equal(await sheet.locator('.yk-canvas-heading').count(), 0)
  await click('重做')
  await sheet.locator('.yk-canvas-heading').first().waitFor()
  await click('AI 创作')
  await text('追加区块').click()
  await panel.getByText('图表与明细', { exact: true }).click()
  await click('预览草案')
  await preview.waitFor()
  assert.match(await preview.innerText(), /营收趋势/)
  assert.match(await preview.innerText(), /单位：元/)
  await click('应用所选 · 2')
  await panel.waitFor({ state: 'hidden' })
  await saved()
  await page.reload()
  await btn('AI 创作').waitFor()
  assert.ok((await page.locator('.design-left').innerText()).includes('联系表单'))
  if (live) await verifyRemote({ page, sheet, btn, click, text })
}

// 只在独立沙箱使用，浏览器拦截模型路由，不经过计费服务。
async function verifyRemote({ page, sheet, btn, click, text }) {
  let posts = 0
  const proposal = JSON.stringify({
    pages: [{ name: '新展览', blocks: [{ kind: 'hero', title: '夏日', description: '开幕' }] }],
  })
  const mock = async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: { enabled: true, model: 'deepseek-flash' } })
    assert.ok(request.headers()['x-csrf-token'])
    assert.ok(request.headers()['x-studio-account'])
    assert.deepEqual(Object.keys(request.postDataJSON()), ['prompt'])
    posts++
    if (posts === 1) return route.fulfill({ status: 429 })
    if (posts === 2) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return route.abort()
    }
    const body = [
      { delta: proposal.slice(0, 10) },
      { delta: proposal.slice(10) },
      { done: true, usage: { input: 28, output: 46 } },
    ]
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body: body.map((frame) => JSON.stringify(frame)).join('\n') + '\n',
    })
  }
  await page.route('**/api/studio/ai', mock)
  await click('AI 创作')
  await page.locator('.writing-tasks').getByText('新建页面', { exact: true }).click()
  await page.getByLabel('创作要求').fill('生成展览页')
  await text('DeepSeek').click()
  await text('DeepSeek V4.1 Flash · 1214').waitFor()
  assert.equal(posts, 0)
  assert.ok(await btn('生成提案').isDisabled())
  const consent = page.getByRole('checkbox', { name: /同意将本次请求/ })
  await consent.click()
  await page.getByLabel('创作要求').fill('生成夏日展览页')
  assert.ok(await btn('生成提案').isDisabled())
  await consent.click()
  await click('生成提案')
  await click('重新生成')
  await click('停止生成')
  await click('生成提案')
  await text('输入 28 · 输出 46 tokens').waitFor()
  await page.locator('.plan-preview').getByText('夏日', { exact: true }).waitFor()
  assert.ok(!(await sheet.innerText()).includes('夏日'))
  await click('取消')
  assert.equal(posts, 3)
  await page.unroute('**/api/studio/ai', mock)
}
