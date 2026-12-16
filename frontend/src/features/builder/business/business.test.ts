// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { defineComponent, effectScope, h, markRaw, nextTick, ref } from 'vue'
import { afterEach, onTestFinished, describe, expect, it, vi } from 'vitest'
import { businessPreviewKey } from './previewContext'
import { createBusinessPreview } from './useBusinessPreview'
import ProjectInstanceEditor from '../project/ProjectInstanceEditor.vue'
import { paletteKey } from '../dnd/palette'
import { authSession } from '../../auth/session'
import { createBuilderFixture } from '../core/fixtures'
import { findBuilderNode } from '../core/commands'
import { createProjectInstance } from '../core/projectComponents'
import { createComponentNode } from '../canvas/createComponentNode'
import BuilderCanvas from '../canvas/BuilderCanvas.vue'
import BuilderResourcePanel from '../views/BuilderResourcePanel.vue'
import { createPersonalSitePackage } from '../packages/personal-site'

const pkg = markRaw(createPersonalSitePackage())
const query = { id: 'stock', name: '库存', columns: ['name', 'price'], public: true }
const binding = { queryId: 'stock', fields: { caption: { column: 'name', format: 'text' } } }
function fixture(bound = false) {
  const document = createBuilderFixture()
  const instance = createProjectInstance('tile', 'tile-instance')
  if (bound) instance.props.repeat = JSON.stringify(binding)
  const heading = createComponentNode(pkg.editorComponents.get('content.heading')!, 'text-template')
  heading.props.text = '未绑定的模板'
  document.projectComponents = { tile: { name: '商品卡', root: heading, fields: [
    { key: 'caption', label: '商品名称', nodeId: heading.id, property: 'text' },
  ] } }
  findBuilderNode(document, 'home-hero-container')!.children.default = [instance]
  return document
}
function transport(canManage = false) {
  return vi.spyOn(authSession, 'request').mockImplementation(async path => {
    if (path.endsWith('/catalog')) return Response.json({ canManage, queries: [query] })
    if (path.endsWith('/connections')) return Response.json({ connections: [] })
    if (path.endsWith('/preview')) return Response.json({ rows: [{name:'真实商品甲',price:'900'},{name:'真实商品乙',price:'1600'}] })
    return Response.json({}, { status: 404 })
  })
}
function panel(bound = false) {
  const document = fixture(bound)
  return mount(BuilderResourcePanel, { props: { kind: 'data', document, templatePackage: pkg,
    selectedPageId: document.pages[0]!.id, selectedNodeId: 'tile-instance', createPage: () => document.pages[0]! } })
}
function editorProvider(documentId: string) {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  return { [businessPreviewKey as symbol]: scope.run(() => createBusinessPreview(() => documentId))! }
}
afterEach(() => vi.restoreAllMocks())

describe('业务查询面板与画布', () => {
  it('作者选择已授权的查询、列和格式后只更新画布所选实例', async () => {
    const request = transport()
    const view = panel()
    await flushPromises()
    expect(view.find('[data-business-query]').exists()).toBe(true)
    const choose = async (attribute: string, value: string) => {
      view.findAllComponents(NSelect).find(select => select.attributes(attribute) !== undefined)!.vm.$emit('update:value', value)
      await nextTick()
    }
    await choose('data-business-query', 'stock')
    await choose('data-business-column', 'price')
    await choose('data-business-format', 'cnyCents')
    await flushPromises()
    expect(view.text()).toContain('真实商品乙')
    expect(view.text()).toContain('¥9.00')
    await view.get('[data-business-apply]').trigger('click')
    expect(view.emitted('dispatch')?.at(-1)).toEqual([{type:'UpdateProps',nodeId:'tile-instance',patch:{
      repeat:JSON.stringify({queryId:'stock',fields:{caption:{column:'price',format:'cnyCents'}}})
    }}])
    expect(request.mock.calls.some(([path]) => path.endsWith('/connections'))).toBe(false)
    expect(view.find('[data-business-management]').exists()).toBe(false)
  })
  it('已绑定实例可解除绑定，管理员能打开连接与查询表单', async () => {
    transport(true)
    const view = panel(true)
    await flushPromises()
    expect(view.find('[data-business-management]').exists()).toBe(true)
    expect(view.text()).toContain('数据库连接')
    expect(view.text()).toContain('注册查询')
    await view.get('[data-business-unbind]').trigger('click')
    expect(view.emitted('dispatch')?.at(-1)).toEqual([{type:'UpdateProps',nodeId:'tile-instance',patch:{repeat:''}}])
  })
  it('管理员登记连接、公开查询及停用连接，参数与当前项目绑定', async () => {
    const request = vi.spyOn(authSession, 'request').mockImplementation(async (path, init) => {
      if (path.endsWith('/catalog')) return Response.json({ canManage:true, queries:[] })
      if (init?.method === 'GET') return Response.json(path.endsWith('/connections') ? {connections:[]} : {rows:[]})
      const body = JSON.parse(String(init?.body))
      return Response.json({ id: 'created', ...body })
    })
    const view = panel()
    await flushPromises()
    expect(view.find('[data-business-create-connection]').exists()).toBe(true)
    for (const [field,value] of Object.entries({name:'报表',host:'localhost',database:'biz',user:'reader',secretRef:'YK_BUSINESS_SECRET_SHOP'})) {
      await view.get('[data-business-connection-field="' + field + '"] input').setValue(value)
    }
    await view.get('[data-business-create-connection]').trigger('click')
    await flushPromises()
    const connection = request.mock.calls.find(([path,init]) => path.endsWith('/connections') && init?.method === 'POST')
    expect(JSON.parse(String(connection?.[1]?.body))).toMatchObject({name:'报表',database:'biz',port:3306,enabled:true})
    for (const [field,value] of Object.entries({name:'货架',table:'products',columns:'title, price',filterColumn:'visible',filterValue:'1',orderColumn:'title'})) {
      await view.get('[data-business-query-field="' + field + '"] input').setValue(value)
    }
    await view.get('[data-business-public]').trigger('click')
    await view.get('[data-business-create-query]').trigger('click')
    await flushPromises()
    const queryCall = request.mock.calls.find(([path,init]) => path.endsWith('/queries') && init?.method === 'POST')
    expect(JSON.parse(String(queryCall?.[1]?.body))).toEqual({name:'货架',connectionId:'created',table:'products',
      columns:['title','price'],filterColumn:'visible',filterValue:'1',orderColumn:'title',public:true})
    await view.get('[data-business-toggle="created"]').trigger('click')
    await flushPromises()
    expect(request.mock.calls.some(([path,init]) => path.endsWith('/connections/created') && init?.method === 'PATCH'
      && init.body === '{"enabled":false}')).toBe(true)
  })
  it('重复模板的属性面板显示映射列，保留未绑定字段的默认值编辑入口', async () => {
    const document = fixture(true)
    const item = document.projectComponents!.tile!
    item.fields.push({key:'level',nodeId:item.root.id,property:'level',label:'标题级别'})
    const view = mount(ProjectInstanceEditor, {props: {document, node:findBuilderNode(document,'tile-instance')!,templatePackage:pkg}})
    expect(view.text()).toContain('列表模板的默认值')
    expect(view.get('[data-project-query-field="caption"]').text()).toContain('name')
    expect(view.find('[data-project-override="caption"]').exists()).toBe(false)
    expect(view.find('[data-project-override="level"]').exists()).toBe(true)
    expect(view.find('[data-project-raw-toggle]').exists()).toBe(false)
  })
  it('独立画布即使收到文档标识，也不会创建或调用编辑器预览客户端', async () => {
    const request = transport()
    const document = fixture(true)
    mount(BuilderCanvas, { props: { documentId:document.id, page:document.pages[0]!,
      projectComponents:document.projectComponents, templatePackage:pkg, selectedNodeId:null } })
    await flushPromises()
    expect(request).not.toHaveBeenCalled()
  })
  it('画布按实时查询展开，两条记录均选中同一个持久化实例', async () => {
    transport()
    const document = fixture(true)
    const view = mount(BuilderCanvas, { global:{provide:editorProvider(document.id)}, props: { documentId: document.id, page: document.pages[0]!,
      projectComponents:document.projectComponents, templatePackage:pkg, selectedNodeId:null } })
    await vi.waitFor(() => expect(view.text()).toContain('真实商品乙'))
    expect(view.text()).not.toContain('未绑定的模板')
    const record = view.findAll('h1,h2,h3,h4,h5,h6').find(heading => heading.text() === '真实商品乙')!
    await record.trigger('click')
    expect(view.emitted('select')?.at(-1)).toEqual(['tile-instance'])
  })
  it('拖入新元素时，每个持久化模板只有一个插入位置', async () => {
    transport()
    const document = fixture(true)
    const target = defineComponent({props:{beforeId:String},setup:props=>() => h('span', {'data-insert-before':props.beforeId})})
    const view = mount(BuilderCanvas, { props: { documentId:document.id, page:document.pages[0]!,
      projectComponents:document.projectComponents,templatePackage:pkg,selectedNodeId:null },
      global:{provide:{...editorProvider(document.id),[paletteKey as symbol]:{active:ref('content.text'),source:target,target}}} })
    await vi.waitFor(() => expect(view.text()).toContain('真实商品乙'))
    expect(view.findAll('[data-insert-before="tile-instance"]')).toHaveLength(1)
  })
  it('同一查询刷新或切换项目时，迟到的旧结果不能覆盖新请求', async () => {
    const deferred: Array<(response: Response) => void> = []
    const request = vi.spyOn(authSession, 'request').mockImplementation(() => new Promise(resolve => deferred.push(resolve)))
    const id = ref('alpha')
    const scope = effectScope()
    const store = scope.run(() => createBusinessPreview(() => id.value))!
    const stale = store.load('stock')
    await store.load('stock')
    const refreshed = store.load('stock', true)
    expect(request).toHaveBeenCalledTimes(2)
    deferred[1]!(Response.json({rows:[{name:'新结果'}]}))
    await refreshed
    deferred[0]!(Response.json({rows:[{name:'过期结果'}]}))
    await stale
    expect(store.states.get('stock')).toEqual({status:'ready',rows:[{name:'新结果'}]})
    const previous = store.load('stock', true)
    id.value = 'beta'
    deferred[2]!(Response.json({rows:[{name:'其他项目'}]}))
    await previous
    expect(store.states.has('stock')).toBe(false)
    scope.stop()
  })
  it.each([[200, '查询没有返回记录'], [503, '查询预览失败']] as const)('无数据或错误时画布给出状态（%d）', async (status, message) => {
    vi.spyOn(authSession, 'request').mockResolvedValue(Response.json({rows:[]}, { status }))
    const document = fixture(true)
    const view = mount(BuilderCanvas, { global:{provide:editorProvider(document.id)}, props: { documentId: document.id, page: document.pages[0]!,
      projectComponents:document.projectComponents, templatePackage:pkg, selectedNodeId:null } })
    await flushPromises()
    expect(view.text()).toContain(message)
    expect(view.text()).not.toContain('未绑定的模板')
  })
})
