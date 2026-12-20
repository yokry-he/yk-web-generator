// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import CanvasSurface from './CanvasSurface.vue'
import type { DesignNode } from './model'

enableAutoUnmount(afterEach)

it('零内距的粗边框变体：按钮和外链都以含边框的图层为点击区域', async ({ onTestFinished }) => {
  // happy-dom 不排版，加载真实画布样式验证盒模型；实际边缘命中由浏览器验证。
  const sheet = document.createElement('style')
  sheet.textContent = readFileSync(resolve(import.meta.dirname, 'canvas.css'), 'utf8')
  document.head.append(sheet)
  onTestFinished(() => sheet.remove())
  const source: DesignNode = {
    id: 'btn',
    kind: 'button',
    text: 'OK',
    style: { padding: 0, buttonMode: 'selected' },
    children: [],
    reusable: true,
    variants: [{ id: 'thick', name: '粗边框', style: { borderWidth: 12, fontSize: 10 } }],
  }
  const instance: DesignNode = {
    id: 'copy',
    kind: 'instance',
    sourceId: source.id,
    variantId: 'thick',
    text: '',
    style: {},
    mobile: { buttonMode: 'disabled', borderWidth: 3 },
    children: [],
  }
  const link = { ...source, id: 'link', href: 'https://example.org/', style: { padding: 0, borderWidth: 4 } }
  const wrapper = mount(CanvasSurface, {
    attachTo: document.body,
    props: {
      page: { id: 'home', name: '首页', nodes: [instance, link] },
      sources: new Map([[source.id, source]]),
      selectedId: null,
      device: 'desktop',
      preview: true,
      assets: {},
    },
  })
  function check(selector: string, width: string) {
    const hit = wrapper.get<HTMLElement>(selector).element
    expect(hit.parentElement!.style.borderWidth).toBe(width)
    const css = getComputedStyle(hit)
    expect(css.boxSizing).toBe('content-box')
    expect([css.width, css.height]).toEqual(['100%', '100%'])
    expect(css.getPropertyValue('place-self')).toBe('unsafe center')
    expect(css.borderWidth).toBe('inherit')
    expect(css.borderStyle).toBe('inherit')
    expect(css.borderColor).toBe('transparent')
    expect(css.borderRadius).toBe('inherit')
  }
  check('button[aria-pressed="true"]', '12px')
  check('a.yk-canvas-link', '4px')
  await wrapper.setProps({ device: 'mobile' })
  check('button:disabled', '3px')
})
