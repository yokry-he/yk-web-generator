import { describe, expect, it } from 'vitest'
import { isReactive, reactive } from 'vue'
import { deviceStyle } from './canvasStyle'
import { applyCommand, createHistory, makeNode } from './engine'
import { makeInstance, resolveInstance, sourcesFor } from './instances'
import type { DesignDoc, DesignNode, NodeStyle } from './model'
import { captureAppearance, pasteAppearance } from './styleClipboard'

function project(...nodes: DesignNode[]): DesignDoc {
  return { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes }] }
}

describe('外观剪贴板', () => {
  it('快照只含源当前端的外观标量，不引用响应式对象或按钮状态', () => {
    const source = reactive<DesignNode>({
      ...makeNode('button'),
      style: {
        width: 90,
        x: 12,
        padding: 20,
        background: '#888888',
        backgroundImage: 'hero',
        buttonMode: 'disabled',
        hoverColor: '#010203',
        disabledBackground: '#332211',
        fontFamily: 'serif',
        weight: 500,
        shadow: 'md',
        opacity: 80,
        hover: 'lift',
      },
      tablet: { fontSize: 42 },
      mobile: { fontSize: 18, opacity: 0, gradientEnd: '#ffaabb', gradientAngle: 0 },
    })
    const copy = captureAppearance(source, undefined, 'mobile')
    source.style.weight = 700
    source.mobile!.fontSize = 40
    expect(isReactive(copy)).toBe(false)
    expect(structuredClone(copy)).toEqual({
      background: '#888888',
      color: '#ffffff',
      radius: 6,
      borderWidth: 0,
      fontFamily: 'serif',
      fontSize: 18,
      weight: 500,
      textAlign: 'center',
      lineHeight: 1.4,
      opacity: 0,
      gradientEnd: '#ffaabb',
      gradientAngle: 0,
      blur: 0,
      shadow: 'md',
      hover: 'lift',
    })
  })

  it('跨端批量只改兼容字段，保留内容、图片、位置和交互，补丁批次可一次撤销和重做', () => {
    const typography: NodeStyle = {
      fontSize: 24,
      color: '#fefefe',
      fontFamily: 'mono',
      weight: 700,
      textAlign: 'right',
      lineHeight: 1.2,
    }
    const paint: NodeStyle = {
      background: '#224466',
      borderColor: '#112233',
      borderWidth: 2,
      radius: 12,
      gradientEnd: '#998877',
      gradientAngle: 0,
      opacity: 76,
      blur: 4,
      shadow: 'md',
      hover: 'dim',
    }
    const source: DesignNode = {
      ...makeNode('button'),
      style: { ...typography, width: 40, padding: 30, buttonMode: 'toggle', hoverColor: '#112233' },
      tablet: { ...paint, y: 20, selectedColor: '#111111' },
      mobile: { radius: 0 },
    }
    const button: DesignNode = {
      ...makeNode('button'),
      text: '不改文案',
      steps: [{ action: 'notice', target: '提交成功' }],
      style: { position: 'absolute', width: 70, x: 3, y: 2, buttonMode: 'selected' },
      tablet: { color: '#ee0000' },
      mobile: { paddingLeft: 8, zIndex: 1, disabledColor: '#cc0000', hoverBackground: '#eeeedd' },
    }
    const section: DesignNode = {
      ...makeNode('section'),
      hidden: true,
      mobile: { columns: 2, rowGap: 9, padding: 5, backgroundImage: 'forest', color: '#123456' },
      children: [makeNode('text')],
    }
    const nodes = [
      button,
      section,
      makeNode('image'),
      makeNode('form'),
      makeNode('widget'),
      makeNode('divider'),
      makeNode('booking'),
    ]
    const doc = project(...nodes)
    const original = structuredClone(doc)
    const history = createHistory(doc)
    const copy = captureAppearance(source, undefined, 'tablet')
    const command = pasteAppearance(copy, nodes, 'mobile')
    expect(command).toEqual({
      type: 'batch',
      commands: nodes.map((node) => ({
        type: 'patch',
        id: node.id,
        patch: {
          mobile: {
            ...node.mobile,
            ...paint,
            ...(['button', 'form', 'widget'].includes(node.kind) ? typography : {}),
          },
        },
      })),
    })
    history.dispatch('home', command!)
    const after = history.doc
    expect(doc).toEqual(original)
    expect(after.pages[0].nodes.map(({ mobile: _, ...rest }) => rest)).toEqual(
      nodes.map(({ mobile: _, ...rest }) => rest),
    )
    expect(pasteAppearance(copy, after.pages[0].nodes, 'mobile')).toBeNull()
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toBe(after)
  })

  it('用确定的默认值关闭继承效果，不猜测父级颜色或复制非文字控件上的排版', () => {
    const source: DesignNode = {
      ...makeNode('section'),
      style: { fontSize: 32, color: '#555555', backgroundImage: 'hero', gradientAngle: 66 },
    }
    const target: DesignNode = {
      ...makeNode('text'),
      style: {
        color: '#888888',
        fontSize: 18,
        radius: 20,
        gradientEnd: '#ffffff',
        gradientAngle: 42,
        borderWidth: 2,
        opacity: 40,
        blur: 2,
        hover: 'grow',
        shadow: 'sm',
      },
      mobile: { padding: 14 },
    }
    const copy = captureAppearance(source, undefined, 'desktop')
    const command = pasteAppearance(copy, [target], 'tablet')
    const result = applyCommand(project(target), 'home', command!).pages[0].nodes[0]
    expect(result.tablet).toEqual({
      radius: 0,
      gradientEnd: '',
      borderWidth: 0,
      opacity: 100,
      blur: 0,
      hover: 'none',
      shadow: 'none',
    })
    expect(result.style).toEqual(target.style)
    expect(result.mobile).toEqual(target.mobile)
    expect(pasteAppearance(copy, [result], 'tablet')).toBeNull()
  })

  it('开启渐变时覆盖目标旧角度，不为已相同的默认值新增覆盖', () => {
    const source = makeNode('heading')
    source.style = { gradientEnd: '#ffaabb' }
    const copy = captureAppearance(source, undefined, 'desktop')
    const target = makeNode('heading')
    target.style.gradientAngle = 18
    target.mobile = { opacity: 100, shadow: 'none' }
    const command = pasteAppearance(copy, [target], 'mobile')
    const result = applyCommand(project(target), 'home', command!).pages[0].nodes[0]
    expect(result.mobile).toEqual({ ...target.mobile, gradientEnd: '#ffaabb', gradientAngle: 135 })
    expect(pasteAppearance(copy, [source], 'mobile')).toBeNull()
  })

  it('颜色大小写和显式默认值等价时不打断继承', () => {
    const source = makeNode('button')
    source.style = { gradientEnd: '#FfCC00' }
    const target = makeNode('button')
    target.style.background = '#1D293D'
    target.style.gradientEnd = '#ffcc00'
    target.style.gradientAngle = 135
    expect(pasteAppearance(captureAppearance(source, undefined, 'desktop'), [target], 'tablet')).toBeNull()
  })

  it('跨页实例按源断点、变体和局部覆盖取值，仅写目标实例的差异', () => {
    const source: DesignNode = {
      ...makeNode('button'),
      reusable: true,
      style: { width: 60, position: 'absolute', background: '#aaaaaa', buttonMode: 'toggle' },
      mobile: { radius: 8, background: '#bbbbbb', fontSize: 19, color: '#333333' },
      variants: [{ id: 'dark', name: '深色', style: { background: '#123456', color: '#ffffff' } }],
    }
    const instance: DesignNode = {
      ...makeInstance(source),
      variantId: 'dark',
      style: { radius: 12, padding: 7 },
      mobile: { color: '#abcdef' },
    }
    const target: DesignNode = {
      ...makeInstance(source),
      variantId: 'dark',
      customText: '保留',
      style: { x: 4 },
      mobile: { width: 35, buttonMode: 'disabled' },
      tablet: { padding: 10 },
    }
    const doc = project(target)
    doc.pages.push({ id: 'other', name: '详情', nodes: [source, instance] })
    const sources = sourcesFor(doc)
    const copy = captureAppearance(instance, source, 'mobile')
    expect(copy).toMatchObject({ radius: 12, color: '#abcdef', background: '#123456', fontSize: 19 })
    const command = pasteAppearance(copy, [target], 'mobile', sources)
    const after = applyCommand(doc, 'home', command!)
    const result = after.pages[0].nodes[0]
    expect(result).toEqual({ ...target, mobile: { ...target.mobile, radius: 12, color: '#abcdef' } })
    expect(after.pages[1]).toBe(doc.pages[1])
    expect(pasteAppearance(copy, [result], 'mobile', sources)).toBeNull()
  })

  it('同选源和实例时先计入源的变更，保持无覆盖实例继续跟随，保留选区顺序', () => {
    const child = makeNode('heading')
    const source: DesignNode = {
      ...makeNode('section'),
      reusable: true,
      children: [child],
      style: { radius: 8, columns: 2, padding: 10 },
    }
    const follower = makeInstance(source)
    const local = makeInstance(source)
    local.style = { radius: 4, grow: 2 }
    local.textOverrides = [{ id: child.id, text: '本地标题' }]
    const nodes = [local, follower, source]
    const doc = project(...nodes)
    const copy = captureAppearance(makeNode('text'), undefined, 'desktop')
    const command = pasteAppearance(copy, nodes, 'desktop', sourcesFor(doc))
    expect(command).toEqual({
      type: 'batch',
      commands: [local, source].map(({ id, style }) => ({
        type: 'patch',
        id,
        patch: { style: { ...style, radius: 0 } },
      })),
    })
    const [updated, following, root] = applyCommand(doc, 'home', command!).pages[0].nodes
    expect(following).toBe(follower)
    const resolved = resolveInstance(updated, root)
    expect(deviceStyle(resolved, 'desktop').radius).toBe(0)
    expect(resolved.children[0].text).toBe('本地标题')
    expect(root.children[0].text).toBe(child.text)
  })

  it('空选、重复、含锁定或无法解析的实例均不返回部分命令，祖先锁由引擎原子拒绝', () => {
    const source = makeNode('image')
    const target = makeNode('text')
    const copy = captureAppearance(source, undefined, 'desktop')
    const instance = makeInstance(source)
    for (const nodes of [[], [target, target], [target, { ...source, locked: true }], [target, instance]]) {
      expect(pasteAppearance(copy, nodes, 'desktop')).toBeNull()
    }
    expect(pasteAppearance(captureAppearance(instance, undefined, 'desktop'), [target], 'desktop')).toBeNull()
    const child = makeNode('heading')
    const doc = project(target, { ...makeNode('section'), locked: true, children: [child] })
    const history = createHistory(doc)
    const command = pasteAppearance(copy, [target, child], 'desktop')
    expect(() => history.dispatch('home', command!)).toThrow(/解锁/)
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
  })
})
