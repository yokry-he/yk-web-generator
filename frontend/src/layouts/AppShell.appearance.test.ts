// @vitest-environment happy-dom
import { defineComponent, reactive, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import AppShell from './AppShell.vue'
import { appRouteMeta, routePathForView } from '../router/routes'
import { createWorkspaceShell } from '../features/workspace/shell'
import type { RouteLocationNormalizedLoaded } from 'vue-router'

const { context } = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('../features/workspace/workspaceContext', () => ({useWorkspaceContext: context}))

const Drawer = defineComponent({
  props: ['show', 'value'], emits: ['update', 'apply', 'cancel', 'reset'],
  template: '<div v-if="show"><button id="preview" @click="$emit(\'update\', {style:\'mint\',layout:\'top\',density:\'compact\'})">preview</button><button id="cancel" @click="$emit(\'cancel\')">cancel</button></div>',
})
function render() {
  return mount(AppShell, {
    slots: {default: '<input id="draft" />'},
    global: {plugins:[i18n], stubs: {
      AppearanceDrawer: Drawer,
      RouterLink: {props:['to'], template:'<a :href="to"><slot/></a>'},
    }},
  })
}

describe('工作台框架切换', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({
      media:q, matches:q.includes('min-width'), addEventListener:vi.fn(),removeEventListener:vi.fn(),
    }) as unknown as MediaQueryList)
    const route = reactive({name:'projects', fullPath:'/projects',meta:{}}) as RouteLocationNormalizedLoaded
    const shell = createWorkspaceShell({route, activeLanguage:ref('zh-CN'), liveMessage:ref(''), t:k=>k, lc:(_,v)=>v})
    context.mockReturnValue({...shell, route, routePathForView, activeLanguage:ref('zh-CN'), languages:[],
      liveMessage:ref(''), t:(key:string)=>key, lc:(_:string,v:string)=>v})
  })

  it('预览及取消不会重建输入区，顶栏分区与侧栏使用同一组真实路由', async () => {
    const w = render()
    const input = w.get<HTMLInputElement>('#draft')
    await input.setValue('未保存的项目名')
    const main = w.get('main').element
    main.scrollTop = 350
    expect(w.get('.studio-shell').attributes('data-style')).toBe('paper')
    await w.get('.appearance-launcher').trigger('click')
    await w.get('#preview').trigger('click')
    await flushPromises()
    expect(w.get('.studio-shell').attributes('data-layout')).toBe('top')
    expect(w.get('.studio-shell').attributes('data-density')).toBe('compact')
    expect(w.find('.section-pages').exists()).toBe(false)
    const triggers = w.findAll('.section-nav button')
    const sections = [...new Set(appRouteMeta.map(item => item.sectionKey))]
    expect(triggers).toHaveLength(sections.length)
    expect(w.findAll('.section-page-link')).toHaveLength(0)
    for (const [i, group] of sections.entries()) {
      await triggers[i]!.trigger('click')
      expect(triggers[i]!.attributes('aria-expanded')).toBe('true')
      expect(w.findAll('.section-nav [aria-expanded="true"]')).toHaveLength(1)
      expect(w.findAll('.section-page-link').map(x=>x.attributes('href')))
        .toEqual(appRouteMeta.filter(item => item.sectionKey === group).map(item => routePathForView(item.id)))
    }
    await triggers.at(-1)!.trigger('keydown', { key: 'Escape' })
    expect(w.findAll('.section-page-link')).toHaveLength(0)
    expect(w.get('#draft').element).toBe(input.element)
    // 新布局变矮时浏览器会夹紧可滚动的距离。
    main.scrollTop = 80
    await w.get('#cancel').trigger('click')
    await flushPromises()
    expect(w.get('.studio-shell').attributes('data-layout')).toBe('sidebar')
    expect(input.element.value).toBe('未保存的项目名')
    expect(main.scrollTop).toBe(350)
    w.unmount()
  })

  it('路由变化关闭预览，不向新页面写入旧页面的滚动快照', async () => {
    const w = render()
    const main = w.get('main').element
    main.scrollTop = 775
    await w.get('.appearance-launcher').trigger('click')
    await w.get('#preview').trigger('click')
    context().route.fullPath = '/generator'
    main.scrollTop = 0
    await flushPromises()
    expect(w.find('#cancel').exists()).toBe(false)
    expect(w.get('.studio-shell').attributes('data-layout')).toBe('sidebar')
    expect(main.scrollTop).toBe(0)
    w.unmount()
  })
})
