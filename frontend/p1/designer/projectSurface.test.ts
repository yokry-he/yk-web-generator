// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { NButton, NInput } from 'naive-ui'
import { afterEach, expect, it } from 'vitest'
import Site from '../visitor/Site.vue'
import CanvasSurface from './CanvasSurface.vue'
import { DesignSources, projectSurface } from './designSystem'
import { makeInstance } from './instances'
import type { DesignPage, StyleToken } from './model'

enableAutoUnmount(afterEach)

const colors = {
  bg: '#101218', surface: '#202530', text: '#ffffff', muted: '#aabbcc', line: '#456789',
  primary: '#abcdef', on: '#001122',
}
const tokens: StyleToken[] = [
  ...Object.entries(colors).map(([name, value]) => ({ id: 'yk-theme-' + name, name, kind: 'color' as const, value })),
  { id: 'yk-theme-radius', name: '圆角', kind: 'radius', value: 0 },
]

it('仅完整且类型、取值都有效的项目主题生效', () => {
  expect(projectSurface()).toBeUndefined()
  expect(projectSurface(new Map())).toBeUndefined()
  for (const token of tokens) {
    const rest = tokens.filter((item) => item !== token)
    expect(projectSurface(new DesignSources(rest))).toBeUndefined()
    const invalid: StyleToken[] = token.kind === 'radius'
      ? [{ ...token, kind: 'spacing', value: 8 }, { ...token, value: 201 }, { ...token, value: NaN }]
      : [{ ...token, kind: 'fontFamily', value: 'sans' }, { ...token, kind: 'color', value: 'var(--ink)' }]
    for (const item of invalid) expect(projectSurface(new DesignSources([...rest, item]))).toBeUndefined()
  }
})

const page: DesignPage = {
  id: 'home', name: '首页',
  nodes: [
    { id: 'title', kind: 'heading', text: '标题', style: { color: '#123456', radius: 4 }, children: [] },
    {
      id: 'form', kind: 'form', text: '留言', style: {}, children: [],
      form: { fields: [{ id: 'name', kind: 'text', label: '姓名', required: true }], submit: '发送', success: '已收到' },
    },
  ],
}

it('画布切换主题与预览时保留节点内联样式，撤销后清除变量和表单覆盖', async () => {
  const view = mount(CanvasSurface, {
    props: { page, sources: new DesignSources(), assets: {}, device: 'desktop', preview: false, selectedId: null },
  })
  const style = (view.element as HTMLElement).style
  const titleStyle = () => view.get<HTMLElement>('[data-node-id="title"]').element.style.cssText
  const before = titleStyle()
  expect(style.getPropertyValue('--yk-theme-bg')).toBe('')
  await view.setProps({ sources: new DesignSources(tokens) })
  for (const [key, value] of Object.entries(colors)) expect(style.getPropertyValue('--yk-theme-' + key)).toBe(value)
  expect(style.getPropertyValue('--yk-theme-radius')).toBe('0px')
  expect(style.getPropertyValue('--yk-theme-scheme')).toBe('dark')
  expect(view.get('.form-block').attributes('data-scheme')).toBe('dark')
  expect(view.getComponent(NButton).props()).toMatchObject({ color: colors.primary, textColor: colors.on })
  expect(view.getComponent(NInput).props('themeOverrides')).toMatchObject({ textColor: colors.text })
  const light: StyleToken[] = [{ id: 'yk-theme-bg', name: '背景', kind: 'color', value: '#FFFFFF' }, ...tokens.slice(1)]
  await view.setProps({ preview: true, sources: new DesignSources(light) })
  expect(style.getPropertyValue('--yk-theme-scheme')).toBe('light')
  expect(titleStyle()).toBe(before)
  await view.setProps({ sources: new DesignSources(tokens.slice(1)) })
  expect(style.cssText).not.toContain('--yk-theme-')
  expect(view.get('.form-block').attributes('data-scheme')).toBeUndefined()
  expect(view.getComponent(NButton).props('color')).toBeUndefined()
  expect(view.getComponent(NInput).props('themeOverrides')).toBeUndefined()
})

it('关联实例不重复绘制底色，内部表单仍使用外层项目色', () => {
  const source = { ...page.nodes[1], reusable: true }
  const sources = new DesignSources(tokens)
  sources.set(source.id, source)
  const view = mount(CanvasSurface, {
    props: {
      page: { ...page, nodes: [makeInstance(source)] },
      sources, assets: {}, device: 'mobile', preview: true, selectedId: null,
    },
  })
  expect(view.classes()).toContain('yk-canvas-themed')
  expect(view.get('.yk-instance-surface').classes()).not.toContain('yk-canvas-themed')
  expect(view.getComponent(NButton).props('color')).toBe(colors.primary)
})

it('交付站的空白区域与画布使用同一项目底色', () => {
  const view = mount(Site, {
    props: { site: { name: '作品', design: { schemaVersion: 2, pages: [page], styleTokens: tokens }, builtins: [] } },
  })
  for (const selector of ['.site-body', '.yk-canvas-surface']) {
    expect(view.get<HTMLElement>(selector).element.style.getPropertyValue('--yk-theme-bg')).toBe(colors.bg)
  }
})
