import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = process.env.AUTH_PUBLIC_ORIGIN
const receipt = join(process.env.YK_ACCEPT_DIR, 'publication.json')
const browser = await chromium.launch()
const visitor = await browser.newPage({ viewport: { width: 390, height: 844 } })

async function checkPublished(url, name) {
  const response = await visitor.goto(url)
  assert.equal(response.status(), 200)
  assert.equal(visitor.url(), url)
  await visitor.getByRole('heading', { name, exact: true }).waitFor()
  assert.ok(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}

async function publish(page, id) {
  const done = page.waitForResponse(r => r.url().endsWith('/publication') && r.request().method() === 'PUT')
  await page.locator('[data-publish-version="' + id + '"]').click()
  const response = await done
  assert.equal(response.status(), 200)
  const { publication } = await response.json()
  assert.equal(publication.versionId, id)
  const link = page.locator('[data-published-site]')
  await link.waitFor()
  return link.evaluate(a => a.href)
}

async function dragComponent(page, type, target) {
  const grip = page.locator('[data-palette-source="' + type + '"]')
  await grip.hover()
  const box = await grip.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 16, y, { steps: 8 })
  await target.waitFor()
  const dest = await target.boundingBox()
  await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2, { steps: 20 })
  await page.locator('.builder-palette-target--over').waitFor()
  await page.mouse.up()
  await page.locator('[data-dnd-dragging], [data-dnd-dropping]').first().waitFor({ state: 'detached' })
}

async function checkBlankPageAndDrag(page) {
  const rail = page.locator('.builder-tool-rail')
  const pages = page.locator('.builder-pages')
  await pages.waitFor()
  const inBounds = await pages.locator('.builder-pages__item').first().evaluate(row => {
    const button = row.querySelector('button').getBoundingClientRect()
    return button.right <= row.getBoundingClientRect().right + 1
  })
  assert.ok(inBounds, '页面操作应位于侧栏可见范围内')
  await page.locator('[data-add-blank-page]').click()
  const blankId = await pages.locator('.builder-pages__item--selected').getAttribute('data-page-id')
  assert.ok(blankId)
  const note = page.locator('[data-core-component="note-list"]')
  await page.locator('[data-core-component="profile-summary"]').waitFor({ state: 'detached' })
  assert.equal(await note.count(), 0)
  await rail.getByRole('button', { name: '组件', exact: true }).click()
  await dragComponent(page, 'note-list', page.locator('[data-palette-target]').first())
  await note.waitFor()
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await note.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '重做', exact: true }).click()
  await note.waitFor()
  const profile = page.locator('[data-core-component="profile-summary"]')
  await dragComponent(page, 'profile-summary', page.locator('[data-before-node]').first())
  await profile.waitFor()
  assert.ok(await profile.evaluate(element =>
    !!(element.compareDocumentPosition(document.querySelector('[data-core-component="note-list"]')) & Node.DOCUMENT_POSITION_FOLLOWING)),
    '第二个组件应插在笔记列表之前')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByText('已保存', { exact: true }).first().waitFor()
  await page.reload()
  await pages.locator('[data-page-id="' + blankId + '"]').click()
  await note.waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.builder-mobile-actions').waitFor()
  await note.waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '手机视口不应横向溢出')
  console.log('空白页真实拖入、撤销重做、保存重开和手机画布通过。')
}

async function publicationFlow() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(origin + '/projects')
  await page.locator('#login-contact').fill(process.env.PLATFORM_ADMIN_EMAIL)
  await page.locator('#login-password').fill(process.env.PLATFORM_ADMIN_PASSWORD)
  await page.getByTestId('login-submit').click()
  await page.waitForURL(url => url.pathname === '/projects')

  const setup = await page.evaluate(async () => {
    const { createBuilderApiClient } = await import('/src/features/builder/api/client.ts')
    const api = createBuilderApiClient()
    const { templates } = await api.listTemplates({ kind: 'official', status: 'published' })
    const template = templates.find(t => t.slug === 'design-engineer-portfolio')
    const { document: current } = await api.cloneTemplate(template.id, {
      versionNumber: template.currentVersionNumber, projectName: '固定访客地址验收',
    }, crypto.randomUUID())
    const { document } = current
    const home = document.pages.find(p => p.routePath === '/')
    const nodes = [home.root]
    let profile
    while (nodes.length && !profile) {
      const node = nodes.pop()
      if (node.componentType === 'profile-summary') profile = node
      else nodes.push(...Object.values(node.children).flat())
    }
    const first = await api.createVersion(document.id, { baseRevision: current.revision }, current.etag)
    return { documentId: document.id, home: home.id, profile: profile.id, name: profile.props.name, first: first.id }
  })
  const url = origin + '/s/' + setup.documentId
  assert.equal((await visitor.goto(url)).status(), 404)
  assert.equal((await visitor.request.get(origin + '/api/builder/documents/' + setup.documentId + '/publication')).status(), 401)
  await page.goto(origin + '/builder/' + setup.documentId)
  await page.locator('[data-open-versions]').click()
  assert.equal(await publish(page, setup.first), url)
  await checkPublished(url, setup.name)

  const newName = '访客验收第二版'
  await page.evaluate(async ({ setup, newName }) => {
    const { createBuilderApiClient } = await import('/src/features/builder/api/client.ts')
    const api = createBuilderApiClient()
    const current = await api.getDocument(setup.documentId)
    await api.applyCommands(setup.documentId, {
      baseRevision: current.revision, basePageRevision: current.pageRevisions[setup.home], pageId: setup.home,
      commands: [{ type: 'UpdateProps', nodeId: setup.profile, patch: { name: newName } }],
    }, current.etag, crypto.randomUUID())
  }, { setup, newName })
  await checkPublished(url, setup.name)
  await page.reload()
  await page.locator('[data-open-versions]').click()
  const created = page.waitForResponse(r => r.url().endsWith('/versions') && r.request().method() === 'POST')
  await page.locator('[data-create-version]').click()
  const second = await (await created).json()
  assert.equal(second.versionNumber, 2)
  await checkPublished(url, setup.name)
  assert.equal(await publish(page, second.id), url)
  await checkPublished(url, newName)
  await visitor.locator('.visitor-pages a[href="#/projects"]').click()
  await visitor.locator('[data-core-component="project-list"]').waitFor()
  await visitor.reload()
  await visitor.locator('[data-core-component="project-list"]').waitFor()
  assert.equal(await publish(page, setup.first), url)
  await checkPublished(url, setup.name)
  await page.reload()
  await page.locator('[data-core-component="profile-summary"] h1').filter({ hasText: newName }).waitFor()
  await checkBlankPageAndDrag(page)
  // 在脚本拥有的 API 进程重启后，用新的匿名浏览器确认同一文档和同一访客地址。
  await writeFile(receipt, JSON.stringify({ url, name: setup.name }))
  assert.equal((await visitor.context().cookies()).length, 0)
  console.log('匿名访客验证通过：未发布 404，发布 v1，修改并保存 v2 后仍展示 v1，切至 v2 后在原地址回切 v1，草稿保留 v2。')
}

try {
  if (process.argv[2] === 'restart') {
    const { url, name } = JSON.parse(await readFile(receipt, 'utf8'))
    await checkPublished(url, name)
    console.log('重启后，新匿名浏览器仍在原地址读到 v1。')
  } else await publicationFlow()
} finally {
  await browser.close()
}
