import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { deviceStyle, nodeStyle } from './canvasStyle'
import { applyCommand, cloneForPaste, createHistory, makeNode, validateDesign } from './engine'
import { makeInstance, resolveInstance, sourcesFor } from './instances'
import type { DesignDoc, DesignNode, NodeStyle, ShadowLayer } from './model'
import { captureAppearance, pasteAppearance } from './styleClipboard'

const layer: ShadowLayer = { x: -2, y: 5, blur: 12, spread: -1, color: '#111122', opacity: 50, inset: false }
const advanced: NodeStyle = {
  radius: 9, radiusTopLeft: 12, radiusTopRight: 0, radiusBottomLeft: 7.5, radiusBottomRight: 200,
  shadows: [layer, { ...layer, x: 0, inset: true, opacity: 100 }],
  background: '#112233', gradientType: 'radial', gradientMiddle: '#abcdef', gradientStop: 32,
  gradientEnd: '#334455', gradientX: 20, gradientY: 70, mask: 'linear', maskStart: 60, maskAngle: 0,
  filterBlur: 2.5, blur: 4, brightness: 120, contrast: 85, saturation: 230, grayscale: 15,
  blendMode: 'multiply', letterSpacing: -0.5, wordSpacing: 3.5, fontStyle: 'italic',
  textDecoration: 'underline', textTransform: 'uppercase',
}
const project = (...nodes: DesignNode[]): DesignDoc => ({ schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes }] })

describe('高级外观', () => {
  it('无叠加的快照保持精简，粘贴时可关闭目标的继承叠加', () => {
    const plain = captureAppearance(makeNode('section'), undefined, 'desktop')
    expect(plain).not.toHaveProperty('overlayColor')
    const node = { ...makeNode('section'), style: { overlayColor: '#012345' } }
    const patch = pasteAppearance(plain, [node], 'mobile')
    const updated = applyCommand(project(node), 'p', patch!).pages[0].nodes[0]
    expect(updated.mobile?.overlayColor).toBe('')
    expect(updated.style.overlayColor).toBe('#012345')
  })
  it('叠加背景位于基础渐变和图片之前，窄屏可关闭而不丢失底层', () => {
    const node: DesignNode = {
      ...makeNode('section'),
      style: { ...advanced, overlayColor: '#012345', overlayType: 'radial', overlayOpacity: 50 },
      tablet: { overlayType: 'linear', overlayAngle: 75 }, mobile: { overlayColor: '' },
    }
    validateDesign(project(node))
    const background = (device: 'desktop' | 'tablet' | 'mobile') => nodeStyle(node, deviceStyle(node, device), '/hero.jpg').backgroundImage
    expect(background('desktop')).toMatch(/^radial-gradient\(ellipse, #01234580, transparent\), radial-gradient.*url\(/)
    expect(background('tablet')).toContain('linear-gradient(75deg, #01234580, transparent)')
    expect(background('mobile')).not.toContain('#012345')
    expect(background('mobile')).toContain('/hero.jpg')
    for (const field of [{ overlayColor: 'url(test)' }, { overlayOpacity: 101 }, { overlayAngle: -1 }, { overlayType: 'bad' }]) {
      expect(() => validateDesign(project({ ...node, style: field as NodeStyle }))).toThrow()
    }
  })
  it('三端逐字段继承，圆角按顺时针输出，图片渐变维持原遮罩透明度', () => {
    const node: DesignNode = {
      ...makeNode('section'), style: advanced,
      tablet: { radiusTopLeft: 0, gradientMiddle: '', gradientType: 'linear', mask: 'none', shadows: [] },
      mobile: { mask: 'radial', gradientX: 0, grayscale: 0 },
    }
    validateDesign(project(node))
    const desktop = nodeStyle(node, deviceStyle(node, 'desktop'))
    expect(desktop).toMatchObject({
      borderRadius: '12px 0px 200px 7.5px',
      boxShadow: '-2px 5px 12px -1px #11112280, inset 0px 5px 12px -1px #111122ff',
      backgroundImage: 'radial-gradient(ellipse at 20% 70%, #112233, #abcdef 32%, #334455)',
      maskImage: 'linear-gradient(0deg, #000 60%, transparent 100%)',
      backdropFilter: 'blur(4px)', filter: 'blur(2.5px) brightness(120%) contrast(85%) saturate(230%) grayscale(15%)',
      mixBlendMode: 'multiply', letterSpacing: '-0.5px', wordSpacing: '3.5px', fontStyle: 'italic',
      textDecoration: 'underline', textTransform: 'uppercase',
    })
    const tablet = nodeStyle(node, deviceStyle(node, 'tablet'), '/hero.jpg')
    expect(tablet.borderRadius).toBe('0px 0px 200px 7.5px')
    expect(tablet.backgroundImage).toBe('linear-gradient(135deg, #11223399, #33445599), url("/hero.jpg")')
    expect(tablet.maskImage).toBeUndefined()
    expect(tablet.boxShadow).toBeUndefined()
    const mobile = nodeStyle(node, deviceStyle(node, 'mobile'))
    expect(mobile.backgroundImage).toContain('ellipse at 0% 70%')
    expect(mobile.maskImage).toContain('radial-gradient')
    expect(mobile.filter).not.toContain('grayscale')
    expect(nodeStyle(makeNode('button'), { radiusTopLeft: 0 }).borderRadius).toBe('0px 6px 6px 6px')
    expect(nodeStyle(node, { shadow: 'sm', shadows: [layer] }).boxShadow).toContain('#11112280, 0 1px')
  })

  it('非受信任的样式不能嵌入 CSS，层数、对象键、原型和数值受限', () => {
    const node = makeNode('text')
    const injection = 'url(https://example.org/)'
    const fields = {
      radiusBottomRight: -1, radiusTopLeft: 201, radiusBottomLeft: '3', radiusTopRight: null,
      mask: injection, maskAngle: 361, maskStart: -1, blendMode: 'inherit', filterBlur: 33,
      saturation: 301, brightness: -1, contrast: 201, grayscale: 101, filter: injection,
      gradientType: injection, gradientMiddle: '#fff', gradientStop: 101, gradientX: NaN, gradientY: -1,
      fontStyle: 'oblique', textDecoration: injection, textTransform: 'var(--x)', letterSpacing: -6, wordSpacing: 65,
    }
    for (const [field, value] of Object.entries(fields)) {
      expect(() => validateDesign(project({ ...node, mobile: { [field]: value } }))).toThrow()
    }
    for (const shadows of [
      injection, new Array(1), Array(5).fill(layer), [Object.create(layer)], [null], [{}],
      ...[{ x: -201 }, { y: 201 }, { blur: 121 }, { spread: -101 }, { color: injection }, { opacity: Infinity },
        { inset: 'true' }, { extra: true }].map((invalid) => [{ ...layer, ...invalid }]),
      [Object.defineProperty({ ...layer }, 'x', { get: () => 1 })],
    ]) {
      const snapshot = project(node)
      expect(() => validateDesign({ ...snapshot, pages: [{ ...snapshot.pages[0], nodes: [{ ...node, tablet: { shadows } }] }] })).toThrow()
    }
    const unsafe = {
      ...advanced, gradientMiddle: injection, gradientX: injection, maskAngle: injection,
      shadows: [{ ...layer, color: injection }], filterBlur: injection, blendMode: injection, textDecoration: injection,
    } as unknown as NodeStyle
    expect(JSON.stringify(nodeStyle(node, unsafe))).not.toContain('url(')
  })

  it('阴影复制隔离，等值补丁不入栈，连续调节可合并撤销和重做', () => {
    const node = makeNode('text')
    const doc = project(node)
    const history = createHistory(doc)
    const submit = (shadow: ShadowLayer, key?: string) =>
      history.dispatch('p', { type: 'patch', id: node.id, patch: { mobile: { shadows: [shadow] } } }, key)
    const input = { ...layer }
    submit(input)
    const first = history.doc
    input.x = 50
    const original = first.pages[0].nodes[0]
    expect(original.mobile!.shadows).toEqual([layer])
    const duplicate = cloneForPaste(original, first.pages[0])
    expect(duplicate.mobile!.shadows![0]).not.toBe(original.mobile!.shadows![0])
    submit({ ...layer })
    expect(history.doc).toBe(first)
    submit(input, 'x')
    submit({ ...input, x: 75 }, 'x')
    history.undo()
    expect(history.doc).toBe(first)
    history.redo()
    expect(history.doc.pages[0].nodes[0].mobile!.shadows![0].x).toBe(75)
    history.undo()
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('剪贴板快照不保留响应式引用，粘贴给实例和非文字层按有效值补差', () => {
    const from = reactive({ ...makeNode('text'), style: structuredClone(advanced) })
    const sample = captureAppearance(from, undefined, 'desktop')
    from.style.shadows![0].x = 20
    expect(structuredClone(sample)).toMatchObject(advanced)
    const source = { ...makeNode('text'), reusable: true }
    const instance = makeInstance(source)
    const image = makeNode('image')
    const nodes = [instance, image]
    const doc = project(source, ...nodes)
    const command = pasteAppearance(sample, nodes, 'mobile', sourcesFor(doc))!
    const result = applyCommand(doc, 'p', command)
    const [, copy, photo] = result.pages[0].nodes
    expect(deviceStyle(resolveInstance(copy, source), 'mobile')).toMatchObject(advanced)
    expect(photo.mobile?.letterSpacing).toBeUndefined()
    expect(photo.mobile?.shadows).toEqual(advanced.shadows)
    expect(photo.mobile?.shadows).not.toBe(copy.mobile?.shadows)
    expect(pasteAppearance(sample, [copy, photo], 'mobile', sourcesFor(result))).toBeNull()
  })

  it('不粘贴未启用的渐变和蒙版参数，目标本端的历史设置保留', () => {
    const source = { ...makeNode('text'), style: {
      ...advanced, gradientMiddle: '', gradientAngle: 30, mask: 'none' as const,
    } }
    const sample = captureAppearance(source, undefined, 'desktop')
    for (const field of ['gradientAngle', 'gradientStop', 'maskAngle', 'maskStart']) {
      expect(sample).not.toHaveProperty(field)
    }
    const hidden = { gradientAngle: 25, gradientStop: 72, maskAngle: 123, maskStart: 0 }
    const target = { ...makeNode('text'), mobile: hidden }
    const command = pasteAppearance(sample, [target], 'mobile')!
    const result = applyCommand(project(target), 'p', command).pages[0].nodes[0]
    expect(result.mobile).toMatchObject(hidden)
    expect(pasteAppearance(sample, [result], 'mobile')).toBeNull()
  })

  it('旧稿复制到高级外观目标时可关闭继承效果，且不固化无关默认值', () => {
    const target = { ...makeNode('text'), style: { ...advanced, shadow: 'md' as const } }
    const sample = captureAppearance(makeNode('text'), undefined, 'desktop')
    const command = pasteAppearance(sample, [target], 'tablet')!
    const result = applyCommand(project(target), 'p', command).pages[0].nodes[0]
    expect(result.tablet).toMatchObject({ mask: 'none', shadows: [], brightness: 100, radiusTopLeft: 0, blendMode: 'normal' })
    expect(pasteAppearance(sample, [result], 'tablet')).toBeNull()
    const css = nodeStyle(result, deviceStyle(result, 'tablet'))
    expect(css.filter).toBeUndefined()
    expect(css.backgroundImage).toBeUndefined()
    expect(css.boxShadow).toBe('none')
  })
})
