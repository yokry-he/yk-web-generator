// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { samples } from '../../src/features/studio-v2/runtime/images'
import CanvasSurface from './CanvasSurface.vue'
import { assetUrl, nodeStyle } from './canvasStyle'
import ProposalPreview from './ProposalPreview.vue'
import { indexLayers } from './layerMove'
import { advancePreview, previewSteps } from './proposalPreview'
import type { DesignDoc, DesignNode, FlowStep } from './model'

enableAutoUnmount(afterEach)

function node(id: string, kind: DesignNode['kind'], patch: Partial<DesignNode> = {}): DesignNode {
  return { id, kind, text: id, children: [], style: {}, ...patch }
}

function sample() {
  const steps: FlowStep[] = [
    { action: 'notice', target: '错误分支', condition: { sectionId: 'inner', state: 'visible' } },
    { action: 'show', target: 'outer' },
    { action: 'toggle', target: 'inner' },
    { action: 'notice', target: '已折叠', condition: { sectionId: 'inner', state: 'hidden' } },
    { action: 'scroll', target: 'outer' },
    { action: 'navigate', target: 'next' },
    { action: 'hide', target: 'outer' },
  ]
  const button = node('go " now', 'button', { text: '详情', steps })
  const outer = node('outer', 'section', { hidden: true, children: [node('inner', 'section')] })
  const draft: DesignDoc = {
    schemaVersion: 2,
    breakpoints: { mobile: 800, tablet: 1200 },
    pages: [
      { id: 'home', name: '首页', nodes: [outer, button, node('外链', 'button', { href: 'https://example.org' })] },
      { id: 'next', name: '详情页', nodes: [node('下一页', 'heading')] },
    ],
  }
  const original = structuredClone(draft)
  original.pages[0].nodes[1] = node(button.id, 'button', { text: '原按钮' })
  return { draft, original, steps, button }
}

describe('提案试演', () => {
  it('只读最新的祖先显隐，按步定位，内部跳转保留提示并终止，未改动分支共享身份', () => {
    const { draft, steps, button } = sample()
    const snapshot = structuredClone(draft)
    const [home, next] = draft.pages
    const layers = indexLayers(home.nodes)
    const advance = (previous?: ReturnType<typeof advancePreview>) =>
      advancePreview(home, layers, draft.pages, steps, previous)
    let state = advance()
    expect(state.notices).toEqual([])
    expect(state.message).toContain('跳过')
    state = advance(state)
    expect(state.page.nodes[0].hidden).toBe(false)
    expect(state.page.nodes[1]).toBe(button)
    expect(state.page.nodes[0].children).toBe(home.nodes[0].children)
    state = advance(state)
    expect(state.page.nodes[0].hidden).toBe(false)
    expect(state.page.nodes[0].children[0].hidden).toBe(true)
    state = advance(state)
    expect(state.notices).toEqual(['已折叠'])
    state = advance(state)
    expect(state.focusId).toBe('outer')
    state = advance(state)
    expect(state.page).toBe(next)
    expect(state.notices).toEqual(['已折叠'])
    expect(state.done).toBe(true)
    expect(advance(state)).toBe(state)
    expect(draft).toEqual(snapshot)
  })

  it('表单只取成功流程，禁用按钮、外链与冲突配置不能执行，兼容旧开关', () => {
    const { button, steps } = sample()
    expect(previewSteps(node('表单', 'form', { steps }), 'desktop')).toEqual(steps)
    expect(previewSteps({ ...button, mobile: { buttonMode: 'disabled' } }, 'mobile')).toEqual([])
    expect(previewSteps({ ...button, href: '#next' }, 'desktop')).toEqual([])
    expect(previewSteps(node('链接', 'button', { href: 'https://example.org' }), 'desktop')).toEqual([])
    expect(previewSteps(node('开关', 'button', { toggleTarget: 'outer' }), 'tablet'))
      .toEqual([{ action: 'toggle', target: 'outer' }])
  })

  it('同一画布切换版本、断点和流程；重置与更换提案清除试演', async () => {
    const { original, draft, button } = sample()
    const props = {
      original, draft, pageId: 'home', ids: ['outer', button.id], device: 'tablet' as const,
      assets: {}, mode: 'flow' as const,
    }
    const wrapper = mount(ProposalPreview, { props, attachTo: document.body })
    const surface = () => wrapper.getComponent(CanvasSurface)
    const play = () => wrapper.get('.proposal-play').trigger('click')
    expect(wrapper.findAllComponents(CanvasSurface)).toHaveLength(1)
    expect(surface().props('device')).toBe('tablet')
    expect(wrapper.get('.proposal-paper').attributes('inert')).toBeDefined()
    expect(wrapper.find('a[href], .yk-canvas-link').exists()).toBe(false)
    const outer = wrapper.get<HTMLElement>('[data-node-id="outer"]').element
    // happy-dom 不做布局，只在 v-show 真正展开后返回可测量的矩形。
    vi.spyOn(outer, 'getClientRects').mockImplementation(() => Object.assign(
      outer.style.display === 'none' ? [] : [outer.getBoundingClientRect()], { item: () => null },
    ))
    await play()
    await play()
    await nextTick()
    expect(outer.hasAttribute('data-proposal-focus')).toBe(true)
    expect(surface().props('page').nodes[0].hidden).toBe(false)
    await wrapper.get('[aria-label="重置试演"]').trigger('click')
    expect(surface().props('page').nodes[0].hidden).toBe(true)
    await wrapper.get('[aria-label="手机预览"]').trigger('click')
    expect(surface().props('device')).toBe('mobile')
    await wrapper.getComponent({ name: 'RadioGroup' }).vm.$emit('update:value', 'original')
    await nextTick()
    expect(surface().text()).toContain('原按钮')
    expect(wrapper.find('.proposal-play').exists()).toBe(false)
    await wrapper.getComponent({ name: 'RadioGroup' }).vm.$emit('update:value', 'draft')
    await play()
    await play()
    await wrapper.setProps({ draft: sample().draft })
    expect(surface().props('page').nodes[0].hidden).toBe(true)
    expect(original).toEqual(sample().original)
    expect(draft).toEqual(sample().draft)
  })

  it('首屏封面保留可信内置背景，不能借内置键加载外站、同源接口或带参数的地址', async () => {
    const { original, draft } = sample()
    draft.pages[0].nodes = [node('首屏封面', 'section', { style: { backgroundImage: 'hero' } })]
    const forest = '/auth-brand/v1/login-forest-1024.webp'
    const wrapper = mount(ProposalPreview, {
      props: {
        original, draft, pageId: 'home', ids: ['首屏封面'], device: 'desktop',
        assets: { ...samples, forest }, mode: 'redesign',
      },
    })
    const surface = () => wrapper.getComponent(CanvasSurface)
    expect(surface().props('assets')).toEqual({ ...samples, forest })
    // happy-dom 不保留渐变叠加图片的复合背景，检查画布传入样式的值。
    const background = () => {
      const cover = surface().props('page').nodes[0]
      const url = assetUrl(surface().props('assets'), cover.style.backgroundImage)
      return nodeStyle(cover, cover.style, url).backgroundImage
    }
    expect(background()).toContain('hero.webp')
    for (const hero of ['https://example.org' + samples.hero, '/api/hero.webp', samples.hero + '?x=1']) {
      await wrapper.setProps({ assets: { hero } })
      expect(surface().props('assets')).toEqual({})
      expect(background() ?? '').not.toContain('url(')
    }
  })

  it('空页面、失效页面及重设计模式不暴露试演；不加载任意网络素材', async () => {
    const { original, draft } = sample()
    draft.pages[0].nodes.push(node('图片', 'image', { asset: 'remote' }))
    const request = vi.spyOn(window, 'fetch')
    const wrapper = mount(ProposalPreview, {
      props: {
        original, draft, pageId: 'home', ids: ['图片'], device: 'desktop',
        assets: { remote: '/api/example.png' }, mode: 'redesign',
      },
    })
    expect(wrapper.find('.proposal-play, img').exists()).toBe(false)
    expect(request).not.toHaveBeenCalled()
    request.mockRestore()
    await wrapper.setProps({ pageId: 'missing' })
    expect(wrapper.text()).toContain('页面不存在')
    await wrapper.setProps({ draft: { ...draft, pages: [{ id: 'missing', name: '空白', nodes: [] }] } })
    expect(wrapper.text()).toContain('暂无内容')
  })
})
