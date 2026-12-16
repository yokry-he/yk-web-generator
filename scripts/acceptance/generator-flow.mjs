// 从仓库根目录运行：node scripts/acceptance/generator-flow.mjs。只需要本机前端服务。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'
import zh from '../../frontend/src/i18n/locales/zh-CN.json' with { type: 'json' }
import en from '../../frontend/src/i18n/locales/en.json' with { type: 'json' }
import ja from '../../frontend/src/i18n/locales/ja.json' with { type: 'json' }

const origin = new URL(process.env.YK_GENERATOR_ORIGIN || 'http://localhost:5180').origin
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname))
const template = {
  id: 'official-site', label: 'Fixture', description: 'Fixture', sourceDir: 'fixture',
  sourceStack: {frontend: 'vue', backend: 'go'}, variables: ['brand.name'], optionalVariables: [],
  requiredPresets: [], files: [], compatibleIndustries: [], compatibility: [],
}
const reads = {
  '/api/auth/session': {
    user: {id: 'fixture', displayName: 'Fixture', status: 'active'}, role: {id: 'fixture', name: 'admin'},
    permissions: [], expiresAt: '2099-01-01T00:00:00.000Z', csrfToken: 'fixture-only',
  },
  '/api/stacks': {
    templates: [template], frontends: [{id: 'vue', label: 'Vue'}], backends: [{id: 'go', label: 'Go'}],
    variables: [{key: 'brand.name', label: 'Brand', value: 'Fixture'}],
    features: [], industryPacks: [], presets: [], themes: [], templateFamilies: [],
  },
  '/api/private-deployment/schema': {}, '/api/themes': [], '/api/projects': [], '/api/generations': [],
}
const browser = await chromium.launch()
try {
  const context = await browser.newContext({serviceWorkers: 'block', reducedMotion: 'reduce'})
  const writes = [], unexpected = [], browserErrors = []
  let failGeneration = false, gateExport = false, failHistory = false
  let generationGate
  // 白名单只放行本机静态文件。所有 API 在浏览器内应答，未知请求一律拒绝。
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname
    if (url.origin === origin) {
      if (request.method() === 'GET' && !path.startsWith('/api/')) return route.continue()
      if (request.method() === 'GET' && path === '/api/generations' && failHistory) {
        return route.fulfill({status: 503, json: {message: 'Fixture history failure'}})
      }
      if (request.method() === 'GET' && Object.hasOwn(reads, path)) return route.fulfill({json: reads[path]})
      if (request.method() === 'POST' && ['/api/projects/generate', '/api/projects/write', '/api/projects/package'].includes(path)) {
        const payload = request.postDataJSON()
        writes.push({path, payload})
        if (path.endsWith('/generate')) {
          await generationGate
          if (failGeneration) return route.fulfill({status: 503, json: {message: 'Fixture failure'}})
          return route.fulfill({json: {id: 'fixture-id', name: payload.name, stack: template.sourceStack, template,
            summary: 'Fixture summary', files: [], quality: [], delivery: {zipName: 'fixture.zip'}}})
        }
        if (gateExport && !payload.force) return route.fulfill({
          status: 409, json: {error: 'quality_gate', message: 'Fixture quality gate', checks: []},
        })
        return route.fulfill(path.endsWith('/write') ? {json: {path: 'fixture-output'}} : {body: 'fixture', contentType: 'application/zip'})
      }
    }
    unexpected.push(request.method() + ' ' + path)
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', err => browserErrors.push(err.message))
  page.on('console', msg => { if (msg.text().includes('not focusable')) browserErrors.push(msg.text()) })
  await page.goto(origin + '/generator')
  const form = page.locator('#generator'), name = form.locator('[name=name]')
  const steps = page.locator('.studio-generator nav button'), submit = form.locator('[type=submit]')
  const heading = form.getByRole('heading', {level: 2})
  const active = locator => locator.evaluate(el => document.activeElement === el)
  await name.fill('')
  await steps.nth(2).press('Enter')
  assert.equal(await heading.innerText(), zh['studio.basics'], '空项目名不应能通过步骤导航直达交付')
  assert.ok(await active(name))
  assert.equal(await name.getAttribute('aria-invalid'), 'true')
  const message = page.locator('#' + await name.getAttribute('aria-describedby'))
  assert.equal(await message.innerText(), zh['studio.generatorFlow.nameRequired'])
  assert.equal(await form.getByRole('textbox', {name: zh.projectName, exact: true}).count(), 1)
  await name.fill('  ')
  await name.press('Enter')
  assert.ok(await active(name))
  assert.equal(await submit.isEnabled(), true)
  assert.equal(writes.length, 0)

  await name.fill('fixture-project')
  await form.locator('[name=description]').fill('fixture draft')
  await submit.press('Enter')
  assert.ok(await active(heading))
  assert.equal(await heading.innerText(), zh['studio.configure'])
  assert.equal(await name.count(), 0)
  await form.locator('[name="brand.name"]').fill('fixture brand')
  await form.getByRole('button', {name: zh['studio.previous']}).press('Enter')
  assert.ok(await active(heading))
  assert.equal(await form.locator('[name=description]').inputValue(), 'fixture draft')
  await steps.nth(2).press('Enter')
  assert.ok(await active(heading))
  assert.equal(await form.evaluate(el => el.checkValidity()), true)
  await form.locator('[value=local]').check()
  failGeneration = true
  await submit.click()
  await form.getByRole('alert').filter({hasText: 'Fixture failure'}).waitFor()
  assert.equal(await page.locator('#blueprint-title').count(), 0)
  failGeneration = false
  let releaseGeneration
  generationGate = new Promise(resolve => { releaseGeneration = resolve })
  const pending = page.waitForRequest(req => req.url().endsWith('/api/projects/generate'))
  await submit.click()
  await pending
  assert.equal(await submit.isDisabled(), true)
  await form.evaluate(el => el.requestSubmit())
  releaseGeneration()
  const result = page.locator('#blueprint-title')
  await result.waitFor()
  assert.ok(await active(result))
  assert.equal(writes.at(-1).payload.variables['brand.name'], 'fixture brand')
  gateExport = true
  await page.locator('.export-action').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', {name: zh['qualityGate.cancel']}).click()
  assert.equal(await page.locator('.generator-delivery-notice').count(), 0)
  await page.locator('.export-action').click()
  await dialog.getByRole('button', {name: zh['qualityGate.confirm']}).click()
  await page.locator('.generator-delivery-notice').waitFor()
  assert.equal(writes.at(-1).payload.force, true)
  gateExport = false
  await form.locator('[value=download]').check()
  assert.equal(await result.count(), 0, '修改请求后不能交付旧蓝图')
  failHistory = true
  await submit.click()
  await form.getByRole('alert').filter({hasText: 'Fixture history failure'}).waitFor()
  assert.equal(await result.isVisible(), true)
  failHistory = false
  const download = page.waitForEvent('download')
  await page.locator('.export-action').click()
  const packageFile = await download
  assert.equal(packageFile.suggestedFilename(), 'fixture.zip')
  await page.locator('.generator-delivery-notice').waitFor()
  assert.deepEqual(writes.map(x => x.path.split('/').at(-1)), ['generate','generate','write','write','write','generate','package'])

  for (const [style, language, copy] of [['paper','zh-CN',zh], ['mint','en',en], ['precision','ja',ja]]) {
    for (const density of ['comfortable', 'compact']) {
      await page.evaluate(({style, density, language}) => {
        localStorage.setItem('yk-generator-appearance', JSON.stringify({version: 1, value: {style, density, layout: 'sidebar'}}))
        localStorage.setItem('yk-generator-language', language)
      }, {style, density, language})
      await page.reload()
      await page.locator(`.studio-shell[data-style="${style}"][data-density="${density}"]`).waitFor()
      for (const width of [1440, 360]) {
        await page.setViewportSize({width, height: 840})
        for (const [index, label] of ['studio.basics', 'studio.configure', 'studio.deliver'].entries()) {
          await steps.nth(index).click()
          assert.equal(await heading.innerText(), copy[label])
          assert.equal(await steps.nth(index).getAttribute('aria-current'), 'step')
          assert.ok(await page.locator('.workspace-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        }
      }
    }
  }
  assert.deepEqual(unexpected, [])
  assert.deepEqual(browserErrors, [])
  console.log('通过：步骤守卫、隐藏控件、键盘焦点、草稿、失败重试、隔离的生成/交付、三语与外观组合。')
} finally {
  await browser.close()
}
