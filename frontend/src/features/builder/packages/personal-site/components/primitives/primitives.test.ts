// @vitest-environment happy-dom

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { createPersonalSitePackage } from '../../index'
import { primitiveContracts } from './descriptors'
import { createComponentNode } from '../../../../canvas/createComponentNode'

const pkg = createPersonalSitePackage()
const leaves = ['content.image', 'content.heading', 'content.text', 'content.button']

async function preview(type: string, overrides: Record<string, unknown> = {}, content?: string) {
  const descriptor = pkg.editorComponents.get(type)
  expect(descriptor, type).toBeDefined()
  return mount(await descriptor!.preview(), {
    props: { ...descriptor!.defaultProps, ...overrides },
    slots: content ? { default: content } : {},
  })
}

describe('可组合卡片基础组件', () => {
  it('共享基础契约保持不可变，各编辑器实例拥有独立的组件元数据', () => {
    const shared = primitiveContracts.find(d => d.type === 'layout.card')!
    expect(Object.isFrozen(shared.slots.default!.accepts)).toBe(true)
    const first = createPersonalSitePackage()
    first.editorComponents.get('layout.card')!.slots.default!.accepts.length = 0
    first.editorComponents.get('content.image')!.defaultProps.src = '修改后的资源'
    expect(pkg.components.canPlace('content.image', 'layout.card', 'default')).toBe(true)
    expect(createPersonalSitePackage().editorComponents.get('content.image')!.defaultProps.src).toBe('/personal-site/v1/assets/project-atlas.svg')
  })

  it('新网格初始化可编辑的响应式列数与间距，旧网格保留原布局', async () => {
    const descriptor = pkg.editorComponents.get('layout.grid')!
    const grid = createComponentNode(descriptor, 'grid')
    expect(grid.props.flow).toBe('columns')
    expect(grid.responsive.columns).toEqual({ base: 1, desktop: 2 })
    expect(grid.responsive.gap).toEqual({ base: 16, desktop: 24 })
    const targets = descriptor.inspector.map(field => field.target)
    for (const property of ['columns', 'gap']) expect(targets).toContainEqual({ type: 'UpdateResponsiveValue', property })
    const comp = await descriptor.preview()
    expect(mount(comp, { props: grid.props }).attributes('data-flow')).toBe('columns')
    expect(mount(comp).attributes('data-flow')).toBe('stack')
  })

  it('卡片和独立内容可放入合法布局，每个属性都有中文编辑控件', () => {
    for (const type of ['layout.card', ...leaves]) {
      const descriptor = pkg.editorComponents.get(type)
      expect(descriptor, type).toBeDefined()
      expect(descriptor!.displayName).toMatch(/[\u4e00-\u9fff]/)
      for (const parent of ['layout.container', 'layout.grid', 'layout.slot', 'layout.stack']) {
        expect(pkg.components.canPlace(type, parent, 'default')).toBe(true)
      }
      for (const property of Object.keys(descriptor!.defaultProps)) {
        const field = descriptor!.inspector.find(field => field.target.type === 'UpdateProps' && field.target.property === property)
        expect(field?.label, property).toMatch(/[\u4e00-\u9fff]/)
      }
    }
    for (const type of [...leaves, 'project.instance']) expect(pkg.components.canPlace(type, 'layout.card', 'default')).toBe(true)
    expect(pkg.components.canPlace('layout.card', 'layout.card', 'default')).toBe(false)
    expect(pkg.editorComponents.get('project.instance')?.slots).toEqual({})
  })

  it('卡片展示子节点，标题级别与纯文本内容可编辑', async () => {
    expect((await preview('layout.card', {}, '春日工作札记')).text()).toBe('春日工作札记')
    expect((await preview('content.heading', { level: 'h3', text: '地图与路径' })).get('h3').text()).toBe('地图与路径')
    expect((await preview('content.text', { text: '<b>正文</b>' })).get('p').text()).toBe('<b>正文</b>')
  })

  it('图片支持包内资源 ID、路径与指定比例，跳过未知资源', async () => {
    const image = await preview('content.image', { src: 'project-atlas', aspectRatio: '1:1', alt: '地图' })
    expect(image.get('img').attributes('src')).toBe('/personal-site/v1/assets/project-atlas.svg')
    expect(image.get('img').attributes('alt')).toBe('地图')
    expect(image.get('img').element.style.aspectRatio).toBe('1 / 1')
    await image.setProps({ src: 'data:image/svg+xml,invalid' })
    expect(image.find('img').exists()).toBe(false)
    await image.setProps({ src: '/personal-site/v1/assets/unknown.svg' })
    expect(image.find('img').exists()).toBe(false)
  })

  it('按钮使用原生链接，无效地址仅显示按钮文案', async () => {
    const link = await preview('content.button', { href: '/projects', label: '浏览作品' })
    expect(link.get('a').attributes('href')).toBe('/projects')
    for (const href of ['https://example.org/work', 'mailto:hello@example.org', 'tel:+8613800000000']) {
      await link.setProps({ href })
      expect(link.get('a').attributes('href')).toBe(href)
    }
    for (const href of ['javascript:void(0)', '//example.org', 'https://user@example.org', '/\\example.org', 'https:example.org']) {
      await link.setProps({ href })
      expect(link.find('a').exists()).toBe(false)
      expect(link.text()).toBe('浏览作品')
    }
  })
})
