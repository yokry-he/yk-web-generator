// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import ArrangePanel from './ArrangePanel.vue'
import { arrange, type ArrangeAction, type ArrangeProps } from './arrange'
import { createHistory } from './engine'
import type { DesignNode } from './model'

enableAutoUnmount(afterEach)
afterEach(() => document.body.replaceChildren())

function setup(zoom = 100) {
  const viewport = document.createElement('div')
  const sheet = document.createElement('div')
  const parent = document.createElement('div')
  document.body.append(viewport)
  viewport.append(sheet)
  sheet.append(parent)
  sheet.className = 'design-sheet'
  parent.className = 'yk-canvas-section'
  parent.style.cssText = 'border: 2px solid; padding: 16px'
  parent.dataset.columns = '3'
  const scale = zoom / 100
  const rect = (x: number, y: number, w: number, h: number) =>
    new DOMRect(36 + x * scale, -90 + y * scale, w * scale, h * scale)
  sheet.getBoundingClientRect = () => rect(0, 0, 600, 500)
  parent.getBoundingClientRect = () => rect(18, 38, 404, 304)
  const boxes = [
    { x: 40, y: 20, width: 80, height: 40 },
    { x: 136, y: 80, width: 100, height: 60 },
    { x: 280, y: 200, width: 40, height: 20 },
  ]
  const nodes: DesignNode[] = boxes.map(({ x, y, width }, i) => ({
    id: ['图层 "A"]', 'b', 'c'][i],
    kind: 'text',
    text: '',
    children: [],
    style: { position: 'absolute', x: x / 4, y, width: width / 4 },
  }))
  const layers = nodes.map((node, i) => {
    const el = document.createElement('div')
    el.dataset.nodeId = node.id
    el.className = 'yk-canvas-node ' + (i ? 'yk-canvas-additional' : 'yk-canvas-selected')
    el.getBoundingClientRect = () => {
      const { x, y, width, height } = boxes[i]
      return rect(x + 20, y + 40, width, height)
    }
    parent.append(el)
    return el
  })
  const sources = new Map<string, DesignNode>()
  const props: ArrangeProps = { nodes, viewport, zoom, device: 'tablet', locked: false, sources }
  return { props, nodes, boxes, layers, sources, parent }
}

describe('多选排列', () => {
  it.each([50, 75, 100, 125, 150])('缩放 %i：六向对齐基于选区外框，绝对定位以父级内边距盒为准', (zoom) => {
    const { props, nodes } = setup(zoom)
    const original = structuredClone(nodes)
    const cases: [ArrangeAction, 'x' | 'y', number[]][] = [
      ['left', 'x', [10, 10, 10]],
      ['center', 'x', [35, 32.5, 40]],
      ['right', 'x', [60, 55, 70]],
      ['top', 'y', [20, 20, 20]],
      ['middle', 'y', [100, 90, 110]],
      ['bottom', 'y', [180, 160, 200]],
    ]
    for (const [action, field, values] of cases) {
      const commands = nodes.flatMap((node, i) =>
        node.style[field] === values[i]
          ? []
          : [{ type: 'patch', id: node.id, patch: { tablet: { [field]: values[i] } } }],
      )
      expect(arrange(props, action)).toEqual({ type: 'batch', commands })
    }
    expect(nodes).toEqual(original)
  })

  it('按空间顺序均分边缘间隙，保留首尾和文档顺序；已有相等间距不产生历史', () => {
    const { props, nodes, boxes } = setup(75)
    nodes[1].mobile = { padding: 8, buttonMode: 'toggle' }
    props.device = 'mobile'
    props.nodes = [nodes[1], nodes[2], nodes[0]]
    for (const [action, change] of [
      ['horizontal', { x: 37.5 }],
      ['vertical', { y: 100 }],
    ] as const) {
      expect(arrange(props, action)).toEqual({
        type: 'batch',
        commands: [{ type: 'patch', id: 'b', patch: { mobile: { ...nodes[1].mobile, ...change } } }],
      })
    }
    expect(props.nodes[0]).toBe(nodes[1])
    boxes[1].x = 150
    expect(arrange(props, 'horizontal')).toMatch(/已/)
  })

  it('同宽取最宽的实测值，保留其他字段，不绕过最大宽度或父级右边界', () => {
    const { props, boxes, nodes } = setup(125)
    props.device = 'desktop'
    nodes[1].style.width = 60
    nodes[1].style.maxWidth = 100
    expect(arrange(props, 'width')).toEqual({
      type: 'batch',
      commands: [nodes[0], nodes[2]].map(({ id, style }) => ({
        type: 'patch',
        id,
        patch: { style: { ...style, width: 25 } },
      })),
    })
    nodes[2].style.maxWidth = 80
    expect(arrange(props, 'width')).toMatch(/最大宽度/)
    nodes[2].style.maxWidth = 0
    boxes[2].x = 340
    expect(arrange(props, 'width')).toMatch(/空间|边界/)
  })

  it.each([60, undefined])('右侧剩余空间压缩了宽度 %s，居中移开后保持实测宽度', (width) => {
    const { props, boxes, nodes } = setup()
    props.nodes = nodes.slice(0, 2)
    boxes[1].x = 320
    boxes[1].width = 80
    nodes[1].style = { position: 'absolute', x: 80, width }
    expect(arrange(props, 'center')).toEqual({
      type: 'batch',
      commands: [
        { type: 'patch', id: nodes[0].id, patch: { tablet: { x: 45 } } },
        { type: 'patch', id: 'b', patch: { tablet: { x: 45, width: 20 } } },
      ],
    })
    nodes[1].style.maxWidth = 80
    expect(arrange(props, 'center')).toEqual({
      type: 'batch',
      commands: nodes.slice(0, 2).map(({ id }) => ({ type: 'patch', id, patch: { tablet: { x: 45 } } })),
    })
  })

  it('右边界采用向内取整；无法用百分比表示的尺寸不会产生越界命令', () => {
    const { props, boxes, nodes } = setup()
    boxes[0].width = 80.001
    boxes[2].x = 360
    expect(arrange(props, 'right')).toMatchObject({
      type: 'batch',
      commands: [{ patch: { tablet: { x: 79.999 } } }, { patch: { tablet: { x: 75 } } }],
    })
    boxes[2].width = 2
    boxes[2].x = 398
    nodes[2].style.x = 99.5
    expect(arrange(props, 'center')).toMatch(/1%/)
    boxes[0].width = boxes[1].width = 3
    expect(arrange(props, 'width')).toMatch(/1%/)
  })

  it('按实例外层的有效定位写本地补丁，不读取其实例内同 ID 的投影', () => {
    const { props, nodes, layers, sources, parent } = setup()
    const source: DesignNode = { ...nodes[1], id: 'source', style: {}, tablet: nodes[1].style }
    sources.set(source.id, source)
    nodes[1] = { ...nodes[1], kind: 'instance', sourceId: source.id, style: {}, tablet: { zIndex: 4 } }
    const scope = document.createElement('div')
    scope.className = 'yk-instance-scope'
    scope.append(layers[2].cloneNode())
    parent.prepend(scope)
    expect(arrange(props, 'horizontal')).toEqual({
      type: 'batch',
      commands: [{ type: 'patch', id: 'b', patch: { tablet: { zIndex: 4, x: 37.5 } } }],
    })
    expect(source.tablet?.x).toBe(34)
    nodes[1].style.position = 'flow'
    expect(arrange(props, 'left')).toMatch(/绝对定位/)
    sources.clear()
    expect(arrange(props, 'left')).toMatch(/源组件/)
  })

  it('任意图层或父级锁定、编辑中、测量失败或不再同级，都不返回部分命令', () => {
    const { props, nodes, layers, parent, boxes } = setup()
    expect(arrange({ ...props, locked: true }, 'left')).toMatch(/锁定/)
    nodes[2].locked = true
    expect(arrange(props, 'left')).toMatch(/锁定/)
    nodes[2].locked = false
    parent.dataset.locked = 'true'
    expect(arrange(props, 'left')).toMatch(/锁定/)
    delete parent.dataset.locked
    layers[2].classList.add('yk-canvas-editing')
    expect(arrange(props, 'left')).toMatch(/编辑/)
    layers[2].classList.remove('yk-canvas-editing')
    for (const zoom of [0, -1, NaN, Infinity]) expect(typeof arrange({ ...props, zoom }, 'left')).toBe('string')
    for (const width of [0, NaN, Infinity]) {
      boxes[2].width = width
      expect(typeof arrange(props, 'left')).toBe('string')
    }
    boxes[2].width = 40
    layers[1].append(layers[2])
    expect(arrange(props, 'left')).toMatch(/同一父级/)
    layers[2].remove()
    expect(typeof arrange(props, 'left')).toBe('string')
    expect(typeof arrange({ ...props, nodes: [nodes[0], nodes[0]] }, 'left')).toBe('string')
  })

  it('不足三项、间距不足、几何超界时拒绝分布；对齐不会把图层移出父级或模型范围', () => {
    const { props, nodes, boxes, parent } = setup()
    expect(arrange({ ...props, nodes: nodes.slice(0, 2) }, 'horizontal')).toMatch(/3/)
    boxes[2].x = 160
    expect(arrange(props, 'horizontal')).toMatch(/空间/)
    boxes[2].y = 290
    expect(typeof arrange(props, 'vertical')).toBe('string')
    expect(arrange(props, 'bottom')).toMatchObject({
      type: 'batch',
      commands: [260, 240, 280].map((y) => ({ patch: { tablet: { y } } })),
    })
    parent.getBoundingClientRect = () => new DOMRect(54, -52, 404, 4004)
    boxes[2].y = 3200
    boxes[2].height = 100
    expect(arrange(props, 'bottom')).toMatchObject({
      type: 'batch',
      commands: [3200, 3180, 3140].map((y) => ({ patch: { tablet: { y } } })),
    })
  })

  it('实例与源一起选中时，源的移动不能带走本应固定的实例', () => {
    const { props, nodes, boxes, sources } = setup()
    nodes[0] = { ...nodes[0], kind: 'instance', sourceId: 'b', style: { width: 20 } }
    nodes[1].reusable = true
    nodes[1].style.x = 10
    boxes[1].x = 40
    sources.set('b', nodes[1])
    expect(arrange(props, 'horizontal')).toEqual({
      type: 'batch',
      commands: [
        { type: 'patch', id: nodes[0].id, patch: { tablet: { x: 10 } } },
        { type: 'patch', id: 'b', patch: { tablet: { x: 37.5 } } },
      ],
    })
    expect(arrange(props, 'left')).toEqual({
      type: 'batch',
      commands: [{ type: 'patch', id: 'c', patch: { tablet: { x: 10 } } }],
    })
  })
})

function setupFree(zoom = 100) {
  const scenario = setup(zoom)
  const { nodes, boxes, props, parent } = scenario
  props.free = true
  parent.dataset.flow = 'free'
  nodes.forEach((node, i) => {
    node.style = { ...node.style, position: i === 0 ? 'flow' : 'absolute', freeX: boxes[i].x, freeY: boxes[i].y }
    node.tablet = { zIndex: i }
    node.mobile = { freeX: 7, freeY: 8 }
  })
  return scenario
}

describe('自由布局与响应式排列', () => {
  it.each([50, 125, 200])('缩放 %i：六向对齐、等距仅写本端自由坐标，一次撤销', (zoom) => {
    const { props, nodes } = setupFree(zoom)
    const doc = {
      schemaVersion: 2 as const,
      pages: [{ id: 'home', name: '首页', nodes: [
        { id: 'parent', kind: 'section' as const, children: nodes, text: '', style: { freeLayout: true } },
      ] }],
    }
    const history = createHistory(doc)
    const actions: [ArrangeAction, 'freeX' | 'freeY', number[]][] = [
      ['left', 'freeX', [40, 40, 40]], ['center', 'freeX', [140, 130, 160]], ['right', 'freeX', [240, 220, 280]],
      ['top', 'freeY', [20, 20, 20]], ['middle', 'freeY', [100, 90, 110]], ['bottom', 'freeY', [180, 160, 200]],
      ['horizontal', 'freeX', [40, 150, 280]], ['vertical', 'freeY', [20, 100, 200]],
    ]
    for (const [action, axis, values] of actions) {
      const command = arrange(props, action)
      if (typeof command === 'string') throw new Error(command)
      history.dispatch('home', command)
      const children = history.doc.pages[0].nodes[0].children
      expect(children).toEqual(nodes.map((node, i) =>
        node.style[axis] === values[i] ? node : { ...node, tablet: { ...node.tablet, [axis]: values[i] } },
      ))
      history.undo()
      expect(history.doc).toBe(doc)
    }
  })

  it.each([false, true])('同宽按当前模式分别写百分比和固定值，保留原百分比及未变项 (free=%s)', (free) => {
    const { props, nodes } = free ? setupFree() : setup()
    nodes[0].style.widthMode = 'fixed'
    nodes[0].style.widthPx = 80
    nodes[1].style.widthMode = 'hug'
    nodes[2].style.widthMode = 'percent'
    expect(arrange(props, 'width')).toEqual({
      type: 'batch', commands: [
        { type: 'patch', id: nodes[0].id, patch: { tablet: { ...nodes[0].tablet, widthPx: 100 } } },
        { type: 'patch', id: nodes[2].id, patch: { tablet: { ...nodes[2].tablet, width: 25 } } },
      ],
    })
    nodes[0].style.widthMode = 'hug'
    nodes[2].style.widthMode = 'fill'
    nodes[2].style.maxWidth = 99
    expect(arrange(props, 'width')).toMatch(/最大宽度/)
    nodes[2].style.maxWidth = 100
    expect(arrange(props, 'width')).toEqual({
      type: 'batch', commands: [nodes[0], nodes[2]].map(({ id, tablet }) => ({
        type: 'patch', id, patch: { tablet: { ...tablet, widthMode: 'fixed', widthPx: 100 } },
      })),
    })
  })

  it('纯像素宽度不受百分比最小值限制，跨模式无法表示则整批拒绝', () => {
    const { props, nodes, boxes } = setupFree()
    nodes.forEach((node, i) => {
      boxes[i].width = i + 1
      Object.assign(node.style, { widthMode: 'fixed', widthPx: i + 1 })
    })
    expect(arrange(props, 'width')).toMatchObject({
      commands: [{ patch: { tablet: { widthPx: 3 } } }, { patch: { tablet: { widthPx: 3 } } }],
    })
    nodes[0].style.widthMode = 'percent'
    expect(arrange(props, 'width')).toMatch(/1%/)
  })

  it('贴边填充、固定宽度移开时不膨胀；自由对齐遵守 32px 可见范围', () => {
    const { props, nodes, boxes } = setupFree()
    Object.assign(boxes[2], { x: 368, width: 32 })
    Object.assign(nodes[2].style, { freeX: 368, widthMode: 'fill', width: 5 })
    expect(arrange(props, 'left')).toMatchObject({
      commands: [{ id: 'b' }, { id: 'c', patch: { tablet: { freeX: 40, widthMode: 'fixed', widthPx: 32 } } }],
    })
    Object.assign(nodes[2].style, { widthMode: 'fixed', widthPx: 200 })
    expect(arrange(props, 'left')).toMatchObject({
      commands: [{ id: 'b' }, { id: 'c', patch: { tablet: { freeX: 40, widthPx: 32 } } }],
    })
    Object.assign(boxes[0], { width: 12 })
    expect(arrange(props, 'right')).toMatchObject({
      commands: [368, 280, 348].map((freeX) => ({ patch: { tablet: { freeX } } })),
    })
  })

  it('纵向填充项移动后保持实测高度，已对齐时不改变模式', () => {
    const { props, nodes, boxes } = setupFree()
    nodes[2].style.heightMode = 'fill'
    boxes[2].height = 100
    expect(arrange(props, 'top')).toMatchObject({
      commands: [
        { id: 'b', patch: { tablet: { freeY: 20 } } },
        { id: 'c', patch: { tablet: { freeY: 20, heightMode: 'fixed', heightPx: 100 } } },
      ],
    })
    const bottom = arrange(props, 'bottom')
    expect(bottom).toMatchObject({ commands: [{ id: nodes[0].id }, { id: 'b' }] })
    expect(nodes[2].style.heightMode).toBe('fill')
  })

  it('源和实例同选时保留各自默认纵坐标，继承的新宽度不重复写入', () => {
    const { props, nodes, boxes, sources } = setupFree()
    nodes[0] = { ...nodes[0], kind: 'instance', sourceId: 'b', style: {} }
    Object.assign(nodes[1].style, { widthMode: 'hug' })
    delete nodes[1].style.freeY
    nodes[1].reusable = true
    sources.set('b', nodes[1])
    Object.assign(boxes[0], { x: 136, y: 0, width: 80 })
    Object.assign(boxes[1], { y: 64, width: 60 })
    expect(arrange(props, 'vertical')).toMatchObject({
      commands: [
        { id: nodes[0].id, patch: { tablet: { freeY: 0 } } },
        { id: 'b', patch: { tablet: { freeY: 90 } } },
      ],
    })
    expect(arrange(props, 'width')).toEqual({
      type: 'batch', commands: [
        { type: 'patch', id: 'b', patch: { tablet: { zIndex: 1, widthMode: 'fixed', widthPx: 80 } } },
        { type: 'patch', id: 'c', patch: { tablet: { zIndex: 2, width: 20 } } },
      ],
    })
  })

  it('仅接受同级、未锁定、布局已同步的自由子项，切换时刷新面板提示', async () => {
    const { props, layers, parent } = setupFree()
    const panel = mount(ArrangePanel, { props })
    expect(panel.findAll('button:disabled')).toHaveLength(0)
    layers[1].append(layers[2])
    expect(arrange(props, 'top')).toMatch(/同一父级/)
    parent.append(layers[2])
    parent.dataset.locked = 'true'
    expect(arrange(props, 'width')).toMatch(/锁定/)
    delete parent.dataset.locked
    parent.dataset.flow = 'grid'
    await panel.get('button[aria-label="左对齐"]').trigger('click')
    expect(panel.emitted('command')).toBeUndefined()
    expect(panel.get('[role="status"]').text()).toMatch(/画布/)
    await panel.setProps({ free: false })
    expect(panel.findAll('button:disabled')).toHaveLength(9)
    expect(panel.get('[role="status"]').text()).toMatch(/自由布局/)
  })
})

describe('多选属性区', () => {
  it('两项禁用分布，键盘可跳过不可用项，操作时重新测量并只发送一个批次', async () => {
    const { props, boxes, nodes } = setup(150)
    props.nodes = nodes.slice(0, 2)
    const wrapper = mount(ArrangePanel, { props, attachTo: document.body })
    const button = (label: string) => wrapper.get<HTMLButtonElement>(`button[aria-label="${label}"]`)
    expect(wrapper.findAll('button')).toHaveLength(9)
    expect(button('水平等距分布').element.disabled).toBe(true)
    expect(button('垂直等距分布').element.disabled).toBe(true)
    expect(wrapper.get('[role="status"]').text()).toMatch(/3/)
    button('底部对齐').element.focus()
    await button('底部对齐').trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(button('同宽').element)
    await button('同宽').trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(button('底部对齐').element)
    boxes[1].height = 70
    await button('底部对齐').trigger('click')
    expect(wrapper.emitted('command')).toEqual([
      [
        {
          type: 'batch',
          commands: [{ type: 'patch', id: nodes[0].id, patch: { tablet: { y: 110 } } }],
        },
      ],
    ])
  })

  it('混合流式布局、锁定和画布缺失均有禁用原因；切换设备和选区后清理旧反馈', async () => {
    const { props, nodes, layers, parent } = setup()
    nodes[2].mobile = { position: 'flow' }
    const wrapper = mount(ArrangePanel, { props })
    const disabled = () => wrapper.findAll('button:disabled').length
    const message = () => wrapper.get('[role="status"]').text()
    layers[2].remove()
    await wrapper.get('button[aria-label="左对齐"]').trigger('click')
    expect(message()).toMatch(/画布/)
    parent.append(layers[2])
    await wrapper.setProps({ device: 'mobile' })
    expect(disabled()).toBe(9)
    expect(message()).toMatch(/弹性.*网格.*绝对定位/)
    await wrapper.setProps({ device: 'desktop', locked: true })
    expect(disabled()).toBe(9)
    expect(message()).toMatch(/锁定/)
    await wrapper.setProps({ locked: false, viewport: undefined })
    expect(disabled()).toBe(9)
    expect(message()).toMatch(/画布/)
    await wrapper.setProps({ viewport: props.viewport, nodes: nodes.slice() })
    expect(disabled()).toBe(0)
    expect(message()).toBe('')
    expect(wrapper.emitted('command')).toBeUndefined()
  })
})
