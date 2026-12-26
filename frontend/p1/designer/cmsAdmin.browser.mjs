// 仅托管管理端静态文件；所有业务读写均由隔离上下文拦截。
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const files = new Map()
for (const ext of ['html', 'css', 'js']) {
  const data = await readFile(new URL('../../delivery/server/cms/admin.' + ext, import.meta.url))
  files.set('/cms/' + (ext === 'html' ? '' : 'admin.' + ext), { data, ext })
}
const server = createServer((req, res) => {
  const file = files.get(req.url)
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': 'text/' + (file.ext === 'js' ? 'javascript' : file.ext) + '; charset=utf-8',
    'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'self'",
  }).end(file.data)
})
const browser = await chromium.launch()
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1366, height: 800 } })
  context.setDefaultTimeout(3500)
  const article = {
    name: '文章', key: 'posts', publish: { label: 'title', value: 'count' },
    fields: [
      { key: 'title', label: '标题', kind: 'text', required: true },
      { key: 'category', label: '栏目', kind: 'ref', required: true, target: 'sections' },
      { key: 'body', label: '正文', kind: 'body' },
      { key: 'count', label: '阅读量', kind: 'number' },
      { key: 'date', label: '日期', kind: 'date' },
      { key: 'private', label: '内部', kind: 'ref', target: 'private' },
    ],
  }
  const basic = [article.fields[0], article.fields[3]]
  const models = [article, { name: '栏目', key: 'sections', fields: basic }, { name: '产品', key: 'products', fields: basic }]
  const row = (id, title) => ({ id, published: false, version: 1, editable: true, values: { title } })
  const posts = Array.from({ length: 12 }, (_, i) => ({
    ...row('post' + i, '测试文章' + i), published: i === 1, editable: i !== 2,
    values: { title: '测试文章' + i, category: 's1', body: '文字'.repeat(300), count: '0' },
  }))
  const tables = { posts, sections: [row('s1', '资讯')], products: [] }
  const errors = []
  let role, conflict = false, readFail = false
  const writes = []
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const respond = (status, json) => route.fulfill({ status, json })
    if (url.origin === origin && files.has(url.pathname)) return route.continue()
    const path = url.pathname.slice('/cms/api/'.length)
    const method = request.method()
    const body = request.postDataJSON()
    if (method !== 'GET') {
      const headers = request.headers()
      if (headers['content-type'] !== 'application/json' || headers['x-studio-cms'] !== '1') errors.push('写请求头错误')
    }
    if (url.origin !== origin || !url.pathname.startsWith('/cms/api/')) {
      errors.push('非本地请求')
      return route.abort()
    }
    if (path === 'login' && method === 'POST') {
      if (body.password !== 'test') return respond(401, { message: '登录失败' })
      role = body.user
      return respond(200, { ok: true })
    }
    if (!role) return respond(401, { message: '请重新登录' })
    if (path === 'session') return respond(200, { user: role, role, models })
    if (path === 'logout' && method === 'POST') {
      role = null
      return respond(200, { ok: true })
    }
    const table = tables[path.split('/')[1]]
    if (!table) {
      errors.push('未授权集合：' + path)
      return respond(403, { message: '无权访问' })
    }
    if (method === 'GET') {
      if (readFail) return respond(500, { message: '读取异常' })
      return respond(200, { rows: table })
    }
    writes.push({ method, body })
    const i = table.findIndex(r => r.id === body.id)
    if (conflict) {
      conflict = false
      table[i].version++
      return respond(409, { message: '记录已被修改' })
    }
    if (method === 'DELETE') table.splice(i, 1)
    else if (!body.id) table.push({ ...body, id: 'added', version: 1, editable: true })
    else table[i] = { ...body, version: body.version + 1, editable: true }
    return respond(200, { ok: true })
  })
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  const el = id => page.locator('#' + id)
  const click = id => el(id).click()
  const wait = async text => {
    try { await page.getByText(text, { exact: true }).first().waitFor() }
    catch (error) {
      console.error(errors, await page.locator('body').innerText())
      throw error
    }
  }
  const item = title => page.locator('.item').filter({ has: page.getByText(title, { exact: true }) })
  const login = async user => {
    await el('username').fill(user)
    await el('password').fill('test')
    await el('password').press('Enter')
    await item('测试文章0').waitFor()
  }
  const expired = async () => {
    await wait('登录已失效，请重新登录')
    assert.ok(await el('username').evaluate(node => document.activeElement === node))
    for (const id of ['username', 'password', 'query']) assert.equal(await el(id).inputValue(), '')
    for (const id of ['account', 'dashboard', 'detail']) assert.ok(await el(id).isHidden())
    for (const id of ['fields', 'identity', 'mapping', 'user', 'role', 'records', 'collection', 'collections', 'pageInfo']) {
      assert.equal(await el(id).textContent(), '', id)
    }
  }
  const fits = async () => {
    for (const width of [1366, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 710 })
      const overflow = await page.evaluate(() => {
        const nodes = document.querySelectorAll('html, .layout, .item, .modal, .editor, .scroll, .footer, .tools')
        return [...nodes].filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map(n => n.className)
      })
      assert.deepEqual(overflow, [], width + 'px 溢出：' + overflow)
    }
  }
  await page.goto(origin + '/cms/')
  await el('username').waitFor()
  await fits()
  await el('username').fill('admin')
  await el('password').fill('bad')
  await click('signIn')
  await wait('登录失败')
  assert.equal(await el('username').inputValue(), 'admin')
  assert.equal(await el('password').inputValue(), '')
  assert.ok(await el('password').evaluate(node => document.activeElement === node))
  await login('admin')
  await fits()
  await click('next')
  await item('测试文章11').waitFor()
  await el('query').fill('资讯')
  await item('测试文章0').waitFor()
  await el('filter').selectOption('live')
  assert.equal(await page.locator('.item').count(), 1)
  await el('query').fill('无匹配')
  await click('clear')
  await el('collection').selectOption('products')
  await wait('此集合暂无记录')
  await el('collection').selectOption('posts')
  await item('测试文章0').waitFor()
  await click('create')
  await click('save')
  assert.equal(writes.length, 0)
  const title = '<img src=x onerror=alert(1)>'
  await el('field-title').fill(title)
  await el('field-category').selectOption('s1')
  await el('field-count').fill('1.2')
  await el('field-date').fill('2026-03-02')
  await el('field-body').fill('不公开')
  await fits()
  await click('save')
  await item(title).waitFor()
  assert.equal(await page.locator('img').count(), 0)
  assert.deepEqual(writes[0], { method: 'POST', body: { id: '', version: 0, published: false,
    values: { title, category: 's1', body: '不公开', count: '1.2', date: '2026-03-02' } } })
  await item(title).press('Enter')
  await fits()
  await el('field-title').fill('误改')
  await click('undo')
  assert.equal(await el('field-title').inputValue(), title)
  await el('field-title').fill('暂存')
  await page.keyboard.press('Escape')
  await el('confirm').waitFor()
  await page.keyboard.press('Escape')
  conflict = true
  await click('save')
  await wait('记录已被修改')
  assert.equal(await el('field-title').inputValue(), '暂存')
  await click('reload')
  await click('proceed')
  await page.getByText(/版本 2/).waitFor()
  await click('publish')
  assert.match(await el('reason').textContent(), /标题（title）.*阅读量（count）/)
  await click('proceed')
  await wait('已发布')
  await el('detail').waitFor({ state: 'hidden' })
  assert.equal(writes.at(-1).body.published, true)
  assert.equal(writes.at(-1).body.version, 2)
  await item(title).click()
  await click('publish')
  await click('proceed')
  await wait('已撤回发布')
  await item(title).click()
  await click('remove')
  await click('proceed')
  await wait('已删除记录')
  assert.deepEqual(writes.at(-1), { method: 'DELETE', body: { id: 'added', version: 4 } })
  await click('logout')
  await login('editor')
  for (const id of [1, 2]) {
    await item('测试文章' + id).click()
    for (const name of ['save', 'publish', 'remove']) assert.ok(await el(name).isHidden())
    await click('done')
  }
  await item('测试文章0').click()
  assert.ok(await el('publish').isHidden() && await el('remove').isHidden())
  await el('field-title').fill('修改自己的草稿')
  await click('save')
  await wait('已保存草稿')
  assert.equal(writes.at(-1).body.published, false)
  await click('logout')
  posts[0].values.title = '测试文章0'
  await login('viewer')
  assert.ok(await el('create').isHidden())
  await item('测试文章0').click()
  assert.ok(await el('save').isHidden())
  await fits()
  await click('done')
  readFail = true
  await click('refresh')
  await wait('读取异常')
  readFail = false
  await click('retry')
  await item('测试文章0').waitFor()
  role = null
  await click('refresh')
  await expired()
  await login('editor')
  await el('query').fill('测试文章0')
  await item('测试文章0').click()
  await el('field-title').fill('过期时未提交的内容')
  role = null
  await click('save')
  await expired()
  await login('viewer')
  assert.ok(await el('create').isHidden())
  assert.equal(await page.locator('.item').count(), 10)
  assert.deepEqual(errors, [])
  console.log('CMS 管理端：鉴权、列表、关联、编辑、冲突、发布、删除和 4 档视口通过')
} finally {
  await browser.close()
  server.close()
}
