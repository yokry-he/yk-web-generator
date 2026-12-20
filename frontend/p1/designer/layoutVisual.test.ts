// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import LayoutControls from './LayoutControls.vue'
import { layoutWorkspaceKey } from './layoutWorkspace'
import { createHistory, makeNode } from './engine'
import { layoutConversion } from './layoutConversion'
import { directGrips, directPatch, projectGrip } from './transformDirect'

const box = { left: 0, top: 0, width: 500, height: 300 }

describe('布局直调', () => {
  it('可视面板收到完整布局样式，切换网格后按本端稀疏值调整列数', async () => {
    const section = makeNode('section')
    const wrapper = mount(LayoutControls, {
      props: { field: 'gap', values: section.style, local: { gap: 8 } },
      global: { provide: { [layoutWorkspaceKey]: { section: () => section, direct: ref(false) } } },
    })
    await import('./LayoutVisual.vue')
    await flushPromises()
    await wrapper.setProps({ values: { ...section.style, columns: 2 } })
    await wrapper.get('[aria-label="设为3列"]').trigger('click')
    expect(wrapper.emitted('change')).toEqual([[{ gap: 8, columns: 3 }]])
    wrapper.unmount()
  })

  it('四边向外增长，限幅、锁定、断点、自由和绝对定位遵守布局约束', () => {
    const el = document.createElement('div')
    const node = makeNode('text')
    node.style = { marginLeft: 10 }
    node.mobile = { width: 50 }
    const grips = directGrips(el, box, 0.75, node.kind, node.style)
    expect(grips.filter((g) => g.outside)).toHaveLength(4)
    for (const grip of grips.filter((g) => g.outside)) {
      expect(projectGrip(grip, 500 * grip.dx, 500 * grip.dy).value).toBe(320)
      expect(projectGrip(grip, -50 * grip.dx, -50 * grip.dy).value).toBe(0)
      expect(grips.every((g) => g === grip || Math.max(Math.abs(grip.x - g.x), Math.abs(grip.y - g.y)) * 0.75 >= 23)).toBe(true)
    }
    const left = grips.find((g) => g.field === 'marginLeft')!
    expect(directPatch(node, 'mobile', projectGrip(left, -12, 0))).toEqual({ mobile: { width: 50, marginLeft: 22 } })
    expect(directPatch({ ...node, locked: true }, 'mobile', projectGrip(left, -12, 0))).toBeNull()
    expect(directGrips(el, box, 1, node.kind, {}, false, true).some((g) => g.outside)).toBe(false)
    expect(directGrips(el, box, 1, node.kind, { position: 'absolute' }).some((g) => g.outside)).toBe(false)
  })

  it('网格间距按实测轨道，切自由后不显示旧间距手柄', () => {
    const el = document.createElement('div')
    el.style.cssText = 'display:grid;grid-template-columns:180px 240px;grid-template-rows:90px 110px;padding:20px;column-gap:40px;row-gap:20px'
    document.body.append(el)
    const style = { columns: 2, columnGap: 40, rowGap: 20 }
    const grips = directGrips(el, box, 1, 'section', style)
    expect(grips.find((g) => g.field === 'columnGap')?.x).toBe(220)
    expect(grips.find((g) => g.field === 'rowGap')?.y).toBe(120)
    expect(directGrips(el, box, 1, 'section', { ...style, freeLayout: true }).some((g) => g.field.endsWith('Gap'))).toBe(false)
    el.remove()
  })
})

function setup() {
  const parent = makeNode('section')
  parent.children = [makeNode('heading'), makeNode('text')]
  const el = document.createElement('div')
  el.dataset.nodeId = parent.id
  Object.defineProperty(el, 'offsetHeight', { value: 280 })
  parent.children.forEach((child, i) => {
    const target = document.createElement('div')
    target.dataset.nodeId = child.id
    Object.defineProperties(target, {
      offsetParent: { value: el }, offsetLeft: { value: i * 120 + 24 }, offsetTop: { value: 35 + i * 5 },
      offsetWidth: { value: 100 }, offsetHeight: { value: 50 },
    })
    el.append(target)
  })
  return { parent, el }
}

describe('保位转换', () => {
  it('实测坐标、宽度和容器高度作为同一次撤销，跳过锁定项和无效选区', () => {
    const { parent, el } = setup()
    parent.children[0].locked = true
    const doc = { schemaVersion: 2 as const, pages: [{ id: 'home', name: '首页', nodes: [parent] }] }
    const history = createHistory(doc)
    history.dispatch('home', layoutConversion(parent, 'mobile', el)!)
    const next = history.doc.pages[0].nodes[0]
    expect(next.mobile).toEqual({ freeLayout: true, minHeight: 280 })
    expect(next.children[0]).toEqual(parent.children[0])
    expect(next.children[1].mobile).toEqual({ freeX: 144, freeY: 40, widthMode: 'fixed', widthPx: 100 })
    expect(next.children[1].style).toEqual(parent.children[1].style)
    history.undo()
    expect(history.doc).toBe(doc)
    el.firstElementChild?.remove()
    expect(layoutConversion(parent, 'mobile', el)).toBeUndefined()
  })

  it('自由转单行提取间距和不齐的上外距，原网格不重排', () => {
    const { parent, el } = setup()
    parent.tablet = { freeLayout: true }
    el.dataset.flow = 'free'
    expect(layoutConversion(parent, 'tablet', el)).toMatchObject({ commands: [
      { id: parent.children[1].id, patch: { tablet: { marginTop: 5 } } },
      { id: parent.id, patch: { tablet: { freeLayout: false, direction: 'row', columnGap: 20, paddingTop: 35 } } },
    ] })
    parent.tablet.columns = 2
    expect(layoutConversion(parent, 'tablet', el)).toMatchObject({ commands: [
      { id: parent.id, patch: { tablet: { freeLayout: false, columns: 2 } } },
    ] })
  })
})
