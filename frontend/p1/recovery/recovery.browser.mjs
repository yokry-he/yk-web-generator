// 新建 Chromium 上下文，只读写隔离演示存储；账号模式的全部请求由内存桩接管。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = 'http://localhost:5182'
const key = 'yk-p1-design-v1'
const browser = await chromium.launch()
const errors = []
async function setup(width) {
  const context = await browser.newContext({ viewport: { width, height: 780 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(8000)
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const choose = value => page.locator('input[type="file"]').setInputFiles({
    name: 'studio-demo.json', mimeType: 'application/json',
    buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
  })
  const layout = async () => {
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('html, .project-open-actions, .backup-stack, .backup-actions, .backup-section')]
        .filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
        .map(el => el.className || el.tagName),
    )
    assert.deepEqual(overflow, [])
  }
  return { context, page, button, click, choose, layout }
}

async function demo() {
  const { context, page, button, click, choose, layout } = await setup(1440)
  await context.route('**/api/**', route => {
    errors.push('演示模式不应请求账号接口')
    return route.abort()
  })
  await page.goto(origin + '/p1/')
  await page.getByText('Mori 咖啡预约', { exact: true }).first().waitFor()
  const original = await page.evaluate(async () => {
    const { makeProject, persist } = await import('/p1/studio.ts')
    const project = makeProject('备份原稿', 2, 'custom', 0, 'v2', true)
    project.pages = ['首页']
    project.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [
      { id: 'heading', kind: 'heading', text: '已保存标题', style: {}, children: [] },
    ] }] }
    if (!await persist(project)) throw new Error('隔离样本创建失败')
    return project
  })
  await page.reload()
  await page.goto(origin + '/p1/#/project/' + original.id)
  await click('项目备份')
  const downloading = page.waitForEvent('download')
  await click('导出项目备份')
  const download = await downloading
  const content = []
  for await (const part of await download.createReadStream()) content.push(part)
  const backup = JSON.parse(Buffer.concat(content).toString('utf8'))
  assert.equal(download.suggestedFilename(), 'studio-' + original.id + '.json')
  const list = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)).demo, key)
  const before = await list()
  assert.deepEqual(backup, before[0])
  await choose(backup)
  await page.getByText('备份校验通过').waitFor()
  await layout()
  // 卡住一次有效文件的读取，重选错误文件后再放行，旧结果不得让恢复按钮复活。
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      File.prototype.arrayBuffer = read
      const bytes = await read.call(this)
      return new Promise(resolve => { window.resumeBackup = () => resolve(bytes) })
    }
  })
  await choose(backup)
  await page.waitForFunction(() => typeof window.resumeBackup === 'function')
  await page.getByText('正在校验备份…').waitFor()
  await choose('{"id":')
  await page.getByText(/JSON 格式错误/).waitFor()
  await page.evaluate(() => window.resumeBackup())
  await page.getByText(/JSON 格式错误/).waitFor()
  assert.equal(await button('恢复为新项目').isDisabled(), true)
  await page.keyboard.press('Escape')
  await page.locator('.backup-stack').waitFor({ state: 'detached' })
  assert.ok(await button('项目备份').evaluate(el => document.activeElement === el))
  assert.deepEqual(await list(), before)
  await page.setViewportSize({ width: 320, height: 720 })
  await click('项目备份')
  await choose({ ...backup, revision: 99, archived: true })
  await page.getByText('备份校验通过').waitFor()
  await page.getByLabel('新项目名称').fill('  ')
  assert.ok(await button('恢复为新项目').isDisabled())
  await page.getByLabel('新项目名称').fill('从备份恢复')
  await layout()
  await click('恢复为新项目')
  await page.getByRole('heading', { name: '从备份恢复', level: 1, exact: true }).waitFor()
  const [created, ...rest] = await list()
  assert.deepEqual(rest, before)
  assert.notEqual(created.id, original.id)
  assert.equal(created.revision, undefined)
  assert.equal(created.favorite || created.archived, false)
  assert.deepEqual(created.design, original.design)
  assert.ok(page.url().endsWith('/project/' + created.id))
  await page.reload()
  await page.getByRole('heading', { name: '从备份恢复', level: 1, exact: true }).waitFor()
  await layout()
  await context.close()
  return backup
}

async function account(backup) {
  const { context, page, button, click, choose, layout } = await setup(390)
  const { updated, lastOpen, id, ...document } = backup
  const project = { id, revision: 12, updated, document }
  const base = '/api/studio/projects'
  let readOnly = true
  const writes = []
  await context.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const json = value => route.fulfill({ json: value })
    if (path === '/api/auth/session') return json({
      user: { id: 'demo-owner', displayName: '验收', status: 'active' }, role: { id: 'test', name: '测试' },
      permissions: readOnly ? [{ code: 'builder.read' }] : [{ code: 'builder.read' }, { code: 'builder.edit' }],
      csrfToken: 'test', expiresAt: '2099-01-01',
    })
    if (request.headers()['x-studio-account'] !== 'demo-owner') errors.push('缺少账号边界')
    if (path === base) return json({ projects: [{ ...project, document: { name: document.name, cover: 'custom' } }] })
    if (request.method() === 'GET' && path === base + '/' + id) return json(project)
    if (!readOnly && request.method() === 'PUT' && path.startsWith(base + '/') && path !== base + '/' + id) {
      const body = request.postDataJSON()
      writes.push(body)
      return json({ id: path.slice(base.length + 1), revision: 1, updated: Date.now(), document: body.document })
    }
    errors.push('意外账号请求：' + path)
    return route.abort()
  })
  await page.goto(origin + '/studio/#/project/' + id)
  await click('项目备份')
  await page.getByText(/只读账号/).waitFor()
  assert.equal(await button('恢复为新项目').count(), 0)
  assert.equal(await button('导出项目备份').isEnabled(), true)
  readOnly = false
  await page.reload()
  await click('项目备份')
  await choose({ ...backup, owner: 'other' })
  await page.getByText(/未知字段/).waitFor()
  await choose({ ...backup, revision: 12, rules: '文'.repeat(350000) })
  await page.getByText(/新项目保存请求超过/).waitFor()
  assert.equal(await button('恢复为新项目').isDisabled(), true)
  assert.equal(writes.length, 0)
  await choose({ ...backup, revision: 12 })
  await page.getByText('备份校验通过').waitFor()
  await layout()
  await click('恢复为新项目')
  await page.getByRole('heading', { name: '备份原稿 · 恢复', exact: true }).waitFor()
  assert.deepEqual(writes, [{
    revision: 0, document: { ...document, name: '备份原稿 · 恢复', favorite: false, version: '' },
  }])
  await context.close()
}

try {
  const backup = await demo()
  await account(backup)
  assert.deepEqual(errors, [])
  console.log('备份恢复通过：导出回读、取消、只读与账号边界、大小限制、新建不覆盖、刷新、桌面和窄屏。')
} finally {
  await browser.close()
}
