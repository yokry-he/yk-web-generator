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
    const measure = async (act, i) => {
      await oneFrame()
      const t = performance.now()
      act(i)
      await Promise.resolve()
      await Promise.resolve()
      root.getBoundingClientRect()
      return performance.now() - t
    }
    const stats = (times) => {
      const s = times.slice(5).sort((a, b) => a - b)
      return { median: Number(s[10].toFixed(2)), p95: Number(s[18].toFixed(2)) }
    }
    const sample = async (act) => {
      const times = []
      for (let i = 0; i < 25; i++) times.push(await measure(act, i))
      return stats(times)
    }
    const select = await sample((i) => pick(i % 7).click())
    const input = document.querySelector('textarea[aria-label="标题"]')
    const edit = await sample((i) => {
      input.value = '调整标题' + i
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const layer = pick(3)
    const treeRows = document.querySelectorAll('[role="treeitem"]').length
    const text = layer.textContent

    // 独立于属性栏改字，交替测量打开和取消。平铺样本只应切换当前标题的原生拖动状态。
    layer.focus({ preventScroll: true })
    const press = (el, key) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    const begin = []
    const cancel = []
    for (let i = 0; i < 25; i++) {
      begin.push(await measure(() => press(layer, 'F2')))
      const editor = layer.querySelector('.yk-canvas-input')
      if (!editor || layer.draggable || root.querySelectorAll('.yk-canvas-node[draggable="false"]').length !== 1)
        throw new Error('行内编辑未开启或改写了无关图层的拖动状态')
      cancel.push(await measure(() => press(editor, 'Escape')))
      if (!layer.draggable || editor.isConnected || document.activeElement !== layer || layer.textContent !== text)
        throw new Error('取消行内编辑后未恢复拖动、焦点或原文')
    }
    return { select, edit, treeRows, text, begin: stats(begin), cancel: stats(cancel) }
  })
  assert.equal(result.text, '调整标题24')
  assert.ok(result.treeRows > 0 && result.treeRows < 100, '图层树未正确虚拟化')
  await page.locator('[data-layer-id="n3"]').filter({ hasText: result.text }).waitFor()
  // 真实鼠标拖动才能发现原生拖动被样式重置的问题；撤销排序后保留前一笔改字。
  const title = page.locator('.design-sheet [data-node-id="n3"]')
  await title.dragTo(page.locator('.design-sheet [data-node-id="n6"]'), { targetPosition: { x: 60, y: 3 } })
  await page.locator('[data-node-id="n5"] + [data-node-id="n3"]').waitFor()
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await page.locator('[data-node-id="n2"] + [data-node-id="n3"]').waitFor()
  assert.equal(await title.textContent(), result.text)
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
  console.table({ 单选: result.select, 改字: result.edit, 行内编辑: result.begin, 取消编辑: result.cancel })
  if (process.argv.includes('--budget')) {
    const selectBudget = count === 1000 ? 20 : 25
    const editBudget = count === 1000 ? 20 : 50
    assert.ok(result.select.p95 <= selectBudget, '单选 P95 超过 ' + selectBudget + 'ms')
    assert.ok(result.edit.p95 <= editBudget, '编辑 P95 超过 ' + editBudget + 'ms')
  }
}
