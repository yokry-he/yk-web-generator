// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CanvasSurface from './CanvasSurface.vue'
import { auditLayout, repairInstruction } from './layoutAudit'
import { contrastRatio, readableInk } from './layoutAuditDesign'
import { previewRepair } from './layoutRepair'
import type { DesignNode, DesignPage, Device } from './model'

enableAutoUnmount(afterEach)
afterEach(() => document.body.replaceChildren())

function layer(id: string, kind: DesignNode['kind'], patch: Partial<DesignNode> = {}): DesignNode {
  return { id, kind, text: id, style: {}, children: [], ...patch }
}

function render(nodes: DesignNode[], zoom = 100, device: Device = 'desktop', source?: DesignNode) {
  const page: DesignPage = { id: 'home', name: '首页', nodes }
  const viewport = document.createElement('div')
  document.body.append(viewport)
  const surface = mount(CanvasSurface, {
    attachTo: viewport,
    props: {
      page,
      device,
      preview: false,
      selectedId: null,
      assets: { photo: 'data:image/png;base64,AAAA' },
      sources: source ? new Map([[source.id, source]]) : undefined,
    },
  })
  const elements = surface.findAll<HTMLElement>('.yk-canvas-node').map((w) => w.element)
  const s = zoom / 100
  // 模拟已横向、纵向滚动的编辑器，视口与作品边界完全不同。
  function box(index: number, x: number, y: number, width: number, height: number) {
    const el = index === -1 ? surface.element : elements[index]
    el.getBoundingClientRect = vi.fn(() => new DOMRect(x * s - 175, y * s - 360, width * s, height * s))
  }
  box(-1, 0, 0, 400, 1200)
  const props = { page, viewport, device, zoom }
  return { elements, box, props, check: () => auditLayout(props)!.issues.map(({ id, kind }) => [id, kind]) }
}

describe('当前画布设计审查', () => {
  it('顶层渐变即使未反映到 DOM 也不检查对比度；实色子层及断点清空后可独立检查', () => {
    const style = { fontSize: 16, color: '#eeeeee', background: '#ffffff', overlayColor: '#333333' }
    const { elements, box, props } = render([
      layer('遮罩', 'section', { style, children: [
        layer('继承', 'text', { style: { fontSize: 16, color: '#eeeeee' } }),
        layer('实底', 'text', { style: { ...style, overlayColor: '' } }),
      ] }),
      layer('按钮', 'button', { style: { ...style, hoverColor: '#dddddd' } }),
      layer('已清空', 'text', { style, mobile: { overlayColor: '' } }),
    ], 100, 'mobile')
    elements.forEach((el, i) => {
      el.style.backgroundImage = 'none'
      box(i, 0, i * 60, 300, i === 0 ? 180 : 48)
    })
    const { design, contrastChecked } = auditLayout(props)!
    expect(contrastChecked).toBe(2)
    expect(design.map(({ id }) => id)).toEqual(['实底', '已清空'])
    const doc = { schemaVersion: 2 as const, pages: [props.page] }
    for (const id of ['按钮', '继承'])
      expect(previewRepair(doc, props.page, { ...design[0], id })).toBeUndefined()
    expect(previewRepair(doc, props.page, design[1])?.command).toMatchObject({
      patch: { mobile: { overlayColor: '', color: '#767676' } },
    })
  })

  it('只核对实际可触发的按钮状态色，保持常态配色', () => {
    const style = { fontSize: 16, color: '#111111', background: '#ffffff', selectedColor: '#dddddd' }
    const { elements, box, props } = render([
      layer('普通', 'button', { style }),
      layer('切换', 'button', { style: { ...style, buttonMode: 'toggle', hoverBackground: '#222222' } }),
    ])
    elements.forEach((_, i) => box(i, 0, i * 80, 160, 48))
    const { design } = auditLayout(props)!
    expect(design.map(({ kind }) => kind)).toEqual(['hover-contrast', 'selected-contrast'])
    const doc = { schemaVersion: 2 as const, pages: [props.page] }
    const [hover, selected] = design.map((issue) => previewRepair(doc, props.page, issue)!.draft.pages[0].nodes[1])
    expect(contrastRatio(hover.style.hoverColor!, '#222222')).toBeGreaterThanOrEqual(4.5)
    expect(selected.style).toMatchObject({ selectedColor: '#767676', color: '#111111' })
  })

  it('同构区块只修复单一异常间距，不混入分轴、令牌和不同结构', () => {
    const nodes = [12, 24, 12, 24].map((gap, i) => layer('卡片' + i, 'section', {
      style: { gap }, children: [layer('标题' + i, 'heading'), layer('正文' + i, 'text')],
    }))
    const { box, props, elements } = render(nodes, 75, 'mobile')
    elements.forEach((_, i) => box(i, 0, i * 60, 320, i % 3 ? 32 : 160))
    expect(auditLayout(props)?.design).toEqual([])
    nodes[3].style.rowGap = 24
    const { design } = auditLayout(props)!
    expect(design).toMatchObject([{ id: '卡片1', kind: 'irregular-gap', gap: 24, common: 12 }])
    const doc = { schemaVersion: 2 as const, pages: [props.page] }
    expect(previewRepair(doc, props.page, design[0])?.command).toMatchObject({ patch: { mobile: { gap: 12 } } })
    nodes[1].tokenRefs = [{ field: 'gap', tokenId: 'spacing' }]
    expect(previewRepair(doc, props.page, design[0])).toBeUndefined()
    expect(auditLayout(props)?.design).toEqual([])
    delete nodes[1].tokenRefs
    nodes[1].children[0].kind = 'text'
    expect(auditLayout(props)?.design).toEqual([])
  })

  it('空链接和缺页仅提示无有效动作的按钮，不猜测合法外链、流程或点击动效', () => {
    const buttons: Partial<DesignNode>[] = [
      {}, { href: '#' }, { href: '' }, { href: '#gone' }, { href: '#home' }, { href: '/info' },
      { href: '#', toggleTarget: 'group' }, { steps: [{ action: 'notice', target: '成功' }] },
      { motion: { trigger: 'click', clips: [] } }, { style: { buttonMode: 'toggle' } },
      { style: { buttonMode: 'disabled' } }, { href: 'https://example.org' },
    ]
    const { box, props, elements } = render(buttons.map((patch, i) => layer('b' + i, 'button', patch)))
    elements.forEach((_, i) => box(i, 0, i * 60, 160, 40))
    const result = auditLayout({ ...props, doc: { schemaVersion: 2, pages: [props.page] } })!
    expect(result.links.map(({ id, kind }) => [id, kind])).toEqual([
      ['b0', 'empty-link'], ['b1', 'empty-link'], ['b2', 'empty-link'], ['b3', 'broken-link'],
    ])
    for (const el of elements) expect(el.getBoundingClientRect).toHaveBeenCalledOnce()
  })

  it('按断点实测字号和字重选择阈值，继承底色，不因缩放或舍入误判', () => {
    const children = [
      layer('一般', 'text', { style: { fontSize: 16 } }),
      layer('临界', 'text', { style: { fontSize: 16, color: '#767676' } }),
      layer('粗体', 'text', { style: { fontSize: 19, weight: 700 } }),
      layer('小粗体', 'text', { style: { fontSize: 18, weight: 700 } }),
      layer('大字', 'text', { style: { fontSize: 24 } }),
      layer('浅字', 'text', { style: { fontSize: 24, color: '#999999' } }),
      layer('深底', 'text', { style: { fontSize: 16, color: '#555555', background: '#111111' } }),
    ]
    const parent = layer('容器', 'section', {
      children, style: { background: '#111111', color: '#777777' }, mobile: { background: '#ffffff' },
    })
    const { elements, box, props } = render([parent], 75, 'mobile')
    box(0, 0, 0, 400, 900)
    children.forEach((_, i) => box(i + 1, 10, 100 * i, 200, 80))
    const result = auditLayout(props)!
    expect(result.contrastChecked).toBe(7)
    expect(result.design).toMatchObject([
      { id: '一般', kind: 'contrast', minimum: 4.5, ink: '#777777', paper: '#ffffff' },
      { id: '小粗体', minimum: 4.5 },
      { id: '浅字', minimum: 3 },
      { id: '深底', minimum: 4.5, paper: '#111111' },
    ])
    expect(elements[1].getBoundingClientRect).toHaveBeenCalledOnce()
    expect(contrastRatio('#ffffff', '#000000')).toBe(21)
    expect(readableInk('#777777', '#ffffff', 4.5)).toBe('#767676')
    expect(readableInk('#767676', '#ffffff', 4.5)).toBeUndefined()
    for (const issue of result.design) {
      if (issue.kind !== 'contrast') throw Error('意外类型')
      const color = readableInk(issue.ink, issue.paper, issue.minimum)!
      expect(contrastRatio(color, issue.paper)).toBeGreaterThanOrEqual(issue.minimum)
    }
  })

  it('不猜测非实色、叠放、半透明、滤镜、局部格式、空白和特殊按钮状态', () => {
    const style = { fontSize: 16, color: '#cccccc', background: '#ffffff' }
    const nodes = [
      layer('渐变', 'text', { style: { ...style, gradientEnd: '#123456' } }),
      layer('透明', 'text', { style: { ...style, opacity: 50 } }),
      layer('绝对', 'text', { style: { ...style, position: 'absolute' } }),
      layer('滤镜', 'text', { style: { ...style, brightness: 150 } }),
      layer('富文本', 'text', { style, textRuns: [{ start: 0, end: 1, style: { color: '#222222' } }] }),
      layer('空白', 'text', { style, text: '  ' }),
      layer('禁用', 'button', { style: { ...style, buttonMode: 'disabled' } }),
      layer('选中', 'button', { style: { ...style, buttonMode: 'selected' } }),
      layer('图片背景', 'section', { style: { backgroundImage: 'photo' }, children: [
        layer('背景不明', 'text', { style: { fontSize: 16, color: '#eeeeee' } }),
        layer('实色层', 'text', { style }),
      ] }),
    ]
    const { elements, box, props } = render(nodes)
    elements.forEach((_, i) => box(i, 0, 80 * i, 320, i === 8 ? 300 : 50))
    expect(auditLayout(props)?.design.map((item) => item.id)).toEqual(['实色层'])
  })

  it('只比较顺排的相邻标题正文，不把强调、展示数字和横排视为字号倒挂', () => {
    const title = layer('小标题', 'heading', { style: { fontSize: 14, weight: 700 } })
    const body = layer('正文', 'text', { style: { fontSize: 16 } })
    const group = layer('章节', 'section', { children: [
      title, body,
      layer('粗标题', 'heading', { style: { fontSize: 16, weight: 700 } }),
      layer('同号正文', 'text', { style: { fontSize: 16 } }),
      layer('标签', 'heading', { style: { fontSize: 16 } }),
      layer('大字', 'text', { style: { fontSize: 36 } }),
    ] })
    const { box, elements, props } = render([group])
    box(0, 0, 0, 400, 900)
    group.children.forEach((_, i) => box(i + 1, 0, 80 * i, 300, 70))
    const { design } = auditLayout(props)!
    expect(design).toMatchObject([{ id: title.id, kind: 'hierarchy', heading: 14, body: 16 }])
    const doc = { schemaVersion: 2 as const, pages: [props.page] }
    expect(previewRepair(doc, props.page, design[0])?.command).toMatchObject({ patch: { style: { fontSize: 20 } } })
    elements[0].dataset.flow = 'row'
    expect(auditLayout(props)?.design).toEqual([])
  })

  it('同款按钮单一圆角异常才给出建议，不跨配色、组别或强行合并两种常用规格', () => {
    const nodes = [6, 18, 6, 18].map((radius, i) => layer('操作' + i, 'button', {
      style: { radius, color: '#ffffff', background: i === 3 ? '#113388' : '#112233', fontSize: 16 },
    }))
    const { elements, box, props } = render(nodes)
    nodes.forEach((_, i) => box(i, 0, 80 * i, 120, 50))
    expect(auditLayout(props)?.design).toMatchObject([{ id: '操作1', kind: 'consistency', radius: 18, common: 6 }])
    elements[3].style.backgroundColor = '#112233'
    expect(auditLayout(props)?.design).toEqual([])
    elements[1].style.borderRadius = '8px'
    elements[3].style.borderRadius = '6px'
    expect(auditLayout(props)?.design).toEqual([])
  })

  it('AI 只交接与问题类型匹配的指令，不要求对比度修复保留原色', () => {
    expect(repairInstruction('contrast')).toContain('调整文字颜色')
    expect(repairInstruction('contrast')).not.toContain('保持内容与配色')
    expect(repairInstruction('hierarchy')).toContain('增大标题字号')
    expect(repairInstruction('consistency')).toContain('圆角')
    expect(repairInstruction('gap')).toContain('保持内容与配色')
  })
})

describe('当前画布布局检查', () => {
  it('按当前断点检查生效的间距和内边距，排除隐藏或脱离普通流的子项', () => {
    const section = layer('布局', 'section', {
      style: { gap: 16, padding: 16 },
      mobile: { gap: 80, padding: 72 },
      children: [layer('甲', 'text'), layer('乙', 'text')],
    })
    const { box, check, props, elements } = render([section], 75, 'mobile')
    box(0, 0, 0, 390, 400)
    box(1, 72, 72, 240, 32)
    box(2, 72, 184, 240, 32)
    expect(check()).toEqual([['布局', 'padding'], ['布局', 'gap']])
    const gap = auditLayout(props)!.issues[1]
    expect(gap).toMatchObject({ detail: '同级内容间距 80 px', device: 'mobile' })
    expect(gap.suggestion).toContain('间距')
    expect(gap.suggestion).not.toContain('布局')
    elements[2].style.position = 'absolute'
    expect(check()).toEqual([['布局', 'padding']])
    elements[2].style.position = 'relative'
    elements[0].style.rowGap = '16px'
    expect(check()).toEqual([['布局', 'padding']])
    elements[0].style.padding = '16px'
    expect(check()).toEqual([])
  })

  it('固定高度正文撑出外框时提供纵向溢出的证据', () => {
    const { box, elements, props } = render([layer('段落', 'text', { mobile: { heightMode: 'fixed' } })], 100, 'mobile')
    box(0, 0, 0, 300, 20)
    Object.defineProperties(elements[0], { clientHeight: { value: 20 }, scrollHeight: { value: 50 } })
    expect(auditLayout(props)?.issues).toMatchObject([{ kind: 'overflow', verticalOverflow: true }])
  })

  it.each([50, 100, 150])('%i%% 下以画布和父容器为界，忽略亚像素误差，按逻辑尺寸检查按钮', (zoom) => {
    const { box, check, props } = render(
      [
        layer('容器', 'section', { children: [layer('嵌套', 'text')] }),
        layer('出界', 'text'),
        layer('微小', 'button', { href: '#about' }),
        layer('正常', 'button'),
        layer('锁定', 'button', { locked: true }),
        layer('禁用', 'button', { mobile: { buttonMode: 'disabled' } }),
      ],
      zoom,
      'mobile',
    )
    box(0, 0, 0, 200, 100)
    box(1, 180, 30, 40, 20)
    box(2, 0, 1190, 400, 40)
    box(3, 320, 800, 80, 18)
    box(4, 376.5, 900, 24, 24)
    box(5, 0, 950, 16, 50)
    box(6, 0, 1050, 18, 18)
    expect(check()).toEqual([
      ['嵌套', 'bounds'],
      ['出界', 'bounds'],
      ['微小', 'small-target'],
      ['锁定', 'small-target'],
    ])
    expect(auditLayout(props)!.issues[2].detail).toContain('80 × 18')
  })

  it('跳过预览初始隐藏、透明子树和行内编辑；图片未加载完成不报错', () => {
    const { box, elements, check } = render([
      layer('折叠', 'section', { hidden: true, children: [layer('忽略', 'image')] }),
      layer('透明', 'section', { style: { opacity: 0 }, children: [layer('透明图片', 'image')] }),
      layer('编辑', 'image'),
      layer('空图', 'image'),
      layer('加载中', 'image', { asset: 'photo' }),
      layer('轮播', 'widget', { widget: { kind: 'carousel', items: [{ label: '缺图', value: '' }] } }),
      layer('失联', 'instance', { sourceId: '不存在' }),
    ])
    elements.forEach((_, i) => box(i, 10, 100 * i, 80, 80))
    elements[4].classList.add('yk-canvas-editing')
    const img = elements[6].querySelector('img')!
    Object.defineProperty(img, 'complete', { value: false, configurable: true })
    expect(check()).toEqual([
      ['空图', 'missing-image'],
      ['轮播', 'missing-image'],
      ['失联', 'missing-source'],
    ])
    Object.defineProperty(img, 'complete', { value: true })
    expect(check()).toContainEqual(['加载中', 'missing-image'])
  })

  it('实例内部即使复用源 ID 也按外层定位，隐藏子树不参与，源本身初始隐藏不影响可见实例', () => {
    const source = layer('源', 'section', {
      reusable: true,
      hidden: true,
      children: [
        layer('图片', 'image'),
        layer('二级', 'section', { hidden: true, children: [layer('深层', 'button')] }),
      ],
    })
    const ids = ['实例 "A" ]', '实例 B']
    const { box, check } = render(
      [source, ...ids.map((id) => layer(id, 'instance', { sourceId: source.id }))],
      100,
      'tablet',
      source,
    )
    for (const index of [4, 9]) {
      const y = index * 100
      box(index, 0, y, 300, 100)
      box(index + 1, 0, y, 300, 100)
      box(index + 2, 0, y, 120, 90)
      box(index + 3, 0, y, 300, 100)
      box(index + 4, 0, y, 10, 10)
    }
    expect(check()).toEqual(ids.map((id) => [id, 'missing-image']))
  })

  it('区分文字被裁剪、正常换行与可滚动的嵌入内容', () => {
    const { elements, box, check } = render([
      layer('裁剪', 'text'),
      layer('正常', 'heading'),
      layer('可滚动', 'form'),
    ])
    elements.forEach((el, i) => {
      box(i, 0, i * 100, 200, 80)
      const content = el.querySelector<HTMLElement>(i === 2 ? '.yk-canvas-embed' : '.yk-canvas-copy')!
      content.style.overflow = i === 2 ? 'auto' : 'hidden'
      Object.defineProperties(content, {
        clientHeight: { value: 80 },
        scrollHeight: { value: i === 1 ? 81 : 120 },
      })
    })
    expect(check()).toEqual([['裁剪', 'clipped']])
  })

  it('只比较同级明显重叠，使用实际断点定位，不把父子、背景、普通流或擦边列为冲突', () => {
    const absolute = { mobile: { position: 'absolute' as const } }
    const { box, check } = render(
      [
        layer('背景', 'image', { asset: 'photo' }),
        layer('文字', 'text'),
        layer('正常流', 'text'),
        layer('移动', 'button', absolute),
        layer('边缘', 'button', absolute),
        layer('容器', 'section', { children: [layer('内层', 'text', absolute)] }),
      ],
      75,
      'mobile',
    )
    box(0, 0, 0, 400, 600)
    box(1, 0, 0, 100, 40)
    box(2, 0, 0, 100, 40)
    box(3, 10, 0, 100, 40)
    box(4, 108, 0, 100, 40)
    box(5, 0, 0, 300, 500)
    box(6, 10, 0, 100, 40)
    expect(check()).toEqual([['移动', 'overlap']])
  })

  it('无法测量、空画布和正常无问题是不同状态', () => {
    const { props, box } = render([])
    expect(auditLayout({ ...props, viewport: undefined })).toBeNull()
    expect(auditLayout({ ...props, zoom: 0 })).toBeNull()
    expect(auditLayout(props)).toMatchObject({ checked: 0, issues: [] })
    box(-1, 0, 0, 0, 0)
    expect(auditLayout(props)).toBeNull()
  })

  it('全绝对定位的容器即使高度塌陷，也检查内部图层，每层几何只读一次', () => {
    const { elements, box, check } = render([
      layer('父级', 'section', {
        children: [layer('绝对定位', 'heading', { style: { position: 'absolute' } })],
      }),
    ])
    box(0, 10, 10, 300, 0)
    box(1, 10, 30, 200, 40)
    expect(check()).toEqual([['绝对定位', 'bounds']])
    for (const el of elements) expect(el.getBoundingClientRect).toHaveBeenCalledOnce()
  })

  it('不把实例内禁用按钮和接近 24 px 的取整误差当成小目标', () => {
    const source = layer('禁用', 'button', { style: { buttonMode: 'disabled' }, reusable: true })
    const { box, check } = render(
      [layer('复制', 'instance', { sourceId: source.id }), layer('临界', 'button')],
      75,
      'desktop',
      source,
    )
    box(0, 0, 0, 12, 12)
    box(1, 0, 0, 12, 12)
    box(2, 0, 30, 23.98, 24)
    expect(check()).toEqual([])
  })
})
