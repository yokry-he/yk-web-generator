import assert from 'node:assert/strict'

// 只使用本次页面生成的编号和固定回复；不调用 DSH，也不接触系统剪贴板。
export async function verifyHandoff({ page, sheet, click, btn, saved }) {
  const panel = page.locator('.plan-body')
  const source = panel.locator('.creation-source')
  const instruction = page.getByLabel('创作要求')
  const reply = page.getByLabel('DSH 回复 JSON')
  const heading = sheet.locator('.yk-canvas-heading')
  const requestId = async () => {
    const request = await source.locator('.creation-request').textContent()
    return JSON.parse(request.split('\n').find((line) => line.startsWith('{"requestId":'))).requestId
  }
  await click('AI 创作')
  await click('DSH 交接')
  await instruction.fill('生成陶艺展页面')
  const previous = await requestId()
  await instruction.fill('生成春季陶艺展页面')
  const current = await requestId()
  assert.ok(current && current !== previous)
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    await page.waitForFunction(() =>
      ['.creation-source', '.writing-body'].every((sel) => {
        const el = document.querySelector(sel)
        return el && el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1
      }),
    )
    for (const name of ['手动导入', 'DSH 交接', '复制 DSH 请求']) {
      const box = await btn(name).boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, name + ' 超出视口：' + width)
    }
  }
  const title = '泥火生春'
  const proposal = { pages: [{ name: '陶艺展', blocks: [{ kind: 'hero', title, description: '春季开幕' }] }] }
  const review = async (id, data) => {
    await reply.fill(JSON.stringify({ requestId: id, proposal: data }))
    await click('审阅提案')
  }
  await review(previous, proposal)
  await source.getByRole('alert').filter({ hasText: '请求编号不匹配' }).waitFor()
  assert.ok(await btn('应用所选').isDisabled())
  await review(current, { ...proposal, extra: '越界字段' })
  await panel.getByRole('alert').waitFor()
  assert.equal(await source.getByRole('alert').count(), 0)
  assert.ok(await btn('应用所选').isDisabled())
  await review(current, proposal)
  await panel.locator('.plan-paper').getByText(title, { exact: true }).waitFor()
  assert.equal(await heading.count(), 0)
  await click('应用所选 · 1')
  await heading.waitFor()
  assert.equal(await heading.innerText(), title)
  await click('撤销')
  await heading.waitFor({ state: 'detached' })
  await click('重做')
  await heading.waitFor()
  await saved()
  await page.reload()
  await btn('AI 创作').waitFor()
  await page.locator('.design-left').getByText('陶艺展', { exact: true }).first().waitFor()
}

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
  await btn('重新生成').waitFor()
  assert.ok(await btn('重新生成').isDisabled())
  await consent.click()
  const sent = page.waitForRequest((req) => req.url().endsWith('/api/studio/ai') && req.method() === 'POST')
  await click('重新生成')
  await sent
  await click('停止生成')
  assert.ok(await btn('生成提案').isDisabled())
  await consent.click()
  await click('生成提案')
  await text('输入 28 · 输出 46 tokens').waitFor()
  await text('本页远端 · 3 次 · 已知 74 tokens').click()
  await text('失败 1 · 停止 1 · 用量未知 2').waitFor()
  assert.ok(await btn('生成提案').isDisabled())
  await page.locator('.plan-preview').getByText('夏日', { exact: true }).waitFor()
  assert.ok(!(await sheet.innerText()).includes('夏日'))
  await click('取消')
  assert.equal(posts, 3)
  await page.unroute('**/api/studio/ai', mock)
}
