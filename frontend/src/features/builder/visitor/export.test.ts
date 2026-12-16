import { afterEach, expect, it, vi } from 'vitest'
import { createBuilderFixture } from '../core/fixtures'
import { buildVisitorSite } from './export'

afterEach(() => vi.unstubAllGlobals())

it('exports saved text bindings and preserves the original version document', async () => {
  const doc = createBuilderFixture()
  doc.templatePackageId = 'personal-site'
  doc.templatePackageVersion = '1.0.0'
  const node = doc.pages[0].root
  node.props.heading = 'Original'
  node.bindings.heading = { sourceId: 'identity', path: 'name' }
  doc.dataSources.identity = { name: "O'Connor & <Studio>", draft: 'unpublished note' }
  vi.stubGlobal('fetch', async () => new Response('<script type="application/json">__SITE_DOCUMENT__</script>'))
  const html = await buildVisitorSite(doc)
  const published = JSON.parse(html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>')))
  expect(published.pages[0].root.props.heading).toBe("O'Connor & <Studio>")
  expect(html).not.toContain('<Studio>')
  expect(html).not.toContain('unpublished note')
  expect(published.pages[0].root.bindings).toEqual({})
  expect(published.pages[0].root.editor).toEqual({ locked: false })
  expect(node.props.heading).toBe('Original')
})

it('keeps an uploaded avatar and the selected draft page in the visitor document', async () => {
  const { readFileSync } = await import('node:fs')
  const assets = JSON.parse(readFileSync('../backend/internal/builder/testdata/asset-kind-cases.json', 'utf8'))
  const photo = assets.cases.find((item: { name: string }) => item.name === 'embedded JPEG').value
  const { document } = JSON.parse(readFileSync('../backend/internal/personalsite/catalog/templates/design-engineer-portfolio.json', 'utf8'))
  const { findBuilderNode } = await import('../core/commands')
  findBuilderNode(document, 'design-engineer-portfolio-home-02-profile-summary')!.props.avatar = photo
  vi.stubGlobal('fetch', async () => new Response('<script>__SITE_DOCUMENT__</script>'))
  const html = await buildVisitorSite(document, document.pages[1].id)
  const output = JSON.parse(html.slice(8, -9))
  expect(output.initialPageId).toBe(document.pages[1].id)
  expect(findBuilderNode(output, 'design-engineer-portfolio-home-02-profile-summary')!.props.avatar).toBe(photo)
})

it('独立 HTML 按公开权限读取保存版本的行，清除查询和未映射的列', async () => {
  const doc = createBuilderFixture()
  doc.templatePackageId = 'personal-site'
  doc.templatePackageVersion = '1.0.0'
  const host = doc.pages[0]!.root.children.default[0]!
  const group = host.children.default[0]!
  const field = group.children.default[0]!
  doc.projectComponents = { card: { name: '图录卡', root: group, fields: [{ key: 'title', label: '名称', nodeId: field.id, property: 'heading' }] } }
  const { createProjectInstance } = await import('../core/projectComponents')
  const instance = createProjectInstance('card', 'catalog-card')
  instance.props.repeat = JSON.stringify({ queryId: 'query_catalog', fields: { title: { column: 'name', format: 'text' } } })
  host.children.default = [instance]
  vi.stubGlobal('fetch', async () => new Response('<script>__SITE_DOCUMENT__</script>'))
  const preview = vi.fn(async () => ({ rows: [{ name: '最新图录', note: '只给作者看的记录' }] }))
  const html = await buildVisitorSite(doc, undefined, preview)
  expect(preview).toHaveBeenCalledWith(doc.id, 'query_catalog', true)
  expect(html).toContain('最新图录')
  expect(html).not.toContain('query_catalog')
  expect(html).not.toContain('只给作者看的记录')
  expect(instance.props.repeat).toContain('query_catalog')
})

it('访客快照排除管理页、动作标识和私有预览初始页', async () => {
  const doc = createBuilderFixture()
  doc.templatePackageId = 'personal-site'
  doc.templatePackageVersion = '1.0.0'
  const page = structuredClone(doc.pages[0]!)
  Object.assign(page,{ id:'private-page', key:'product-management', routePath:'/manage/products', title:'商品后台专用' })
  page.root.props.actionId = 'private-action-id'
  doc.pages.push(page)
  vi.stubGlobal('fetch', async () => new Response('<script>__SITE_DOCUMENT__</script>'))
  const html = await buildVisitorSite(doc,'private-page')
  for (const privateValue of ['private-page','private-action-id','/manage/products','商品后台专用']) expect(html).not.toContain(privateValue)
  expect(doc.pages.at(-1)?.root.props.actionId).toBe('private-action-id')
})
