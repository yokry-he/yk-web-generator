// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { cloneForPaste, createHistory, makeNode, validateDesign } from './engine'
import { nodeStyle } from './canvasStyle'
import { defaultPolygon, photoStyle, shapeClip, validShapePoints } from './shape'
import type { DesignDoc, DesignNode, NodeStyle } from './model'
import CanvasSurface from './CanvasSurface.vue'
import ShapeControls from './ShapeControls.vue'
import InspectorPanel from './InspectorPanel.vue'

enableAutoUnmount(afterEach)
const cases: Record<'valid' | 'invalid', NodeStyle[]> = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../../backend/internal/studioproject/testdata/shape.json'), 'utf8'),
)
const project = (node: DesignNode): DesignDoc => ({
  schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes: [node] }],
})

describe('图片和矢量形状契约', () => {
  it.each(['style', 'mobile', 'tablet'])('%s 与 Go 共享数值边界、枚举和非法顶点样例', (key) => {
    const node = makeNode('section')
    for (const style of cases.valid) validateDesign(project({ ...node, [key]: style }))
    for (const style of cases.invalid)
      expect(() => validateDesign(project({ ...node, [key]: style }))).toThrow()
  })

  it('未通过校验的输入也不能变成 CSS 或触发顶点访问器', () => {
    const value = 'url(invalid)'
    const points = [0, 0, 100, 0, 50, 100]
    Object.defineProperty(points, '0', { get: () => { throw Error('禁止调用') } })
    for (const candidate of [points, new Array(6), [0, 0, 100, 0, 50, NaN], [0, 0, 100, 0, 50, value]]) {
      expect(validShapePoints(candidate)).toBe(false)
      expect(shapeClip({ shapeMask: 'polygon', shapePoints: candidate as number[] })).not.toContain('url')
    }
    const bad = { imageFit: value, imageFocusX: value, imageZoom: value, shapeMask: value } as unknown as NodeStyle
    expect(shapeClip(bad)).toBeUndefined()
    expect(photoStyle(bad)).toEqual({ objectPosition: '50% 50%' })
    expect(photoStyle({})).toEqual({})
  })

  it('按值比较顶点，撤销、重做、复制不共享外部数组', () => {
    const node = makeNode('section')
    const doc = project(node)
    const history = createHistory(doc)
    const submit = (shapePoints: number[]) => history.dispatch('p', {
      type: 'patch', id: node.id, patch: { mobile: { shapeMask: 'polygon', shapePoints } },
    })
    const points = [...defaultPolygon] as number[]
    submit(points)
    const after = history.doc
    points[0] = 24
    const saved = after.pages[0].nodes[0]
    expect(saved.mobile?.shapePoints).toEqual(defaultPolygon)
    const copy = cloneForPaste(saved, after.pages[0])
    expect(copy.mobile?.shapePoints).not.toBe(saved.mobile?.shapePoints)
    submit([...defaultPolygon])
    expect(history.doc).toBe(after)
    history.undo()
    expect(history.doc).toBe(doc)
    history.redo()
    expect(history.doc).toBe(after)
  })

  it('预览继承取景，移动端可以显式取消蒙版；填入子层后不裁切交互内容', async () => {
    const node = makeNode('image')
    node.style = { shapeMask: 'diamond', imageFit: 'contain', imageFocusX: 30, imageZoom: 150 }
    node.mobile = { imageFocusY: 0, shapeMask: 'none' }
    const view = mount(CanvasSurface, { props: {
      page: project(node).pages[0], device: 'desktop', selectedId: null, preview: false,
      assets: { [node.asset!]: '/hero.jpg' },
    } })
    const image = view.get<HTMLElement>('.yk-canvas-image').element
    const photo = view.get<HTMLImageElement>('.yk-canvas-photo').element
    expect(image.style.clipPath).toBe(shapeClip(node.style))
    expect(image.style.overflow).toBe('clip')
    expect(photo.style.objectFit).toBe('contain')
    expect(photo.style.objectPosition).toBe('30% 50%')
    expect(photo.style.transform).toBe('scale(1.5)')
    await view.setProps({ device: 'mobile', preview: true })
    expect(image.style.clipPath).toBe('')
    expect(photo.style.objectPosition).toBe('30% 0%')
    expect(photo.alt).toBe(node.text)
    const section = makeNode('section')
    expect(nodeStyle(section, { shapeMask: 'rounded', shapeRadius: 0 }).clipPath).toBe('inset(0 round 0%)')
    section.children = [makeNode('button')]
    expect(nodeStyle(section, { shapeMask: 'circle' }).clipPath).toBeUndefined()
  })
})

describe('形状编辑器', () => {
  it('展开属性组时才加载，收起不改文档', async () => {
    const node = makeNode('image')
    const { pages } = project(node)
    const view = mount(InspectorPanel, {
      props: { node, pages, page: pages[0], device: 'mobile', assets: {}, variables: [] },
    })
    const trigger = view.get('[aria-label="图片裁剪与蒙版"]')
    expect(view.findComponent(ShapeControls).exists()).toBe(false)
    await trigger.trigger('click')
    await Promise.all([import('./ShapeControls.vue'), import('./TransformControls.vue')])
    await flushPromises()
    expect(view.findComponent(ShapeControls).exists()).toBe(true)
    await trigger.trigger('click')
    expect(view.emitted('patch')).toBeUndefined()
  })

  it('焦点键盘微调不固化另一轴的继承值', async () => {
    const view = mount(ShapeControls, {
      props: {
        image: true, asset: 'hero', assets: { hero: '/hero.webp' }, local: { width: 60 },
        values: { imageFocusY: 75, width: 60 },
      },
    })
    await view.get('[aria-label="图片焦点"]').trigger('keydown', { key: 'ArrowRight' })
    expect(view.emitted('change')).toEqual([[{ imageFocusX: 51, width: 60 }, undefined]])
  })

  it('键盘、增删顶点和分组恢复只更新当前断点', async () => {
    const local = { imageFocusX: 25, shapeRadius: 20, width: 62 }
    const inherited = { shapeMask: 'polygon' as const }
    const view = mount(ShapeControls, {
      props: { image: true, assets: {}, local, inherited, values: { ...local, ...inherited } },
    })
    const control = (name: string) => view.get('[aria-label="' + name + '"]')
    const last = () => view.emitted<[NodeStyle]>('change')?.at(-1)?.[0]
    await control('多边形顶点 1').trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    expect(last()).toEqual({ ...local, shapePoints: [60, ...defaultPolygon.slice(1)] })
    await control('插入顶点').trigger('click')
    expect(last()?.shapePoints?.slice(0, 4)).toEqual([50, 0, 75, 19])
    await view.setProps({ values: { ...last(), ...inherited } })
    await control('删除顶点').trigger('click')
    expect(last()?.shapePoints).toEqual(defaultPolygon)
    await control('恢复继承：图片裁剪').trigger('click')
    expect(last()).toEqual({ shapeRadius: 20, width: 62 })
    await control('恢复继承：形状蒙版').trigger('click')
    expect(last()).toEqual({ imageFocusX: 25, width: 62 })
  })
})
