import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { deviceStyle, nodeStyle } from './canvasStyle'
import { createHistory, makeNode, validateDesign } from './engine'
import { insertStop, validGradientStops } from './gradientLayers'
import type { DesignDoc, NodeStyle } from './model'
import { captureAppearance, pasteAppearance } from './styleClipboard'

const style: NodeStyle = {
  background: '#112233', backgroundImage: 'hero', backgroundBlendMode: 'screen', blendMode: 'multiply',
  gradientType: 'radial', gradientStart: '#000000', gradientEnd: '#ffffff', gradientMiddle: '#ff0000',
  gradientX: 10, gradientY: 65, gradientOpacity: 50,
  gradientStops: [{ position: 25, color: '#aa2233' }, { position: 75, color: '#113355' }],
}
function doc(values: NodeStyle): DesignDoc {
  const node = { ...makeNode('section'), style: values }
  return { schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes: [node] }] }
}
describe('多层背景', () => {
  it('组合色标与原中间色，透明度只作用于渐变，整层混合互不干扰', () => {
    const source = doc(reactive(style))
    validateDesign(source)
    const node = source.pages[0].nodes[0]
    expect(nodeStyle(node, node.style, '/hero.jpg')).toMatchObject({
      backgroundColor: '#112233', mixBlendMode: 'multiply', backgroundBlendMode: 'screen',
      backgroundImage: 'radial-gradient(ellipse at 10% 65%, #00000080, #aa223380 25%, #ff000080 50%, #11335580 75%, #ffffff80), url("/hero.jpg")',
    })
    node.mobile = { gradientStart: '', gradientStops: [], gradientOpacity: 0, gradientType: 'linear' }
    expect(nodeStyle(node, deviceStyle(node, 'mobile')).backgroundImage)
      .toBe('linear-gradient(135deg, #11223300, #ff000000 50%, #ffffff00)')
    expect(node.style.gradientStops).toHaveLength(2)
    expect(insertStop(style, '#000000')).toMatchObject({ index: 0, next: [
      { color: '#55111a', position: 12.5 }, ...style.gradientStops!,
    ] })
  })

  it('非受信色标、越界、附加属性、稀疏数组和非白名单混合在写入时拒绝，渲染安全回退', () => {
    const stop = { position: 10, color: '#012aBc' }
    expect(validGradientStops(Array(6).fill(stop))).toBe(true)
    expect(insertStop({ ...style, gradientStops: Array(6).fill(stop) }, '#000000')).toBeUndefined()
    const getter = Object.defineProperty({ ...stop }, 'color', { get: () => { throw Error('不应调用') } })
    const invalid = [
      null, {}, [null], [getter], Array(7).fill(stop), Array(1), [Object.create(stop)], [{ ...stop, id: 1 }],
      [stop, { ...stop, position: 0 }], [{ ...stop, color: 'url(x)' }],
      ...[-1, NaN, 101, '50'].map(position => [{ ...stop, position }]),
    ]
    for (const gradientStops of invalid) {
      const input = { ...style, gradientStops } as NodeStyle
      expect(() => validateDesign(doc(input))).toThrow()
      expect(nodeStyle(makeNode('text'), input).backgroundImage).not.toContain('url(')
    }
    for (const field of ['gradientStart', 'gradientOpacity', 'backgroundBlendMode']) {
      const input = { ...style, [field]: 'url(x)' }
      expect(() => validateDesign(doc(input))).toThrow()
      expect(JSON.stringify(nodeStyle(makeNode('text'), input))).not.toContain('url(')
    }
  })

  it('粘贴和历史按值复制色标，不粘贴素材，重复粘贴不新增历史', () => {
    const from = doc(structuredClone(style)).pages[0].nodes[0]
    const sample = captureAppearance(from, undefined, 'desktop')
    from.style.gradientStops![0].position = 1
    const history = createHistory(doc({}))
    const target = () => history.doc.pages[0].nodes[0]
    history.dispatch('p', pasteAppearance(sample, [target()], 'tablet')!)
    expect(target().tablet?.gradientStops).toEqual(style.gradientStops)
    expect(target().tablet?.backgroundImage).toBeUndefined()
    expect(target().tablet?.gradientStops).not.toBe(sample.gradientStops)
    expect(pasteAppearance(sample, [target()], 'tablet')).toBeNull()
    history.undo()
    expect(target().tablet).toBeUndefined()
    history.redo()
    expect(target().tablet?.gradientStops).toEqual(style.gradientStops)
  })
})
