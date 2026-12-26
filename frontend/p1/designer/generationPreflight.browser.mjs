import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = 'http://localhost:5182'
const browser = await chromium.launch()
const errors = []
const posts = []
const flash = 'deepseek-flash'
const pro = 'deepseek-v4-pro'
let release

async function open(mock) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(10000)
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) {
      errors.push('外站请求')
      return route.abort()
    }
    if (mock && url.pathname === '/api/studio/ai') {
      if (request.method() === 'GET') return route.fulfill({ json: { enabled: true, model: flash, models: [flash, pro] } })
      posts.push(request.postDataJSON().model)
      if (posts.length === 1) return route.fulfill({ status: 429 })
      if (posts.length === 2) await new Promise(resolve => { release = resolve })
      const proposal = { pages: [{ name: '展览', blocks: [{ kind: 'hero', title: '夏日', description: '开幕' }] }] }
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: [{ delta: JSON.stringify(proposal) }, { done: true, usage: { input: 4400, output: 250 } }]
          .map(frame => JSON.stringify(frame)).join('\n'),
      })
    }
    if (url.pathname.startsWith('/api/')) {
      errors.push('未预期的 API 请求')
      return route.abort()
    }
    // 仅在第二个上下文替换这两个模块的会话依赖，项目、画布与命令仍用演示版。
    if (mock && url.pathname === '/mock-session.js') {
      return route.fulfill({ contentType: 'text/javascript', body: `
        export const accountMode = true
        export const authSession = {
          state: { value: { session: { user: { id: 'test' } } } },
          request: (path, init) => fetch(path, init),
        }
      ` })
    }
    if (mock && ['/p1/designer/CreationSource.vue', '/p1/designer/aiProvider.ts'].includes(url.pathname)
        && !url.searchParams.has('type')) {
      const response = await route.fetch({ maxRedirects: 0 })
      const body = (await response.text()).replace(
        /from "(?:\/p1\/repository|\/src\/features\/auth\/session)\.ts[^"]*"/g, 'from "/mock-session.js"',
      )
      return route.fulfill({ response, body })
    }
    return route.continue()
  })
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await button('进入设计器').click()
  await button('AI 创作').click()
  await page.locator('.writing-tasks').getByText('新建页面', { exact: true }).click()
  await page.getByLabel('创作要求').fill('生成夏日展览页')
  await button('手动导入').waitFor()
  return { page, button, context }
}

try {
  const demo = await open(false)
  assert.equal(await demo.button('DeepSeek').count(), 0)
  await demo.context.close()
  const { page, button } = await open(true)
  const source = page.locator('.creation-source')
  const consent = page.getByRole('checkbox', { name: /同意将本次请求/ })
  await button('DeepSeek').press('Enter')
  await source.getByText(/预估输入/).waitFor()
  await consent.click()
  await source.locator('[aria-label="DeepSeek 模型"]').click()
  await page.getByText(/DeepSeek V4 Pro/).last().click()
  assert.ok(!(await consent.isChecked()))
  await source.locator('.creation-usage summary').press('Enter')
  await source.locator('[aria-label="本页远端累计用量暂停阈值"]').click()
  await page.getByText('5,000 tokens', { exact: true }).click()
  await source.getByText(/预算剩余 5000/).waitFor()
  assert.deepEqual(posts, [])
  await consent.click()
  await button('生成提案').press('Enter')
  await source.getByText(/请求过于频繁/).waitFor()
  assert.ok(await button('重新生成').isDisabled())
  await consent.click()
  const sent = page.waitForRequest(r => r.url().endsWith('/api/studio/ai') && r.method() === 'POST')
  await button('重新生成').click()
  await sent
  await button('停止生成').press('Enter')
  await source.getByText(/已停止生成/).waitFor()
  release()
  assert.ok(await button('生成提案').isDisabled())
  await consent.click()
  await button('生成提案').click()
  await source.getByText(/超过剩余预算/).waitFor()
  await source.getByText('尚未扣除 2 次未知用量').waitFor()
  await source.getByText('失败 1 · 停止 1 · 用量未知 2').waitFor()
  assert.match(await source.locator('.usage-row').innerText(), /3 次 · 输入 4400 · 输出 250/)
  assert.ok(await button('生成提案').isDisabled())
  assert.deepEqual(posts, [pro, pro, pro])
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 860 })
    const fits = await page.locator('.creation-source,.creation-model,.creation-preflight,.usage-row').evaluateAll(
      nodes => nodes.length >= 5 && nodes.every(n => n.clientWidth > 0 && n.scrollWidth <= n.clientWidth + 1),
    )
    assert.ok(fits, width + 'px 横向溢出')
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const sheet = page.locator('.design-sheet .yk-canvas-surface')
  const before = await sheet.innerText()
  await page.getByRole('button', { name: /^应用所选 · / }).click()
  await source.waitFor({ state: 'hidden' })
  assert.match(await sheet.innerText(), /夏日/)
  await button('撤销').click()
  assert.equal(await sheet.innerText(), before)
  assert.deepEqual(errors, [])
  console.log('通过：演示隔离、模拟选模与预算、失败取消、用量、键盘、320–1440px、应用撤销')
} finally {
  release?.()
  await browser.close()
}
