// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { effectScope, markRaw, nextTick } from 'vue'
import { afterEach, onTestFinished, expect, it, vi } from 'vitest'
import { businessPreviewKey } from './previewContext'
import { createBusinessPreview } from './useBusinessPreview'
import { authSession } from '../../auth/session'
import { findBuilderNode } from '../core/commands'
import { createBuilderFixture } from '../core/fixtures'
import { validateBuilderDocument } from '../core/validation'
import { createPersonalSitePackage } from '../packages/personal-site'
import { createComponentNode } from '../canvas/createComponentNode'
import BuilderComponentBrowser from '../canvas/BuilderComponentBrowser.vue'
import ProjectDefinitionTree from '../project/ProjectDefinitionTree.vue'
import BuilderResourcePanel from '../views/BuilderResourcePanel.vue'

const pkg = markRaw(createPersonalSitePackage())
afterEach(() => vi.restoreAllMocks())
it.each(['business.table','business.edit-form'])('管理控件 %s 只可放入管理页面，禁止保存为共享定义', async type => {
  const descriptor = pkg.editorComponents.get(type)
  expect(descriptor).toBeDefined()
  const node = createComponentNode(descriptor!, 'product-node')
  expect(node.props).toEqual({actionId:''})
  expect(mount(await descriptor!.preview()).text()).toContain('数据')
  const doc = createBuilderFixture()
  const host = findBuilderNode(doc, 'home-hero-container')!
  host.children.default = [node]
  const codes = () => validateBuilderDocument(doc, pkg.components).map(e => e.code)
  expect(codes()).toContain('management_placement_invalid')
  Object.assign(doc.pages[0]!, {key:'product-management',routePath:'/manage/products'})
  expect(codes()).toEqual(['home_page_required'])
  doc.projectComponents = { product:{name:'商品',root:host,fields:[]} }
  expect(codes()).toContain('management_placement_invalid')
  doc.pages[0]!.routePath = '/elsewhere'
  expect(codes()).toContain('management_route_invalid')
})
it('从数据面板创建管理页，并将目录中的操作绑定到选中节点', async () => {
  vi.spyOn(authSession,'request').mockImplementation(async path =>
    Response.json(path.endsWith('/actions') ? {actions:[{id:'op-1',name:'维护价格'}]} : {canManage:false,queries:[]}))
  const document = createBuilderFixture()
  const page = document.pages[0]!
  const view = mount(BuilderResourcePanel,{props:{kind:'data',document,selectedPageId:page.id,selectedNodeId:null,
    templatePackage:pkg, createPage:() => {
      const blank = createBuilderFixture()
      findBuilderNode(blank,'home-hero-container')!.children.default = []
      return {...blank.pages[0]!,id:'manage'}
    }}})
  await flushPromises()
  await view.get('[data-manage-create-page]').trigger('click')
  expect(view.emitted('dispatch')?.at(-1)).toEqual([expect.objectContaining({type:'AddPage',page:expect.objectContaining({
    id:'manage',key:'product-management',routePath:'/manage/products',title:'商品管理'})})])
  const created = view.emitted<{type:string;page:typeof page}[]>('dispatch')!.at(-1)![0]!.page
  const grid = created.root.children.default[0]!.children.default[0]!.children.default[0]
  expect(grid).toMatchObject({componentType:'layout.grid', responsive:{columns:{base:1,desktop:2}},children:{default:[]}})
  const updated = createBuilderFixture()
  Object.assign(updated.pages[0]!,{key:'product-management',routePath:'/manage/products'})
  findBuilderNode(updated,'home-hero-container')!.children.default = [createComponentNode(pkg.editorComponents.get('business.table')!,'table')]
  await view.setProps({document:updated,selectedNodeId:'table'})
  await flushPromises()
  view.findAllComponents(NSelect).find(s => s.attributes('data-manage-action') !== undefined)!.vm.$emit('update:value','op-1')
  await nextTick()
  await view.get('[data-manage-bind]').trigger('click')
  expect(view.emitted('dispatch')?.at(-1)).toEqual([{type:'UpdateProps',nodeId:'table',patch:{actionId:'op-1'}}])
})

it('管理员注册字段白名单操作，并能检索真实成员和撤销权限', async () => {
  const payload = {name:'更新价格',connectionId:'writer',table:'products',idColumn:'id',titleColumn:'title',
    priceColumn:'price_cents',listedColumn:'listed',revisionColumn:'revision'}
  const request = vi.spyOn(authSession,'request').mockImplementation(async (path, init) => {
    if (path.endsWith('/catalog')) return Response.json({canManage:true,queries:[]})
    if (path.endsWith('/connections')) return Response.json({connections:[{id:'writer',name:'业务账号',enabled:true}]})
    if (path.includes('/members?')) return Response.json({members:[{id:'user-1',name:'陈晓',email:'chen@example.test',access:'edit'}]})
    if (path.endsWith('/members/user-1')) return new Response(null,{status:204})
    return Response.json(init?.method === 'POST' ? {id:'op',name:payload.name} : {actions:[]})
  })
  const document = createBuilderFixture()
  const view = mount(BuilderResourcePanel,{props:{kind:'data',document,selectedPageId:document.pages[0]!.id,selectedNodeId:null,
    templatePackage:pkg, createPage:() => document.pages[0]!}})
  await flushPromises()
  for (const [key,value] of Object.entries(payload)) {
    if (key !== 'connectionId') await view.get('[data-manage-action-field="'+key+'"] input').setValue(value)
  }
  const choose = async (attribute:string,value:string) => {
    view.findAllComponents(NSelect).find(s => s.attributes(attribute) !== undefined)!.vm.$emit('update:value',value)
    await nextTick()
  }
  await choose('data-manage-connection','writer')
  expect(view.get('[data-manage-register]').attributes('disabled')).toBeUndefined()
  await view.findAll('form').find(form => form.find('[data-manage-register]').exists())!.trigger('submit')
  await flushPromises()
  expect(request.mock.calls.find(([path,init]) => path.endsWith('/actions') && init?.method === 'POST')?.[1]?.body).toBe(JSON.stringify(payload))
  await view.get('[data-manage-search] input').setValue('陈')
  await view.findAll('form').find(form => form.find('[data-manage-find-members]').exists())!.trigger('submit')
  await flushPromises()
  expect(request.mock.calls.some(([path]) => path.endsWith('/members?search='+encodeURIComponent('陈')))).toBe(true)
  await choose('data-manage-member','user-1')
  await choose('data-manage-access','none')
  await view.get('[data-manage-grant]').trigger('click')
  await flushPromises()
  expect(request.mock.calls.find(([path,init]) => path.endsWith('/members/user-1') && init?.method === 'PUT')?.[1]?.body).toBe('{"access":"none"}')
  expect(view.text()).toContain('已更新成员权限')
})

it('普通页面和项目组件的候选项都不包含商品管理控件，管理页支持键盘按钮插入', async () => {
  const document = createBuilderFixture()
  const host = findBuilderNode(document, 'home-hero-container')!
  const root = createComponentNode(pkg.editorComponents.get('layout.page-root')!, 'manage-root')
  const section = createComponentNode(pkg.editorComponents.get('layout.section')!, 'manage-section')
  const container = createComponentNode(pkg.editorComponents.get('layout.container')!, 'manage-container')
  root.children.default = [section]
  section.children.default = [container]
  document.pages.push({...document.pages[0]!, id:'manage',key:'product-management', routePath:'/manage/products', root})
  const panel = mount(BuilderComponentBrowser, {props:{document, templatePackage:pkg,parentId:host.id,slot:'default',index:0}})
  expect(panel.text()).not.toContain('商品表格')
  await panel.setProps({parentId:container.id})
  expect(panel.findAll('.builder-components__category')[0]!.text()).toBe('商品管理')
  for (const label of ['商品表格', '商品编辑表单']) {
    const button = panel.findAll('button').find(button => button.text() === label)!
    expect(button).toBeDefined()
    await button.trigger('click')
  }
  expect(panel.emitted('dispatch')).toMatchObject([
    [{type:'InsertNode',parentId:container.id,node:{componentType:'business.table'}}],
    [{type:'InsertNode',parentId:container.id,node:{componentType:'business.edit-form'}}],
  ])
  const tree = mount(ProjectDefinitionTree,{props:{root:host,selectedId:host.id,templatePackage:pkg,usedFields:[],prepareChange:() => true}})
  const types = tree.findAllComponents(NSelect).find(select => select.attributes('data-project-add-type') !== undefined)!.props('options')
  expect(types).not.toContainEqual(expect.objectContaining({value:'business.table'}))
  expect(types).not.toContainEqual(expect.objectContaining({value:'business.edit-form'}))
})

it('管理员停用写连接后，操作选择器立即移除失效操作', async () => {
  let enabled = true
  const item = () => ({id:'writer',name:'写入连接',enabled})
  vi.spyOn(authSession,'request').mockImplementation(async (path, init) => {
    if (path.endsWith('/catalog')) return Response.json({canManage:true,queries:[]})
    if (path.endsWith('/connections')) return Response.json({connections:[item()]})
    if (init?.method === 'PATCH') { enabled = false; return Response.json(item()) }
    return Response.json({actions:enabled ? [{id:'sale',name:'维护商品'}] : []})
  })
  const document = createBuilderFixture()
  const page = document.pages[0]!
  Object.assign(page, {key:'product-management',routePath:'/manage/products'})
  const node = createComponentNode(pkg.editorComponents.get('business.table')!,'table')
  node.props.actionId = 'sale'
  findBuilderNode(document,'home-hero-container')!.children.default = [node]
  const view = mount(BuilderResourcePanel, {props:{kind:'data',document,selectedPageId:page.id,selectedNodeId:node.id,
    templatePackage:pkg, createPage:() => page}})
  await flushPromises()
  expect(view.get('[data-manage-bind]').attributes('disabled')).toBeUndefined()
  await view.get('[data-business-toggle="writer"]').trigger('click')
  await flushPromises()
  expect(view.get('[data-manage-bind]').attributes('disabled')).toBeDefined()
})

const productRows = ['秋日画册','晨光版画','远山笔记','第四条记录'].map((title, i) => ({
  id:String(i+1),title,priceCents:'12850',listed:i % 2 === 0,revision:'1',
}))
async function previewBlocks(provide: boolean) {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const injection = provide ? {[businessPreviewKey as symbol]:scope.run(() => createBusinessPreview(() => 'test-doc'))!} : {}
  const wrappers = []
  for (const t of ['business.table','business.edit-form']) {
    const component = await pkg.editorComponents.get(t)!.preview()
    wrappers.push(mount(component,{props:{actionId:'sale'},global:{provide:injection}}))
  }
  return wrappers
}
it('已绑定表格与表单共享一个作者预览请求，显示真实商品、金额和状态', async () => {
  let finish!: (value:Response) => void
  const request = vi.spyOn(authSession,'request').mockImplementation(() => new Promise(done => {finish=done}))
  const [table, form] = await previewBlocks(true)
  expect(table!.text()).toContain('正在读取')
  expect(request).toHaveBeenCalledTimes(1)
  expect(request.mock.calls[0]?.[0]).toBe('/api/builder/documents/test-doc/business/actions/sale/preview')
  finish(Response.json({rows:productRows}))
  await flushPromises()
  expect(table!.text()).toContain('远山笔记')
  expect(table!.text()).not.toContain('第四条记录')
  expect(table!.text()).toContain('128.50')
  expect(form!.text()).toContain('秋日画册')
  expect(form!.text()).toContain('128.50')
  expect(form!.text()).toContain('已上架')
  expect(form!.find('button[type="submit"]').exists()).toBe(false)
})
it.each([[200,'没有商品'],[403,'没有权限'],[503,'预览失败']] as const)('显示商品预览的边界状态 %i', async (status,message) => {
  vi.spyOn(authSession,'request').mockResolvedValue(Response.json({rows:[]},{status}))
  const blocks = await previewBlocks(true)
  await flushPromises()
  for (const block of blocks) expect(block.text()).toContain(message)
})
it('未注入作者上下文的展示组件不访问工作台接口', async () => {
  const request = vi.spyOn(authSession,'request')
  await previewBlocks(false)
  await flushPromises()
  expect(request).not.toHaveBeenCalled()
})

it('未提供商品组件的模板包继续只显示原有业务查询工具', async () => {
  vi.spyOn(authSession,'request').mockImplementation(async path =>
    Response.json(path.endsWith('/catalog') ? {canManage:true, queries:[]} : {connections:[]}))
  const custom = markRaw(createPersonalSitePackage())
  custom.editorComponents.delete('business.table')
  custom.editorComponents.delete('business.edit-form')
  const document = createBuilderFixture()
  const view = mount(BuilderResourcePanel,{props:{kind:'data',document,selectedPageId:document.pages[0]!.id,
    selectedNodeId:null, templatePackage:custom,createPage:() => document.pages[0]!}})
  await flushPromises()
  expect(view.find('[data-manage-create-page]').exists()).toBe(false)
  expect(view.find('[data-manage-register]').exists()).toBe(false)
  expect(view.find('[data-business-create-query]').exists()).toBe(true)
})
