import assert from 'node:assert/strict'
import { writeFile, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = process.env.AUTH_PUBLIC_ORIGIN
const dir = process.env.YK_ACCEPT_DIR
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.setDefaultTimeout(15000)
const visitor = await browser.newPage({ viewport: { width: 1280, height: 900 } })

// 种子只在全新项目中构造图录的版式和普通节点；组件捕获、插入、属性覆盖、定义编辑走真实编辑器。
async function seed() {
  const image = await readFile(new URL('../../examples/print-catalog/atlas.jpg', import.meta.url))
  return page.evaluate(async base64 => {
    const { readImage } = await import('/src/features/builder/inspector/readImage.ts')
    const photo = await readImage(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'atlas.jpg', { type: 'image/jpeg' }))
    const { createBuilderApiClient } = await import('/src/features/builder/api/client.ts')
    const { createPersonalSitePackage } = await import('/src/features/builder/packages/personal-site/index.ts')
    const { createComponentNode } = await import('/src/features/builder/canvas/createComponentNode.ts')
    const api = createBuilderApiClient()
    const { templates } = await api.listTemplates({ kind: 'official', status: 'published' })
    const template = templates.find(t => t.slug === 'design-engineer-portfolio')
    let { document: state } = await api.cloneTemplate(template.id, {
      versionNumber: template.currentVersionNumber, projectName: '纸上图录 · 项目组件示例',
    }, crypto.randomUUID())
    const id = state.document.id
    const pkg = createPersonalSitePackage()
    const node = (type, id, props = {}, children) => {
      const n = createComponentNode(pkg.editorComponents.get(type), id)
      n.props = { ...n.props, ...props }
      if (children) n.children.default = children
      return n
    }
    async function apply(commands, pageId) {
      state = await api.applyCommands(id, { baseRevision: state.revision, commands, ...(pageId ? {
        pageId, basePageRevision: state.pageRevisions[pageId],
      } : {}) }, state.etag, crypto.randomUUID())
    }
    const home = state.document.pages.find(p => p.routePath === '/')
    await apply(state.document.pages.filter(p => p.id !== home.id).map(p => ({ type: 'RemovePage', pageId: p.id })))
    await apply([{ type: 'ApplyTheme', themeId: 'editorial-minimal' }])
    const getHeading = (id, text) => node('content.heading', id, { text, level: 'h1' })
    const art = node('layout.card', 'print-card', { tone: 'surface', spacing: 'regular' }, [
      node('content.image', 'cover', { src: photo, alt: '墨绿色梯田与赭色河流的木刻版画', aspectRatio: '4:3' }),
      node('content.heading', 'product-name', { text: '田野图谱', level: 'h2' }),
      node('content.text', 'product-price', { text: '¥ 128　／　A3 艺术微喷' }),
      node('content.button', 'product-link', { label: '阅读选品手记', href: '/selection' }),
    ])
    const grid = node('layout.grid', 'print-grid', {}, [art])
    grid.responsive = { columns: { base: 1, desktop: 2 }, gap: { base: 16, desktop: 24 } }
    const container = node('layout.container', 'catalog-body', {}, [
      getHeading('catalog-title', '纸上图录'),
      node('content.text', 'intro', { text: '设计工作室的限量印刷品。收录地图、手稿与日常观察，每一张都适合挂在书桌旁。' }),
      grid,
    ])
    container.responsive.gap = { base: 16, desktop: 24 }
    const section = home.root.children.default[0]
    await apply([
      { type: 'UpdatePage', pageId: home.id, patch: { title: '印刷品目录', seo: { title: '纸上图录 · 印刷品目录', description: '设计工作室的限量印刷品' } } },
      { type: 'InsertNode', parentId: section.id, slot: 'default', index: 0, node: container },
      ...section.children.default.map(n => ({ type: 'RemoveNode', nodeId: n.id })),
    ], home.id)
    const selection = node('layout.container', 'selection-body', {}, [
      getHeading('selection-title', '选品手记'),
      node('content.text', 'selection-intro', { text: '本期从一张田野速写开始。墨绿色沿着山坡铺开，赭色的河道从画面中央穿过。典藏版印在棉质美术纸上，保留边缘的木刻刀痕。' }),
    ])
    selection.responsive.gap = { base: 16, desktop: 24 }
    await apply([{ type: 'AddPage', page: {
      id: 'bpage_' + crypto.randomUUID(), key: 'selection', title: '选品手记', routePath: '/selection', sortOrder: 1,
      seo: { title: '纸上图录 · 选品手记', description: '印刷品的材质与色彩' },
      root: node('layout.page-root', 'selection-root', {}, [node('layout.section', 'selection-section', {}, [selection])]),
    } }])
    return { id, home: home.id, selection: state.document.pages[1].id }
  }, image.toString('base64'))
}

const rail = name => page.locator('.builder-tool-rail').getByRole('button', { name, exact: true })
async function save() {
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.locator('[data-save-status="saved"]').waitFor()
}
async function version(id, expectedVersionId) {
  return page.evaluate(async ({ id, expectedVersionId }) => {
    const { createBuilderApiClient } = await import('/src/features/builder/api/client.ts')
    const api = createBuilderApiClient()
    const state = await api.getDocument(id)
    const result = await api.createVersion(id, { baseRevision: state.revision }, state.etag)
    await api.publishVersion(id, { versionId: result.id, expectedVersionId })
    return result.id
  }, { id, expectedVersionId })
}

async function setContent(title, price, asset, alt, href, label) {
  const editor = page.locator('.builder-inspector [data-project-instance-editor]')
  for (const [key, value] of Object.entries({ text: title, text2: price, alt, href, label })) {
    await editor.locator('[data-project-override="' + key + '"] input').fill(value)
  }
  if (asset) {
    const before = await editor.locator('[data-project-override="src"] img').getAttribute('src')
    await editor.locator('[data-project-override="src"] input[type=file]').setInputFiles(fileURLToPath(new URL('../../examples/print-catalog/' + asset + '.jpg', import.meta.url)))
    await page.waitForFunction(previous => {
      const next = document.querySelector('.builder-inspector [data-project-override="src"] img')?.getAttribute('src')
      return next?.startsWith('data:image/jpeg;base64,') && next !== previous
    }, before)
  }
  await editor.locator('[data-project-apply]').click()
  await page.locator('.personal-card').getByRole('heading', { name: title, exact: true }).waitFor()
}

async function run() {
  await page.goto(origin + '/projects')
  await page.locator('#login-contact').fill(process.env.PLATFORM_ADMIN_EMAIL)
  await page.locator('#login-password').fill(process.env.PLATFORM_ADMIN_PASSWORD)
  await page.getByTestId('login-submit').click()
  await page.waitForURL(url => url.pathname === '/projects', { timeout: 30000 })
  const project = await seed()
  console.log('已创建独立图录项目', project.id)
  const edit = origin + '/builder/' + project.id
  const url = origin + '/s/' + project.id
  await page.goto(edit)
  await page.locator('.personal-card').click({ position: { x: 6, y: 6 } })
  await rail('组件').click()
  await page.locator('[data-project-create]').click()
  await page.locator('[data-project-name] input').fill('印刷品商品卡')
  const textLabels = page.locator('[data-project-field-label="text"] input')
  await textLabels.nth(0).fill('商品名称')
  await textLabels.nth(1).fill('价格与规格')
  await page.locator('[data-project-save]').click()
  const row = page.locator('[data-project-insert]').first()
  await row.waitFor()
  const key = await row.getAttribute('data-project-insert')
  await row.click()
  await page.locator('.personal-card').nth(1).getByRole('heading', { name: '田野图谱' }).click()
  await setContent('信号色谱', '¥ 96　／　双色孔版印刷', 'signal', '朱红与钴蓝的双色孔版印刷', '/selection', '阅读选品手记')
  await save()
  await rail('页面').click()
  await page.locator('[data-page-id="' + project.selection + '"]').focus()
  await rail('组件').click()
  const grip = page.locator('[data-palette-source="project:' + key + '"]')
  await grip.hover()
  const from = await grip.boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 14, from.y + from.height / 2, { steps: 8 })
  const target = page.locator('[data-palette-target="selection-body"]:not([data-before-node])')
  await target.scrollIntoViewIfNeeded()
  const dest = await target.boundingBox()
  await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2, { steps: 24 })
  await page.locator('[data-palette-target="selection-body"].builder-palette-target--over:not([data-before-node])').waitFor()
  await page.mouse.up()
  await page.locator('.personal-card').getByRole('heading', { name: '田野图谱' }).click()
  await setContent('田野图谱 · 典藏版', '¥ 168　／　棉质美术纸，限量编号', null, '墨绿色山坡与赭色河道的限量版画', '/', '返回印刷品目录')
  await save()
  const first = await version(project.id, '')
  await visitor.goto(url)
  await visitor.locator('.personal-card').nth(1).waitFor()
  assert.equal(await visitor.locator('.personal-image').first().evaluate(el => getComputedStyle(el).aspectRatio), '4 / 3')
  await page.locator('[data-project-edit="' + key + '"]').click()
  await page.locator('[data-project-element]').click()
  await page.locator('.n-base-select-option').filter({ hasText: '图片' }).first().click()
  await page.locator('[data-project-default="aspectRatio"] .n-base-selection').click()
  await page.locator('.n-base-select-option').filter({ hasText: '16:9' }).first().click()
  await page.locator('[data-project-save]').click()
  await save()
  await page.reload()
  await page.locator('.personal-card').nth(1).waitFor()
  assert.deepEqual(await page.locator('.personal-card .personal-heading').allTextContents(), ['田野图谱', '信号色谱'])
  assert.deepEqual(await page.locator('.personal-image').evaluateAll(images => images.map(el => getComputedStyle(el).aspectRatio)), ['16 / 9', '16 / 9'])
  await visitor.reload()
  assert.equal(await visitor.locator('.personal-image').first().evaluate(el => getComputedStyle(el).aspectRatio), '4 / 3')
  const second = await version(project.id, first)
  await visitor.reload()
  assert.equal(await visitor.locator('.personal-image').first().evaluate(el => getComputedStyle(el).aspectRatio), '16 / 9')
  const bounds = await visitor.locator('.personal-card').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().toJSON()))
  assert.ok(bounds[1].x >= bounds[0].right && Math.abs(bounds[1].y - bounds[0].y) < 2, '桌面目录应显示两列')
  await visitor.screenshot({ path: join(dir, 'catalog-desktop.png') })
  await visitor.locator('.visitor-pages a[href="#/selection"]').click()
  await visitor.getByRole('heading', { name: '田野图谱 · 典藏版' }).waitFor()
  assert.equal(await visitor.locator('.personal-image').evaluate(el => getComputedStyle(el).aspectRatio), '16 / 9')
  await visitor.setViewportSize({ width: 390, height: 844 })
  await visitor.locator('.personal-button').click()
  await visitor.getByRole('heading', { name: '纸上图录' }).waitFor()
  assert.ok(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const cards = await visitor.locator('.personal-card').evaluateAll(items => items.map(el => ({ x: el.offsetLeft, y: el.getBoundingClientRect().y })))
  assert.ok(cards[1].y > cards[0].y + 120, '手机上的商品卡应纵向排列')
  await visitor.screenshot({ path: join(dir, 'catalog-mobile.png') })
  const html = await page.evaluate(async id => {
    const { createBuilderApiClient } = await import('/src/features/builder/api/client.ts')
    const { buildVisitorSite } = await import('/src/features/builder/visitor/export.ts')
    return buildVisitorSite((await createBuilderApiClient().getDocument(id)).document)
  }, project.id)
  await writeFile(join(dir, 'catalog.html'), html)
  const offline = await browser.newPage()
  await offline.route(/^https?:/, route => route.abort())
  await offline.goto(new URL('file://' + join(dir, 'catalog.html')).href)
  await offline.getByRole('heading', { name: '信号色谱' }).waitFor()
  assert.ok(await offline.locator('.personal-image').first().evaluate(el => el.complete && el.naturalWidth > 0))
  await page.locator('.personal-card .personal-button').first().click()
  await page.getByRole('heading', { name: '纸上图录', exact: true }).waitFor()
  await rail('组件').click()
  await page.locator('[data-project-edit="' + key + '"]').waitFor()
  await page.locator('.builder-inspector [data-project-instance-editor]').waitFor()
  await page.screenshot({ path: join(dir, 'catalog-editor.png') })
  await writeFile(join(dir, 'catalog.json'), JSON.stringify({ edit, url, first, second }))
  console.log('跨页拖入、独立覆盖、定义同步、草稿重开、发布版本隔离、手机布局和离线导出均已通过。')
}

try { await run() } catch (err) {
  console.error('失败页面', new URL(page.url()).pathname, (await page.locator('body').innerText()).slice(0, 480))
  await page.screenshot({ path: join(dir, 'component-error.png') }).catch(() => {})
  throw err
} finally { await browser.close() }
