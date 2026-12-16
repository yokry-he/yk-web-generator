// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { NPagination } from 'naive-ui'
import ProductManagementView from './ProductManagementView.vue'
import { createMemoryHistory } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppRouter } from '../../router'
import { authSession } from '../auth/session'
import type { AuthSessionState } from '../auth/types'

const row = { id: '87', title: '河岸版画', priceCents: '1230', listed: true, revision: '19' }
const second = { ...row, id: '88', title: '夜航版画', listed: false }
const model = { name: '印坊图录', canEdit: true, actionId: 'update-print', layout: ['business.table', 'business.edit-form'], rows: [row, second] }
async function open() {
  const view = mount(ProductManagementView, { props: { documentId: 'prints' } })
  await flushPromises()
  return view
}
afterEach(() => vi.restoreAllMocks())

describe('受保护的运营工作区', () => {
  it('有独立路由，匿名登录后返回原管理页', async () => {
    const state = ref<AuthSessionState>({ status: 'anonymous', csrfToken: '', session: null, reason: null })
    const router = createAppRouter(createMemoryHistory(), { state, restore: async () => null })
    const path = '/manage/prints/products'
    expect(router.resolve(path).name).toBe('product-management')
    await router.push(path)
    expect(router.currentRoute.value.query.redirect).toBe(path)
    state.value = { status: 'authenticated', csrfToken: 'test', reason:null, session: { user: { id: '1', displayName:'甲',status:'active' }, role:{ id:'1',name:'viewer' }, permissions:[],expiresAt:'fake' } }
    await router.push({ name: 'login', query: { redirect:path, reason:'signed-in' } })
    expect(router.currentRoute.value.fullPath).toBe(path)
  })
  it.each([
    ['仅表格', ['business.table'], true, false],
    ['仅表单', ['business.edit-form'], false, true],
    ['按发布顺序', ['business.edit-form','business.table'], true, true],
  ] as const)('%s 由发布的布局决定', async (_, layout, table, form) => {
    vi.spyOn(authSession, 'request').mockResolvedValue(Response.json({ ...model, layout }))
    const view = await open()
    expect(view.find('[data-product-table]').exists()).toBe(table)
    expect(view.find('[data-product-form]').exists()).toBe(form)
    if (table && form) expect(view.html().indexOf('data-product-form')).toBeLessThan(view.html().indexOf('data-product-table'))
    expect(view.get('[data-product-site]').attributes('href')).toBe('/s/prints')
    view.unmount()
  })
  it.each([
    [{ base:1, tablet:1, desktop:1 }, ['stack','stack','stack']],
    [{ base:1, tablet:3, desktop:2 }, ['stack','pair','pair']],
    [{ base:2, tablet:1, desktop:3 }, ['pair','stack','pair']],
  ] as const)('按发布网格为每个断点选择堆叠或并排 %j', async (columns, tracks) => {
    vi.spyOn(authSession, 'request').mockResolvedValue(Response.json({ ...model, columns }))
    const view = await open()
    const grid = view.get<HTMLElement>('.catalog-blocks').element
    for (const [index, breakpoint] of ['base','tablet','desktop'].entries()) {
      expect(grid.style.getPropertyValue('--catalog-' + breakpoint + '-tracks')).toBe('var(--catalog-' + tracks[index] + ')')
    }
    view.unmount()
  })
  it('只读成员可以看价格和上架状态，表单没有写入控件', async () => {
    vi.spyOn(authSession, 'request').mockResolvedValue(Response.json({ ...model, canEdit:false }))
    const view = await open()
    expect(view.get('[data-product-form]').text()).toContain('12.30')
    expect(view.find('[data-product-save]').exists()).toBe(false)
    expect(view.find('[data-product-price]').exists()).toBe(false)
    await view.get('[data-product-row="88"]').trigger('click')
    expect(view.get('[data-product-form]').text()).toContain('夜航版画')
    view.unmount()
  })
  it('精确提交整数字符串、动作与初始修订，提交成功更新选中行', async () => {
    const request = vi.spyOn(authSession, 'request').mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(Response.json({ ...row, priceCents:'900719925474099301', listed:false, revision:'20' }))
    const view = await open()
    await view.get('[data-product-price]').setValue('9007199254740993.01')
    await view.get('[data-product-listed]').trigger('click')
    await view.get('[data-product-form] form').trigger('submit')
    await flushPromises()
    const [path, init] = request.mock.calls[1]!
    expect(path).toBe('/api/manage/prints/products/87')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ actionId:model.actionId, expectedRevision:'19', priceCents:'900719925474099301', listed:false })
    expect(view.get('[data-product-table]').text()).toContain('9007199254740993.01')
    expect(view.get('[data-product-notice]').text()).toContain('已保存')
    view.unmount()
  })
  it('金额支持零价与 uint64 边界并拒绝多余小数、符号和指数', async () => {
    vi.spyOn(authSession, 'request').mockResolvedValue(Response.json(model))
    const view = await open()
    for (const amount of ['0','0.01','184467440737095516.15']) {
      await view.get('[data-product-price]').setValue(amount)
      expect(view.get('[data-product-save]').attributes('disabled')).toBeUndefined()
    }
    for (const amount of ['', '-2', '1e2', '2.111', '184467440737095516.16']) {
      await view.get('[data-product-price]').setValue(amount)
      expect(view.get('[data-product-price]').attributes('aria-invalid')).toBe('true')
      expect(view.get('[data-product-save]').attributes('disabled')).toBeDefined()
    }
    view.unmount()
  })
  it('冲突后保留输入与选中商品，重新读取成功才使用新修订', async () => {
    const request = vi.spyOn(authSession, 'request').mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(new Response(null, { status:409 })).mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(Response.json({ ...model, rows:[row,{ ...second,priceCents:'678',revision:'48' }] }))
    const view = await open()
    await view.get('[data-product-row="88"]').trigger('click')
    const price = () => view.get<HTMLInputElement>('[data-product-price]')
    await price().setValue('555')
    await view.get('[data-product-form] form').trigger('submit')
    await flushPromises()
    expect(price().element.value).toBe('555')
    expect(view.get('[data-product-save]').attributes('disabled')).toBeDefined()
    await view.get('[data-product-reload]').trigger('click')
    await flushPromises()
    expect(price().element.value).toBe('555')
    await view.get('[data-product-reload]').trigger('click')
    await flushPromises()
    expect(price().element.value).toBe('6.78')
    expect(view.get('[data-product-form]').text()).toContain('夜航版画')
    expect(request).toHaveBeenCalledTimes(4)
    view.unmount()
  })
  it('长清单按页选择商品，切换后保留各商品草稿', async () => {
    const rows = Array.from({length: 13}, (_, index) => ({...row, id:String(index+1), title:'版画' + (index+1)}))
    vi.spyOn(authSession, 'request').mockResolvedValue(Response.json({ ...model, rows }))
    const view = await open()
    await view.get('[data-product-price]').setValue('8.67')
    expect(view.find('[data-product-row="13"]').exists()).toBe(false)
    view.getComponent(NPagination).vm.$emit('update:page', 2)
    await flushPromises()
    await view.get('[data-product-row="13"]').trigger('click')
    expect(view.get('[data-product-form]').text()).toContain('版画13')
    view.getComponent(NPagination).vm.$emit('update:page', 1)
    await flushPromises()
    await view.get('[data-product-row="1"]').trigger('click')
    expect(view.get<HTMLInputElement>('[data-product-price]').element.value).toBe('8.67')
    view.unmount()
  })
  it('动作重新绑定后不沿用旧操作的修订及其他商品草稿', async () => {
    const request = vi.spyOn(authSession, 'request').mockResolvedValueOnce(Response.json(model))
      .mockResolvedValueOnce(new Response(null, {status:409}))
      .mockResolvedValueOnce(Response.json({...model, actionId:'new-action', rows:[{...row,revision:'500'}, second]}))
      .mockResolvedValueOnce(Response.json({...row,revision:'501',priceCents:'99'}))
    const view = await open()
    await view.get('[data-product-row="88"]').trigger('click')
    await view.get('[data-product-price]').setValue('200')
    await view.get('[data-product-row="87"]').trigger('click')
    await view.get('[data-product-price]').setValue('450')
    await view.get('[data-product-form] form').trigger('submit')
    await flushPromises()
    await view.get('[data-product-reload]').trigger('click')
    await flushPromises()
    await view.get('[data-product-row="88"]').trigger('click')
    expect(view.get<HTMLInputElement>('[data-product-price]').element.value).toBe('12.30')
    await view.get('[data-product-row="87"]').trigger('click')
    await view.get('[data-product-price]').setValue('0.99')
    await view.get('[data-product-form] form').trigger('submit')
    expect(JSON.parse(String(request.mock.calls[3]?.[1]?.body))).toMatchObject({actionId:'new-action',expectedRevision:'500'})
    await flushPromises()
    view.unmount()
  })
  it('清单仍有下一批时明确显示计数范围', async () => {
    const rows = Array.from({length:100}, (_, index) => ({...row,id:String(index+1)}))
    vi.spyOn(authSession, 'request').mockResolvedValue(Response.json({...model, rows, nextCursor:'100'}))
    const view = await open()
    expect(view.text()).toContain('已载入 100 件商品')
    view.unmount()
  })
  it('追加游标页、去重、显示后续商品并保留先前草稿', async () => {
    const rows = Array.from({length:100}, (_, i) => ({...row,id:String(i+1),title:'版画' + (i+1)}))
    const last = {...row,id:'101',title:'新清单商品'}
    const request = vi.spyOn(authSession,'request')
      .mockResolvedValueOnce(Response.json({...model,rows,nextCursor:'100'}))
      .mockResolvedValueOnce(Response.json({...model,rows:[rows[99],last]}))
      .mockResolvedValueOnce(new Response(null,{status:409}))
      .mockResolvedValueOnce(Response.json({...model,rows,nextCursor:'100'}))
      .mockResolvedValueOnce(Response.json({...model,rows:[rows[99],{...last,revision:'20',priceCents:'888'}]}))
    const view = await open()
    await view.get('[data-product-price]').setValue('7.77')
    await view.get('[data-product-more]').trigger('click')
    await flushPromises()
    expect(request.mock.calls[1][0]).toBe('/api/manage/prints/products?after=100')
    expect(view.get('[data-product-table]').text()).toContain('101 件')
    expect(view.find('[data-product-more]').exists()).toBe(false)
    await view.get('[data-product-row="101"]').trigger('click')
    await view.get('[data-product-price]').setValue('42')
    await view.get('[data-product-form] form').trigger('submit')
    await flushPromises()
    await view.get('[data-product-reload]').trigger('click')
    await flushPromises()
    expect(view.get('[data-product-form]').text()).toContain('新清单商品')
    expect(view.get<HTMLInputElement>('[data-product-price]').element.value).toBe('8.88')
    expect(view.get('[data-product-table]').text()).toContain('101 件')
    view.getComponent(NPagination).vm.$emit('update:page',1)
    await flushPromises()
    await view.get('[data-product-row="1"]').trigger('click')
    expect(view.get<HTMLInputElement>('[data-product-price]').element.value).toBe('7.77')
    view.unmount()
  })
  it('重新读取时商品被挤到下一批，仍保留原先的选中商品', async () => {
    const target = {...row,id:'101',title:'翻页后的商品'}
    vi.spyOn(authSession,'request').mockResolvedValueOnce(Response.json({...model,rows:[row],nextCursor:'87'}))
      .mockResolvedValueOnce(Response.json({...model,rows:[target]}))
      .mockResolvedValueOnce(new Response(null,{status:409}))
      .mockResolvedValueOnce(Response.json({...model,rows:[{...row,id:'1'}],nextCursor:'1'}))
      .mockResolvedValueOnce(Response.json({...model,rows:[row],nextCursor:'87'}))
      .mockResolvedValueOnce(Response.json({...model,rows:[{...target,priceCents:'321'}]}))
    const view = await open()
    await view.get('[data-product-more]').trigger('click')
    await flushPromises()
    await view.get('[data-product-row="101"]').trigger('click')
    await view.get('[data-product-price]').setValue('98')
    await view.get('[data-product-form] form').trigger('submit')
    await flushPromises()
    await view.get('[data-product-reload]').trigger('click')
    await flushPromises()
    expect(view.get('[data-product-form]').text()).toContain(target.title)
    expect(view.get<HTMLInputElement>('[data-product-price]').element.value).toBe('3.21')
    view.unmount()
  })
  it('追加时换版必须从新动作第一页重读', async () => {
    const request = vi.spyOn(authSession,'request')
      .mockResolvedValueOnce(Response.json({...model,nextCursor:'88'}))
      .mockResolvedValueOnce(Response.json({...model, actionId:'next', rows:[{...second,title:'旧游标片段'}]}))
      .mockResolvedValueOnce(Response.json({...model, actionId:'next', rows:[{...row,title:'新动作首行'}]}))
    const view = await open()
    await view.get('[data-product-more]').trigger('click')
    await flushPromises()
    expect(request.mock.calls.map(call => call[0])).toEqual(['/api/manage/prints/products','/api/manage/prints/products?after=88','/api/manage/prints/products'])
    expect(view.text()).toContain('新动作首行')
    expect(view.text()).not.toContain('旧游标片段')
    view.unmount()
  })
  it('换项目后丢弃旧游标请求的响应', async () => {
    let finish!: (response:Response) => void
    vi.spyOn(authSession,'request').mockResolvedValueOnce(Response.json({...model,nextCursor:'88'}))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(Response.json({...model, rows:[]}))
    const view = await open()
    await view.get('[data-product-more]').trigger('click')
    await view.setProps({documentId:'other'})
    await flushPromises()
    finish(Response.json({...model, rows:[second]}))
    await flushPromises()
    expect(view.text()).toContain('暂无商品')
    expect(view.text()).not.toContain(second.title)
    view.unmount()
  })
  it('表单独立发布时可用有名称的选择输入框切换记录', async () => {
    vi.spyOn(authSession, 'request').mockResolvedValue(Response.json({...model, layout:['business.edit-form']}))
    const view = await open()
    expect(view.find('input[aria-label="选择商品"]').exists()).toBe(true)
    view.unmount()
  })
  it('新项目不接收较晚返回的旧项目请求', async () => {
    let resolveOld!: (value: Response) => void
    vi.spyOn(authSession, 'request').mockImplementationOnce(() => new Promise(done => { resolveOld=done }))
      .mockResolvedValueOnce(Response.json({ ...model, name:'新图录', rows:[] }))
    const view = await open()
    await view.setProps({ documentId:'other' })
    await flushPromises()
    resolveOld(Response.json(model))
    await flushPromises()
    expect(view.text()).toContain('新图录')
    expect(view.text()).toContain('暂无商品')
    expect(view.text()).not.toContain(row.title)
    view.unmount()
  })
})
