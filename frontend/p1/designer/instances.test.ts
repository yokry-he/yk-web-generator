// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { applyCommand, makeNode } from './engine'
import { bindingCounts } from './bindings'
import CanvasSurface from './CanvasSurface.vue'
import { deviceStyle, nodeStyle } from './canvasStyle'
import { instanceContent, instanceLayout, makeInstance, resolveInstance, sourcesFor } from './instances'
import type { DesignDoc, DesignNode } from './model'

enableAutoUnmount(afterEach)

describe('实例与源图层', () => {
  it('仅在外层平铺布局相同时复用上次结果，不改写旧布局', () => {
    const source = { ...makeNode('button'), style: { width: 80 }, mobile: { width: 60, grow: 1 } }
    const node = { ...makeInstance(source), style: { width: 50 }, mobile: { grow: 0 } }
    const previous = Object.freeze(instanceLayout(node, source, 'mobile'))
    expect(previous).toEqual({ width: 50, grow: 0 })
    const changed = { ...source, mobile: { width: 90, radius: 8 } }
    expect(instanceLayout(node, changed, 'mobile', previous)).toBe(previous)
    const wider = instanceLayout({ ...node, style: {} }, changed, 'mobile', previous)
    expect(wider).toEqual({ width: 90, grow: 0 })
    const desktop = instanceLayout(node, source, 'desktop', previous)
    expect(desktop).toEqual({ width: 50 })
    expect(instanceLayout(node, source, 'mobile', desktop)).toEqual(previous)
    expect(previous).toEqual({ width: 50, grow: 0 })
    expect(instanceLayout(node, undefined, 'desktop', desktop)).toBe(desktop)
  })

  it('引擎重建整组变体时，只更新实际外观变化的实例画布', async () => {
    const a = { id: 'a', name: '常规', style: { radius: 6 } }
    const b = { id: 'b', name: '强调', style: { radius: 12 } }
    const source = { ...makeNode('button'), reusable: true, variants: [a, b] }
    const first = { ...makeInstance(source), variantId: a.id }
    const second = { ...makeInstance(source), variantId: b.id }
    const local = { ...makeInstance(source), variantId: b.id, style: { radius: 0 } }
    const page = { id: 'work', name: '案例', nodes: [first, second, local, makeInstance(source)] }
    let doc: DesignDoc = { schemaVersion: 2, pages: [page, { id: 'home', name: '首页', nodes: [source] }] }
    const view = mount(CanvasSurface, {
      props: { page, sources: sourcesFor(doc), assets: {}, device: 'desktop', preview: false, selectedId: null },
    })
    const pages = () => view.findAllComponents(CanvasSurface).map((surface) => surface.props('page'))
    async function edit(variants: typeof source.variants) {
      doc = applyCommand(doc, 'home', { type: 'patch', id: source.id, patch: { variants } })
      await view.setProps({ sources: sourcesFor(doc) })
    }
    const before = pages()
    expect(before).toHaveLength(4)
    await edit([a, { ...b, name: '主操作' }])
    expect(sourcesFor(doc).get(source.id)?.variants?.[0].style).not.toBe(a.style)
    pages().forEach((item, i) => expect(item).toBe(before[i]))
    await edit([{ ...b, style: { radius: 18 } }, a])
    const after = pages()
    for (const i of [0, 2, 3]) expect(after[i]).toBe(before[i])
    expect(after[1].nodes[0].style.radius).toBe(18)
    expect(before[1].nodes[0].style.radius).toBe(12)
    await view.setProps({ page: { ...page, nodes: [first, second, { ...local, style: {} }] } })
    expect(pages()[2].nodes[0].style.radius).toBe(18)
    expect(before[2].nodes[0].style.radius).toBe(0)
  })

  it('复用内层画布时保留断点、子层显隐与本地覆盖的更新', async () => {
    const title = makeNode('heading')
    const group = { ...makeNode('section'), children: [title], hidden: true }
    const variant = { id: 'a', name: '常规', style: { radius: 6 } }
    const source = {
      ...makeNode('section'),
      reusable: true,
      children: [group],
      variants: [variant],
      style: { width: 80 },
      mobile: { radius: 8, padding: 12 },
    }
    const instance = {
      ...makeInstance(source),
      variantId: variant.id,
      textOverrides: [{ id: title.id, text: '本地' }],
    }
    const page = { id: 'work', name: '案例', nodes: [instance] }
    const sources = (node: DesignNode) => new Map([[node.id, node]])
    const view = mount(CanvasSurface, {
      attachTo: document.body,
      props: { page, sources: sources(source), assets: {}, device: 'mobile', preview: true, selectedId: null },
    })
    const inner = () => view.findAllComponents(CanvasSurface)[0].props('page')
    const heading = () => view.get('.yk-canvas-heading')
    const before = inner()
    expect(heading().isVisible()).toBe(false)
    const changed = { ...source, style: { width: 60 }, mobile: { radius: 10, padding: 12 } }
    await view.setProps({ sources: sources(changed) })
    expect(inner()).toBe(before)
    const visible = { ...changed, children: [{ ...group, hidden: false }] }
    await view.setProps({ sources: sources(visible) })
    expect(heading().isVisible()).toBe(true)
    expect(heading().text()).toBe('本地')
    await view.setProps({ page: { ...page, nodes: [{ ...instance, variantId: '', textOverrides: [] }] } })
    expect(heading().text()).toBe(title.text)
    expect(deviceStyle(inner().nodes[0], 'mobile').radius).toBe(10)
    expect(before.nodes[0].children[0].hidden).toBe(true)
    expect(before.nodes[0].children[0].children[0].text).toBe('本地')
    expect(deviceStyle(before.nodes[0], 'mobile').radius).toBe(6)
  })

  it('按稳定 ID 覆盖子层，换序及改名不会串层，引用统计包括局部文案', () => {
    const first = { ...makeNode('heading'), text: '{{brand}}' }
    const other = makeNode('text')
    const source = { ...makeNode('section'), reusable: true, children: [first, other] }
    const nested = { ...makeInstance(source), textOverrides: [{ id: first.id, text: '{{topic}} / {{topic}}' }] }
    const linked = { ...makeInstance(first), customText: '{{tag}}' }
    const reordered = { ...source, children: [other, { ...first, name: '改名' }] }
    const root = resolveInstance(nested, reordered)
    expect(root.children[1].text).toBe('{{topic}} / {{topic}}')
    expect(root.children[0]).toBe(other)
    expect(reordered.children[1].text).toBe('{{brand}}')
    const refs = bindingCounts({
      schemaVersion: 2,
      pages: [{ id: 'home', name: '首页', nodes: [source, linked, nested] }],
    })
    expect(Object.fromEntries(refs)).toEqual({ brand: 1, topic: 2, tag: 1 })
  })
  it('本地覆盖源断点，未覆盖值继续跟随源，内外布局不会重复缩放', () => {
    const source: DesignNode = {
      ...makeNode('heading'),
      reusable: true,
      locked: true,
      name: '主标题',
      text: '源文案',
      style: { width: 80, fontSize: 36 },
      tablet: { width: 60, fontSize: 28 },
      mobile: { width: 90, fontSize: 16, color: '#345678' },
    }
    const node = { ...makeInstance(source), customText: '节日特刊', style: { width: 50 }, tablet: { width: 75 } }
    const resolved = resolveInstance(node, source)
    expect(resolved.text).toBe('节日特刊')
    expect(resolved.reusable).toBeUndefined()
    expect(resolved.locked).toBeUndefined()
    expect(resolved.tablet).toEqual({ width: 75, fontSize: 28 })
    expect(resolved.mobile).toEqual({ fontSize: 16, color: '#345678' })
    const inner = instanceContent(node, source)
    for (const device of ['mobile', 'tablet', 'desktop'] as const) {
      const outside = instanceLayout(node, source, device)
      const inside = deviceStyle(inner, device)
      expect(inside.width).toBeUndefined()
      expect({ ...outside, ...inside }).toEqual(deviceStyle(resolved, device))
    }
    expect(resolveInstance({ ...node, customText: '' }, source).text).toBe('源文案')
    expect(source.mobile?.width).toBe(90)
    expect(source.style.width).toBe(80)
  })
  it('预览中的关联实例各自执行流程，重进预览复位，编辑态只选中外层', async () => {
    const detail = { ...makeNode('section'), hidden: true }
    const button: DesignNode = {
      ...makeNode('button'),
      href: '',
      steps: [{ action: 'toggle', target: detail.id }],
    }
    const jump: DesignNode = { ...makeNode('button'), href: '', steps: [{ action: 'navigate', target: 'home' }] }
    const source = { ...makeNode('section'), reusable: true, children: [button, jump, detail] }
    const a = makeInstance(source)
    const b = makeInstance(source)
    const page = { id: 'work', name: '案例', nodes: [a, b] }
    const sources = sourcesFor({ schemaVersion: 2, pages: [page, { id: 'home', name: '首页', nodes: [source] }] })
    const view = mount(CanvasSurface, {
      attachTo: document.body,
      props: { page, sources, assets: {}, device: 'desktop', preview: false, selectedId: null },
    })
    expect(view.findAll('.yk-instance-scope[inert]')).toHaveLength(2)
    await view.get('.yk-canvas-instance').trigger('click')
    expect(view.emitted('select')?.[0][0]).toBe(a.id)
    await view.setProps({ preview: true })
    const details = () => view.findAll('.yk-instance-surface .yk-canvas-section > .yk-canvas-section')
    const visible = () => details().map((d) => d.isVisible())
    expect(visible()).toEqual([false, false])
    expect(details()[0].attributes('id')).not.toBe(details()[1].attributes('id'))
    await view.get('.yk-canvas-link').trigger('click')
    await nextTick()
    expect(visible()).toEqual([true, false])
    await view.findAll('.yk-canvas-link')[1].trigger('click')
    await nextTick()
    expect(view.emitted('navigate')).toEqual([['home']])
    await view.setProps({ preview: false })
    await view.setProps({ preview: true })
    expect(visible()).toEqual([false, false])
  })
  it('网格与弹性布局、各边内距和绝对定位宽度约束', () => {
    const node = makeNode('section')
    const style = {
      gap: 14,
      rowGap: 0,
      padding: 24,
      paddingLeft: 0,
      paddingRight: 6,
      wrap: true,
      maxWidth: 560,
      self: 'end',
      grow: 2,
      zIndex: 3,
    } as const
    expect(nodeStyle(node, style)).toMatchObject({
      padding: '24px 6px 24px 0px',
      rowGap: '0px',
      columnGap: '14px',
      flexWrap: 'wrap',
      alignSelf: 'end',
      flexGrow: 2,
      zIndex: 3,
    })
    const grid = nodeStyle(node, { ...style, columns: 3, position: 'absolute', x: 10 })
    expect(grid.maxWidth).toBe('min(90%, 560px)')
    expect(grid.flexWrap).toBeUndefined()
    expect(nodeStyle(node, { maxWidth: 0 }).maxWidth).toBeUndefined()
  })
})
