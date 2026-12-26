import assert from 'node:assert/strict'

// 使用验收浏览器本次新建的空白项目，不连接账号或修改用户浏览器数据。
export async function benchmarkDesigner({ page, saved }) {
  const pages = process.argv.includes('--multi-page') ? 5 : 1
  const count = pages > 1 || process.argv.includes('--large') ? 1000 : 600
  await saved()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(({ count, pages }) => {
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
    for (let i = 1; i < pages; i++) {
      const name = '页面' + (i + 1)
      p.pages.push(name)
      p.design.pages.push({
        id: 'page' + i, name,
        nodes: p.design.pages[0].nodes.map(n => ({ ...n, id: 'p' + i + '-' + n.id })),
      })
    }
    localStorage.setItem(key, JSON.stringify(storage))
  }, { count, pages })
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
  if (pages > 1) {
    await page.reload()
    await page.locator('.design-sheet [data-node-id="n3"]').filter({ hasText: result.text }).waitFor()
    await page.getByRole('button', { name: '多画板', exact: true }).click()
    const last = page.locator('.board-frame').nth(pages - 1)
    await last.click()
    await page.getByRole('button', { name: '进入画布' }).click()
    await page.locator('.design-sheet [data-node-id="p4-n999"]').waitFor({ state: 'attached' })
    console.log('跨页共 ' + pages * count + ' 层，已验证保存重开及尾页定位')
  }
  console.log(count + ' 个标题图层，预热 5 次，采样 20 次，单位 ms')
  console.table({ 单选: result.select, 改字: result.edit, 行内编辑: result.begin, 取消编辑: result.cancel })
  if (process.argv.includes('--drag')) await measureDrag(page, count)
  if (process.argv.includes('--p12-budget')) {
    assert.ok(result.select.p95 <= 10, '单选 P95 超过 10ms')
  }
  if (process.argv.includes('--budget')) {
    const selectBudget = count === 1000 ? 20 : 25
    const editBudget = count === 1000 ? 20 : 50
    assert.ok(result.select.p95 <= selectBudget, '单选 P95 超过 ' + selectBudget + 'ms')
    assert.ok(result.edit.p95 <= editBudget, '编辑 P95 超过 ' + editBudget + 'ms')
  }
}

// 在同一个临时演示项目中再造自由布局。测量连续移动中实际变化的读数，不把空闲帧算作反馈。
async function measureDrag(page, count) {
  await page.evaluate((count) => {
    const key = 'yk-p1-design-v1'
    const storage = JSON.parse(localStorage.getItem(key))
    const id = decodeURIComponent(location.hash.split('/').at(-1))
    const project = storage[storage.space].find((p) => String(p.id) === id)
    if (location.pathname !== '/p1/' || project?.design?.pages[0].nodes.length !== count)
      throw Error('自由布局压力样本只能使用本次创建的演示数据')
    project.design.pages[0].nodes = [{
      id: 'frame', kind: 'section', text: '自由布局', style: { freeLayout: true, heightMode: 'fixed', heightPx: 3150 },
      children: Array.from({ length: count - 1 }, (_, i) => ({
        id: 'drag' + i, kind: 'heading', text: String(i), children: [],
        style: {
          fontSize: 14, widthMode: 'fixed', widthPx: 42, heightMode: 'fixed', heightPx: 24,
          freeX: 12 + (i % 14) * 52, freeY: 54 + Math.floor(i / 14) * 42,
        },
      })),
    }]
    localStorage.setItem(key, JSON.stringify(storage))
  }, count)
  await page.reload()
  const sheet = page.locator('.design-sheet')
  const layer = sheet.locator('[data-node-id="drag30"]')
  await layer.click()
  assert.equal(await sheet.locator('[data-node-id]').count(), count)
  const handle = sheet.locator('.transform-move')
  await handle.hover()
  const original = await layer.boundingBox()
  const box = await handle.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.down()
  await page.mouse.move(x + 15, y + 20)
  const info = page.locator('.transform-readout')
  await info.waitFor()
  const stop = await info.evaluateHandle((node) => {
    const samples = []
    const frames = []
    const tick = time => {
      frames.push(time)
      raf = requestAnimationFrame(tick)
    }
    let raf = requestAnimationFrame(tick)
    let start = 0
    const onMove = () => { start = performance.now() }
    const observer = new MutationObserver(() => {
      if (!start) return
      node.getBoundingClientRect()
      const now = performance.now()
      samples.push({ time: now, latency: now - start })
      start = 0
    })
    observer.observe(node, { childList: true, characterData: true, subtree: true })
    window.addEventListener('pointermove', onMove, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('pointermove', onMove, true)
      cancelAnimationFrame(raf)
      return { samples: samples.slice(5), frames: frames.slice(5) }
    }
  })
  await page.mouse.move(x + 407, y + 183, { steps: 90 })
  const { samples, frames } = await stop.evaluate((finish) => finish())
  await stop.dispose()
  assert.ok(samples.length >= 40, '拖动期间未获得足够多的不同读数')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await info.waitFor({ state: 'detached' })
  assert.deepEqual(await layer.boundingBox(), original)
  const intervals = samples.slice(1).map((s, i) => s.time - samples[i].time)
  const stats = (data) => {
    data.sort((a, b) => a - b)
    const value = (p) => Number(data[Math.ceil(data.length * p) - 1].toFixed(2))
    return { median: value(0.5), p95: value(0.95) }
  }
  console.log(count + ' 层自由布局，连续拖动 90 步，采集 ' + samples.length + ' 个变化读数，单位 ms')
  const latency = stats(samples.map((s) => s.latency))
  assert.ok(frames.length > 1, '未采集到有效浏览器帧')
  const cadence = stats(frames.slice(1).map((time, i) => time - frames[i]))
  console.table({ 指针到尺寸反馈: latency, 变化读数间隔: stats(intervals), 浏览器帧回调间隔: cadence })
  console.log('拖动期间帧回调均值（非 GPU 实测）', (1000*(frames.length-1)/(frames.at(-1)-frames[0])).toFixed(1), 'Hz')
  if (process.argv.includes('--p12-budget')) assert.ok(latency.p95 <= 5, '拖动反馈 P95 超过 5ms')
}
