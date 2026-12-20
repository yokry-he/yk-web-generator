// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeProject, snapshot } from '../studio'
import { freshProject } from '../recovery/backup'
import { planDelivery } from '../delivery/manifest'
import Site from '../visitor/Site.vue'
import { devices, previewPresets } from './breakpointPreview'
import { createHistory, makeNode, validateDesign } from './engine'
import { defaultBreakpoints, deviceForWidth } from './responsive'
import { inheritance } from './responsiveInheritance'
import type { Breakpoints, DesignDoc } from './model'

function documentWithGrid(): DesignDoc {
  const node = makeNode('section')
  node.style = { columns: 2, padding: 16 }
  node.tablet = { padding: 0 }
  node.mobile = { columns: 1 }
  node.children.push(makeNode('text'))
  return { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [node] }] }
}
const limits = { mobile: 640, tablet: 900, stackAt: 480 }
afterEach(() => vi.unstubAllGlobals())

describe('项目响应式断点', () => {
  it('兼容旧稿、命令不可变，批次与恢复默认各一步撤销', () => {
    const doc = documentWithGrid()
    const history = createHistory(doc)
    expect([700, 701, 1024, 1025].map((n) => deviceForWidth(n))).toEqual(['mobile', 'tablet', 'tablet', 'desktop'])
    history.dispatch('home', { type: 'breakpoints', value: defaultBreakpoints })
    expect(history.canUndo).toBe(false)
    const value = { ...limits }
    history.dispatch('home', { type: 'batch', commands: [{ type: 'breakpoints', value }] })
    value.mobile = 360
    expect(history.doc.breakpoints).toEqual(limits)
    expect(history.doc.pages).toBe(doc.pages)
    history.undo()
    expect(history.doc).toBe(doc)
    history.redo()
    history.dispatch('home', { type: 'breakpoints', value: defaultBreakpoints })
    expect(history.doc).not.toHaveProperty('breakpoints')
    history.undo()
    expect(history.doc.breakpoints).toEqual(limits)
  })
  it('文档与命令都拒绝越界、空区间、非法类型与额外字段', () => {
    const doc = documentWithGrid()
    const history = createHistory(doc)
    for (const value of [null, {}, [], { mobile: 640 }, { ...limits, mobile: 319 }, { ...limits, tablet: 2560 },
      { ...limits, tablet: 640 }, { ...limits, mobile: 901 }, { ...limits, tablet: 900.1 },
      { ...limits, mobile: '640' }, { ...limits, stackAt: 119 }, { ...limits, stackAt: 2561 },
      { ...limits, stackAt: 160.5 }, { ...limits, stackAt: null }, { ...limits, desktop: 1200 }]) {
      expect(() => validateDesign({ ...doc, breakpoints: value })).toThrow()
      expect(() => history.dispatch('home', { type: 'breakpoints', value: value as Breakpoints })).toThrow()
    }
    expect(history.canUndo).toBe(false)
  })
  it('对照栏预设覆盖边界，即使某一端只有一个可用宽度', () => {
    for (const config of [limits, { mobile: 320, tablet: 321 }, { mobile: 2558, tablet: 2559 }]) {
      const presets = previewPresets(config)
      const all = devices.flatMap((device) => {
        const { sizes, width } = presets[device]
        expect(sizes).toContain(width)
        expect(sizes.every((n) => deviceForWidth(n, config) === device)).toBe(true)
        return sizes
      })
      expect(all).toEqual(expect.arrayContaining([config.mobile, config.mobile + 1, config.tablet, config.tablet + 1]))
      expect(new Set(all).size).toBe(all.length)
    }
  })
  it('平板、移动分别继承桌面，显式 0 仍为本端覆盖', () => {
    expect(inheritance(documentWithGrid().pages[0].nodes[0])?.branches).toEqual([
      { device: 'tablet', inherited: ['columns'], overrides: ['padding'] },
      { device: 'mobile', inherited: ['padding'], overrides: ['columns'] },
    ])
  })
  it('离线项目备份、工程快照和访客端共享阈值，容器重排可逆且卸载后断开监听', async () => {
    const project = makeProject('响应式', 2, 'form')
    project.pages = ['首页']
    project.design = { ...documentWithGrid(), breakpoints: limits }
    const copy = freshProject(snapshot(project), '新项目', false)
    const { site } = planDelivery(copy)
    expect(site.design.breakpoints).toEqual(limits)
    let notify: (width: number) => void = () => {}
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      disconnect = disconnect
      constructor(private callback: (entries: unknown[]) => void) {}
      observe(element: Element) {
        if (element.classList.contains('yk-canvas-section'))
          notify = (width) => this.callback([{ contentRect: { width } }])
      }
    })
    vi.stubGlobal('innerWidth', 641)
    const wrapper = mount(Site, { props: { site } })
    await nextTick()
    const grid = wrapper.get('.yk-canvas-section')
    expect(grid.attributes('data-columns')).toBe('2')
    expect(grid.attributes('style')).toContain('padding: 0px')
    notify(480)
    await nextTick()
    expect(grid.attributes('data-flow')).toBe('column')
    notify(481)
    await nextTick()
    expect(grid.attributes('data-flow')).toBe('grid')
    vi.stubGlobal('innerWidth', 640)
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(grid.attributes('data-columns')).toBe('1')
    expect(grid.attributes('style')).toContain('padding: 16px')
    expect(disconnect).toHaveBeenCalled()
    wrapper.unmount()
  })
})
