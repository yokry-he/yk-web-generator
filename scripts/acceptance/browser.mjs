import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const dir = process.env.YK_ACCEPT_DIR
const browser = await chromium.launch()
const brand = "YK & Studio"
const cta = "阅读案例"
const origin = process.env.AUTH_PUBLIC_ORIGIN
async function checkSite(page, origin) {
  await page.goto(origin)
  await page.locator('#hero-title').waitFor()
  assert.equal(await page.title(), brand)
  assert.equal(await page.locator('meta[property="og:title"]').getAttribute('content'), brand)
  assert.equal(await page.locator('.header-cta').textContent(), cta)
  assert.equal(await page.locator('.header-cta').getAttribute('href'), '/cases')
  await page.locator('.site-theme-select').selectOption('rose')
  await page.waitForFunction(() => document.documentElement.classList.contains('theme-rose'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '菜单', exact: true }).click()
  await page.locator('nav a[href="/cases"]').click()
  await page.getByRole('heading', { name: '交付流程验证' }).waitFor()
  await page.reload()
  await page.waitForFunction(() => document.documentElement.classList.contains('theme-rose'))
  assert.equal(await page.locator('meta[property="og:title"]').getAttribute('content'), '交付流程验证 · ' + brand)
  assert.equal(await page.locator('.case-study a[href^="mailto:"]').getAttribute('href'), 'mailto:team@example.test')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}

async function workbench() {
  const page = await browser.newPage({ viewport: {width:1440, height:900} })
  await page.goto(origin)
  await page.locator('#login-contact').fill(process.env.PLATFORM_ADMIN_EMAIL)
  await page.locator('#login-password').fill(process.env.PLATFORM_ADMIN_PASSWORD)
  await page.getByTestId('login-submit').click()
  await page.getByRole('link', {name:'源码生成器',exact:true}).click()
  const form = page.locator('#generator')
  await form.locator('[name="template"][value="official-site"]').check()
  await form.locator('[name="name"]').fill('acceptance-official')
  await form.getByRole('button',{name:'下一步',exact:true}).click()
  for (const [key,value] of Object.entries({'brand.name':brand,'brand.primaryCta':cta,'brand.primaryHref':'/cases','brand.contactEmail':'team@example.test','case.title':'交付流程验证'})) {
    await form.locator('[name="' + key + '"]').fill(value)
  }
  for (const id of ['sage','rose']) await form.locator('.theme-select-card input[value="' + id + '"]').check()
  await form.getByRole('button',{name:'下一步',exact:true}).click()
  const generated = page.waitForResponse(response => response.url().endsWith('/api/projects/generate') && response.request().method() === 'POST')
  await form.locator('[type="submit"]').click()
  const result = await generated
  assert.ok(result.ok())
  const {id} = await result.json()
  const downloaded = page.waitForEvent('download')
  await page.locator('.export-action').click()
  await (await downloaded).saveAs(join(dir,'acceptance-official.zip'))
  const preview = await page.evaluate(async id => {
    const {authSession} = await import('/src/features/auth/session.ts')
    const response = await authSession.request('/api/projects/' + id + '/preview', {method:'POST'})
    if (!response.ok) throw Error('Preview failed ' + response.status)
    return (await response.json()).url
  }, id)
  const site = await browser.newPage()
  await checkSite(site, preview)
  await page.getByRole('button',{name:'1 项目与模板'}).click()
  await form.locator('[name="template"][value="admin-system"]').check()
  await form.locator('[name="name"]').fill('acceptance-admin')
  await page.getByRole('button',{name:'3 生成与交付'}).click()
  const adminResult = page.waitForResponse(r => r.url().endsWith('/api/projects/generate') && r.request().method() === 'POST')
  await form.locator('[type="submit"]').click()
  assert.ok((await adminResult).ok())
  const adminDownload = page.waitForEvent('download')
  await page.locator('.export-action').click()
  await (await adminDownload).saveAs(join(dir,'acceptance-admin.zip'))

  const {documentId, projectsPageId} = await page.evaluate(async () => {
    const {createBuilderApiClient} = await import('/src/features/builder/api/client.ts')
    const api = createBuilderApiClient()
    const {templates} = await api.listTemplates({kind:'official',status:'published'})
    const t = templates.find(item => item.slug === 'design-engineer-portfolio')
    const cloned = await api.cloneTemplate(t.id,{versionNumber:t.currentVersionNumber,projectName:'Acceptance portfolio'},crypto.randomUUID())
    const snapshot = cloned.document
    const documentId = snapshot.document.id
    const oldTheme = snapshot.document.globalSettings.defaultThemeId
    const changedTheme = oldTheme === 'citrus-grid' ? 'editorial-minimal' : 'citrus-grid'
    const version = await api.createVersion(documentId,{baseRevision:snapshot.revision},snapshot.etag)
    const changed = await api.applyCommands(documentId,{baseRevision:snapshot.revision,clientSessionId:'acceptance',commands:[{type:'ApplyTheme',themeId:changedTheme}]},snapshot.etag,crypto.randomUUID())
    if (changed.document.globalSettings.defaultThemeId !== changedTheme) throw Error('Edit missing')
    const restored = await api.restoreVersion(documentId,version.id,{baseRevision:changed.revision},changed.etag)
    if (restored.document.globalSettings.defaultThemeId !== oldTheme) throw Error('Restore failed')
    return {documentId, projectsPageId: restored.document.pages.find(p => p.routePath === '/projects').id}
  })
  await page.goto(origin + '/builder/' + documentId)
  const avatar = page.locator('[data-core-component="profile-summary"] img')
  await avatar.click()
  const fixture = JSON.parse(await readFile(new URL('../../backend/internal/builder/testdata/asset-kind-cases.json', import.meta.url), 'utf8'))
  const jpeg = fixture.cases.find(item => item.name === 'embedded JPEG').value.split(',')[1]
  const saved = page.waitForResponse(r => r.url().endsWith('/commands') && r.request().method() === 'POST' && r.ok())
  await page.locator('.builder-inspector input[type="file"]').setInputFiles({name:'avatar.jpg',mimeType:'image/jpeg',buffer:Buffer.from(jpeg,'base64')})
  await saved
  await page.waitForFunction(() => document.querySelector('[data-core-component="profile-summary"] img')?.getAttribute('src')?.startsWith('data:image/jpeg;base64,'))
  await page.locator('[data-page-id="' + projectsPageId + '"]').focus()
  const projects = page.locator('[data-core-component="project-list"]')
  await projects.locator('h2').click()
  const titles = projects.locator('li h3')
  const originalTitles = await titles.allTextContents()
  const list = page.locator('.builder-inspector [data-field-label="projects"]')
  await list.locator('[data-move-down]').first().click()
  await list.locator('[data-add-item]').click()
  await list.locator('.builder-schema-value__item').last().locator('[data-field-label="title"] input').fill('New portfolio project')
  const expected = [originalTitles[1], originalTitles[0], 'New portfolio project']
  assert.deepEqual(await titles.allTextContents(), expected)
  await page.locator('[data-open-versions]').click()
  const created = page.waitForResponse(r => r.url().endsWith('/versions') && r.request().method() === 'POST')
  await page.locator('[data-create-version]').click()
  const resultVersion = await created
  assert.ok(resultVersion.ok())
  const versionId = (await resultVersion.json()).id
  const portable = page.waitForEvent('download')
  await page.locator('[data-version-id="' + versionId + '"] [data-download-site]').click()
  const file = join(dir,'portfolio.html')
  await (await portable).saveAs(file)
  await page.keyboard.press('Escape')
  await page.locator('.builder-version-drawer').waitFor({state:'hidden'})
  await page.getByRole('button',{name:'我的项目',exact:true}).click()
  const reopened=page.locator('.studio-project-row').filter({hasText:'Acceptance portfolio'})
  await reopened.getByRole('link',{name:'继续编辑'}).click()
  await page.waitForURL(url => url.pathname === '/builder/' + documentId)
  // Serve the exported bytes from the browser fixture, with no access to the workbench.
  const offline = await browser.newPage({viewport:{width:390,height:844}})
  const html = await readFile(file,'utf8')
  await offline.route('**/*', route => route.request().url() === 'http://portfolio.test/' ? route.fulfill({contentType:'text/html',body:html}) : route.abort())
  await offline.goto('http://portfolio.test/')
  await offline.locator('[data-builder-output] img').first().waitFor({state:'attached'})
  await offline.locator('[data-core-component="profile-summary"] img[src^="data:image/jpeg;base64,"]').waitFor()
  assert.ok(await offline.title())
  await offline.locator('.visitor-pages a[href="#/projects"]').click()
  await offline.locator('[data-core-component="project-list"] li h3').first().waitFor()
  assert.deepEqual(await offline.locator('[data-core-component="project-list"] li h3').allTextContents(), expected)
}

async function delivery() {
  const page = await browser.newPage()
  await checkSite(page,'http://127.0.0.1:15174')
  const admin = join(dir,'acceptance-admin')
  const { preview } = await import(pathToFileURL(join(admin,'node_modules/vite/dist/node/index.js')))
  const server = await preview({root:admin,configFile:false,build:{outDir:'dist/client'},preview:{host:'127.0.0.1',port:15176,strictPort:true,proxy:{'/api':'http://127.0.0.1:15175'}}})
  try {
    for (const user of ['admin','readonly']) {
      const view = await browser.newPage()
      await view.goto('http://127.0.0.1:15176/login')
      await view.getByPlaceholder('请输入邮箱账号或手机号').fill(user+'@example.com')
      await view.getByPlaceholder('请输入密码').fill('AdminBloom@2026')
      await view.getByRole('button',{name:'登录后台'}).click()
      await view.getByRole('heading',{name:'运营概览'}).waitFor()
      await view.locator('.sidebar-nav a[href="/customers"]').waitFor()
      assert.equal(await view.locator('.sidebar-nav a[href="/orders"]').count(), user === 'admin' ? 1 : 0)
      await view.goto('http://127.0.0.1:15176/orders')
      if (user === 'admin') await view.getByText(/^#?AB-/).first().waitFor()
      else await view.waitForURL(url => url.pathname !== '/orders' && url.pathname !== '/login')
      await view.close()
    }
  } finally { await server.close() }
}
try {
  if (process.argv[2] === 'workbench') await workbench()
  else if (process.argv[2] === 'delivery') await delivery()
  else throw Error('Expected workbench or delivery')
} finally { await browser.close() }
