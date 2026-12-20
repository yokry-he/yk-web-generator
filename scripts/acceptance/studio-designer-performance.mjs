import assert from 'node:assert/strict'

// 使用验收浏览器本次新建的空白项目，不连接账号或修改用户浏览器数据。
export async function benchmarkDesigner({ page, saved }) {
  const count = process.argv.includes('--large') ? 1000 : 600
  await saved()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate((count) => {
    const key = 'yk-p1-design-v1'
    const storage = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const p = storage[storage.space].find((p) => String(p.id) === id)
    if (!p || location.pathname !== '/p1/') throw new Error('仅在独立演示项目中构造压力样本')
    p.pages = ['首页']
    p.design = {
      schemaVersion: 2,
      pages: [
        {
          id: 'home',
          name: '首页',
          nodes: Array.from({ length: count }, (_, i) => ({
            id: 'n' + i,
            kind: 'heading',
            text: '内容图层 ' + i,
            children: [],
            style: { fontSize: 18 },
          })),
        },
      ],
    }
    localStorage.setItem(key, JSON.stringify(storage))
  }, count)
  await page.reload()
  await page.locator('[data-node-id="n0"]').waitFor()
  await page.evaluate(() => document.fonts.ready.then(() => true))

  // 一帧只发一次事件，从派发测到 Vue 更新后同步读取布局，不包含绘制与磁盘写入。
  const result = await page.evaluate(async () => {
    const root = document.querySelector('.design-sheet')
    const oneFrame = () => new Promise((r) => requestAnimationFrame(r))
    const pick = (i) => root.querySelector('[data-node-id="n' + i + '"]')
    const sample = async (act) => {
      const times = []
      for (let i = 0; i < 25; i++) {
        await oneFrame()
        const t = performance.now()
        act(i)
        await Promise.resolve()
        await Promise.resolve()
        root.getBoundingClientRect()
        times.push(performance.now() - t)
      }
      const s = times.slice(5).sort((a, b) => a - b)
      return { median: Number(s[10].toFixed(2)), p95: Number(s[18].toFixed(2)) }
    }
    const select = await sample((i) => pick(i % 7).click())
    const input = document.querySelector('textarea[aria-label="标题"]')
    const edit = await sample((i) => {
      input.value = '调整标题' + i
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    return {
      select,
      edit,
      treeRows: document.querySelectorAll('[role="treeitem"]').length,
      text: pick(3).textContent,
    }
  })
  assert.equal(result.text, '调整标题24')
  assert.ok(result.treeRows > 0 && result.treeRows < 100, '图层树未正确虚拟化')
  await page.locator('[data-layer-id="n3"]').filter({ hasText: result.text }).waitFor()
  // 跨过屏幕外尚未挂载的图层，检查搜索复用虚拟树而不是展开全部节点。
  const search = page.getByLabel('搜索图层', { exact: true })
  await search.fill('内容图层 ' + (count - 1))
  await search.press('Enter')
  await page.locator('[data-layer-id="n' + (count - 1) + '"]').waitFor()
  await page.locator('[data-node-id="n' + (count - 1) + '"].yk-canvas-selected').waitFor()
  assert.ok((await page.locator('[role="treeitem"]').count()) < 100)
  assert.equal(await page.evaluate(() => window.scrollY), 0)
  assert.ok(await search.evaluate((el) => document.activeElement === el))
  await saved()
  console.log(count + ' 个标题图层，预热 5 次，采样 20 次，单位 ms')
  console.table({ 单选: result.select, 改字: result.edit })
  if (process.argv.includes('--budget')) {
    assert.ok(result.select.p95 <= 25, '单选 P95 超过 25ms')
    assert.ok(result.edit.p95 <= 50, '编辑 P95 超过 50ms')
  }
}
