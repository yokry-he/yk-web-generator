// 在工作树根目录执行 node frontend/src/features/studio-v2/drafts/storage.browser.mjs [Playwright 目录]
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'vite'

const playwright = resolve(process.argv[2] ?? 'templates/admin-system-vue-nest/source/node_modules/playwright')
const { chromium } = await import(resolve(playwright, 'index.mjs'))
const [bundle] = await build({
  configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    lib: { entry: resolve(import.meta.dirname, 'index.ts'), name: 'drafts', formats: ['iife'] },
  },
})

const browser = await chromium.launch()
try {
  const context = await browser.newContext()
  await context.route('https://draft.test/', route => route.fulfill({ contentType: 'text/html', body: '<main/>' }))
  async function open() {
    const page = await context.newPage()
    await page.goto('https://draft.test/')
    await page.addScriptTag({ content: bundle.output[0].code })
    await page.evaluate(() => {
      window.load = async (owner, id) => {
        window.draft = drafts.useDraft(owner, id, { title: '初始' }, d => typeof d?.title === 'string')
        await draft.flush()
        return draft.status.value
      }
      window.save = title => {
        draft.doc.value = { title, image: 'data:image/png;base64,' + 'A'.repeat(100000) }
        return draft.flush()
      }
    })
    return page
  }
  const a = await open()
  const b = await open()
  assert.equal(await a.evaluate(() => load('甲', '乙:丙')), 'saved')
  assert.deepEqual(await a.evaluate(() => drafts.listDrafts('甲')), [])
  assert.ok(await a.evaluate(() => save('山野')))
  assert.equal(await b.evaluate(() => load('甲', '乙:丙')), 'saved')
  assert.equal(await b.evaluate(() => draft.doc.value.image.length), 100022)
  const writes = await Promise.all([a.evaluate(() => save('一')), b.evaluate(() => save('二'))])
  assert.deepEqual([...writes].sort(), [false, true])
  const loser = writes[0] ? b : a
  const title = writes[0] ? '一' : '二'
  assert.equal(await loser.evaluate(() => draft.status.value), 'conflict')
  await loser.evaluate(() => draft.reload())
  assert.equal(await loser.evaluate(() => draft.doc.value.title), title)
  assert.equal(await loser.evaluate(() => save(null)), false)
  assert.equal(await loser.evaluate(() => draft.status.value), 'error')
  await loser.evaluate(() => draft.reload())
  assert.equal(await loser.evaluate(() => draft.doc.value.title), title)

  await a.evaluate(() => load('甲:乙', '丙'))
  assert.equal(await a.evaluate(() => draft.doc.value.title), '初始')
  assert.ok(await a.evaluate(() => save('其他账号')))
  await a.evaluate(() => load('甲', '丙'))
  assert.ok(await a.evaluate(() => save('最新')))
  const reader = await open()
  const list = await reader.evaluate(() => {
    for (const source of [IDBObjectStore.prototype, IDBIndex.prototype]) {
      for (const method of ['get', 'getAll', 'openCursor']) {
        source[method] = () => { throw new Error('列表不应读取正文') }
      }
    }
    return drafts.listDrafts('甲')
  })
  assert.deepEqual(list.map(d => [d.id, d.title]), [['丙', '最新'], ['乙:丙', title]])
  assert.ok(list[0].updatedAt >= list[1].updatedAt)
  assert.deepEqual(Object.keys(list[0]).sort(), ['id', 'title', 'updatedAt'])

  // 模拟同修订的损坏数据；之前成功加载过的实例也不能覆盖它。
  await a.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('yk-studio-v2-drafts')
    req.onsuccess = () => {
      const tx = req.result.transaction('drafts', 'readwrite')
      tx.objectStore('drafts').put({ owner: '甲', id: '丙', revision: 1, title: '最新', updatedAt: 1, doc: null })
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      req.result.close()
    }
  }))
  assert.equal(await a.evaluate(() => save('不能覆盖')), false)
  assert.equal(await b.evaluate(() => load('甲', '丙')), 'error')
  assert.equal(await b.evaluate(() => draft.doc.value.title), '初始')
  console.log('IndexedDB：跨页冲突、内嵌图片、账号项目隔离、列表和损坏保护通过')
} finally {
  await browser.close()
}
