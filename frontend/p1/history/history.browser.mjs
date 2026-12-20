// 只在新建上下文操作演示数据。账号版接口全部拦截，不需要数据库或真实会话。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = 'http://localhost:5182'
const browser = await chromium.launch()
const errors = []
const key = 'yk-p1-design-v1'
const project = {
  id: 'demo', updated: Date.now() - 120000, lastOpen: Date.now(), name: '版本验收', kind: '品牌官网', cover: 'custom',
  favorite: false, archived: false, goal: '作品展示', rules: '', roles: [], data: [], version: '', pages: ['首页'],
  design: {
    schemaVersion: 2, pages: [{
      id: 'home', name: '首页', nodes: [{ id: 'title', kind: 'heading', text: '原稿', style: {}, children: [] }],
    }],
  },
}

async function setup(width) {
  const context = await browser.newContext({ viewport: { width, height: 820 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const open = () => button('版本历史').click()
  const checkLayout = async () => {
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('html, .project-open-actions, .history-stack, .revision-diff, .history-media, .history-confirm')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
        .map((el) => el.className || el.tagName),
    )
    assert.deepEqual(overflow, [])
  }
  return { context, page, button, open, checkLayout }
}

async function demo() {
  const { context, page, button, open, checkLayout } = await setup(1440)
  await context.route('**/api/**', (route) => {
    errors.push('演示请求了账号接口')
    return route.abort()
  })
  await page.goto(origin + '/p1/')
  await page.getByText('Mori 咖啡预约', { exact: true }).first().waitFor()
  // 走原保存入口建立一条超出窗口的版本链，不直接写历史库。
  await page.evaluate(async (p) => {
    const { persist } = await import('/p1/studio.ts')
    for (let i = 1; i <= 11; i++) {
      const next = structuredClone(p)
      next.updated += i * 1000
      next.design.pages[0].nodes[0].text = '第 ' + i + ' 稿'
      if (!await persist(next)) throw new Error('演示保存失败')
    }
    const { localRevisions } = await import('/p1/history/local.ts')
    await localRevisions('demo', p.id)
  }, project)
  await page.reload()
  await page.goto(origin + '/p1/#/project/demo')
  await open()
  await page.getByText('第 10 稿', { exact: true }).waitFor()
  await checkLayout()
  await page.locator('[aria-label="选择历史版本"]').click()
  await page.getByText(/^修订 3 ·/).click()
  await page.getByText('第 3 稿', { exact: true }).waitFor()
  await button('恢复为新版本').click()
  await button('取消').click()
  const current = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).demo[0].design.pages[0].nodes[0].text, key)
  assert.equal(await current(), '第 11 稿')
  await page.setViewportSize({ width: 320, height: 720 })
  await button('恢复为新版本').click()
  await button('确认恢复').waitFor()
  await checkLayout()
  await button('确认恢复').click()
  await page.locator('.history-stack').waitFor({ state: 'detached' })
  assert.equal(await current(), '第 3 稿')
  await page.reload()
  await open()
  await page.getByText('第 11 稿', { exact: true }).waitFor()
  await checkLayout()
  const ids = await page.evaluate(async () => {
    const { localRevisions } = await import('/p1/history/local.ts')
    const other = await localRevisions('personal', 'demo')
    const local = await localRevisions('demo', 'demo')
    return [other.revisions.length, ...local.revisions.map((r) => r.revision)]
  })
  assert.deepEqual(ids, [0, 11, 10, 9, 8, 7, 6, 5, 4])
  const peer = await context.newPage()
  await peer.goto(origin + '/p1/')
  await peer.evaluate((k) => {
    const state = JSON.parse(localStorage.getItem(k))
    state.demo[0].design.pages[0].nodes[0].text = '其他窗口更新'
    localStorage.setItem(k, JSON.stringify(state))
  }, key)
  await button('恢复为新版本').click()
  await button('确认恢复').click()
  await page.getByText(/项目已有更新/).first().waitFor()
  assert.equal(await current(), '其他窗口更新')
  await context.close()
}

async function cacheUnavailable() {
  const { context, page, button, open } = await setup(320)
  await context.route('**/api/**', (route) => route.abort())
  await context.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }))
  await page.goto(origin + '/p1/')
  await page.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await button('编辑蓝图').click()
  await page.locator('textarea').first().fill('独立缓存不可用时保留主保存')
  await button('保存').click()
  await button('编辑蓝图').waitFor()
  await page.reload()
  await page.getByText('独立缓存不可用时保留主保存').waitFor()
  await open()
  await page.getByText('无法读取本机历史缓存。').waitFor()
  assert.equal(await button('恢复为新版本').isEnabled(), false)
  await context.close()
}

async function cloud() {
  const { context, page, button, open, checkLayout } = await setup(390)
  const { id, updated, lastOpen, ...document } = project
  const row = { id, revision: 5, updated, document }
  const old = { ...row, revision: 4, document: { ...document, name: '上一版', favorite: true } }
  const source = structuredClone(row)
  source.id = 'palette'
  source.document.name = '素材项目'
  source.document.design.media = [await page.evaluate(() => {
    const canvas = window.document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#376655'
    ctx.fillRect(0, 0, 300, 150)
    ctx.fillStyle = '#fff'
    ctx.font = '32px sans-serif'
    ctx.fillText('作品封面', 84, 86)
    return {
      id: 'upload-00000000-0000-0000-0000-000000000001', name: '作品封面', favorite: true,
      src: canvas.toDataURL('image/webp'),
    }
  })]
  const writes = []
  let reads = 0
  let damaged = true
  let readOnly = false
  await context.route('**/api/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const base = '/api/studio/projects'
    const json = (value) => route.fulfill({ json: value })
    if (path === '/api/auth/session') return json({
      user: { id: 'test', displayName: '验收', status: 'active' }, role: { id: 'test', name: '测试' },
      permissions: readOnly ? [{ code: 'builder.read' }] : [{ code: 'builder.read' }, { code: 'builder.edit' }],
      csrfToken: 'test', expiresAt: '2099-01-01',
    })
    if (request.headers()['x-studio-account'] !== 'test') errors.push('缺少账号约束')
    if (path === base) return json({ projects: [row, source].map((p) => ({ ...p, document: { name: p.document.name, cover: 'custom' } })) })
    if (path === base + '/demo/revisions') return json({ revisions: [row, old].map(({ revision, updated }) => ({ revision, updated })) })
    if (path === base + '/demo/revisions/4')
      return json(damaged ? { ...old, document: { ...old.document, pages: ['不存在'] } } : old)
    if (path === base + '/palette') {
      reads++
      return json(source)
    }
    if (path === base + '/demo' && request.method() === 'GET') return json(row)
    if (path === base + '/demo' && request.method() === 'PUT') {
      writes.push(request.postDataJSON())
      if (writes.length === 2) return route.fulfill({ status: 409, json: { code: 'revision_conflict' } })
      row.revision++
      row.document = writes[0].document
      return json(row)
    }
    errors.push('未预期的接口：' + path)
    return route.abort()
  })
  await page.goto(origin + '/studio/#/project/demo')
  await open()
  await page.getByText(/项目内容未通过校验/).waitFor()
  assert.equal(await button('恢复为新版本').isEnabled(), false)
  assert.equal(writes.length, 0)
  damaged = false
  await button('重新读取').click()
  await page.getByText('上一版', { exact: true }).waitFor()
  assert.equal(reads, 0)
  await page.getByText('复用素材', { exact: true }).click()
  await page.getByLabel('来源项目').click()
  await page.getByText('素材项目', { exact: true }).last().click()
  await page.getByText('作品封面', { exact: true }).click()
  assert.equal(await page.locator('.history-thumb').evaluate((el) => el.naturalWidth), 300)
  await checkLayout()
  await button('复制到本项目').click()
  await button('确认复制').click()
  await page.locator('.history-stack').waitFor({ state: 'detached' })
  assert.equal(reads, 1)
  assert.equal(writes[0].revision, 5)
  const [copy] = writes[0].document.design.media
  const [original] = source.document.design.media
  assert.notEqual(copy.id, original.id)
  assert.deepEqual(copy, { ...original, id: copy.id, favorite: false })
  await open()
  await page.getByText('上一版', { exact: true }).waitFor()
  await button('恢复为新版本').click()
  await button('确认恢复').click()
  await page.getByText(/项目已有更新/).first().waitFor()
  assert.equal(writes.length, 2)
  assert.deepEqual(writes[1], { revision: 6, document: { ...old.document, favorite: false } })
  assert.equal(await button('恢复为新版本').isEnabled(), false)
  await page.keyboard.press('Escape')
  await page.locator('.history-stack').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.project-identity h1').innerText(), project.name)
  assert.equal(await button('版本历史').evaluate((el) => el === document.activeElement), true)
  readOnly = true
  await page.reload()
  await open()
  await page.getByText('上一版', { exact: true }).waitFor()
  assert.equal(await button('恢复为新版本').count(), 0)
  assert.equal(await page.getByText('复用素材').count(), 0)
  assert.equal(writes.length, 2)
  await context.close()
}

try {
  await demo()
  await cacheUnavailable()
  await cloud()
  assert.deepEqual(errors, [])
  console.log('版本历史与素材复用验收通过')
} finally {
  await browser.close()
}
