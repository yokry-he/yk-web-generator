// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import { createPersonalSitePackage } from './index'
import {
  createVisitorThemePreference,
  PERSONAL_SITE_VISITOR_THEME_KEY,
} from './runtime/theme'

afterEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('personal-site accessibility and resilient runtime', () => {
  it('persists an explicit visitor theme and restores it for a later mount', () => {
    const firstRoot = document.createElement('main')
    const first = createVisitorThemePreference({
      root: firstRoot,
      storage: localStorage,
      projectThemeId: 'editorial-minimal',
      systemDark: false,
    })
    first.select('lavender-glass')
    expect(localStorage.getItem(PERSONAL_SITE_VISITOR_THEME_KEY)).toBe('lavender-glass')
    first.dispose()

    const secondRoot = document.createElement('main')
    const second = createVisitorThemePreference({
      root: secondRoot,
      storage: localStorage,
      projectThemeId: 'citrus-grid',
      systemDark: false,
    })
    expect(second.themeId).toBe('lavender-glass')
    expect(secondRoot.dataset.theme).toBe('lavender-glass')
    second.dispose()
  })

  it('still switches the current session when storage rejects setItem', () => {
    const root = document.createElement('main')
    const preference = createVisitorThemePreference({
      root,
      storage: {
        getItem: () => null,
        setItem: () => { throw new DOMException('blocked', 'SecurityError') },
      },
      projectThemeId: 'editorial-minimal',
      systemDark: false,
    })
    expect(() => preference.select('lavender-glass')).not.toThrow()
    expect(preference.themeId).toBe('lavender-glass')
    expect(root.dataset.theme).toBe('lavender-glass')
    preference.dispose()
  })

  it('mounts long content without losing semantic focus targets', async () => {
    const descriptor = createPersonalSitePackage().editorComponents.get('site-header')!
    const Header = await descriptor.preview()
    const wrapper = mount(Header, {
      props: {
        brand: '超长个人品牌名称'.repeat(40),
        navItems: [
          { label: '项目与案例'.repeat(30), to: '/projects' },
          { label: '联系我'.repeat(30), to: '/contact' },
        ],
      },
      attachTo: document.body,
      global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
    })

    const links = wrapper.findAll('a')
    expect(links.map((link) => link.attributes('href'))).toEqual(['/', '/projects', '/contact'])
    links[1]!.element.focus()
    expect(document.activeElement).toBe(links[1]!.element)
    expect(wrapper.text()).toContain('超长个人品牌名称')
    wrapper.unmount()
  })

  it('uses static controllers for reduced motion/WebGL fallback and stabilizes repeated mount/dispose', async () => {
    const registry = (await import('./effects/registry')).createPersonalEffectRegistry()
    const resolved = registry.resolveBackground(['particle-field'], {
      reducedMotion: true,
      pointer: 'none',
      hover: false,
      performanceTier: 1,
    })
    expect(resolved[0]!.mode).toBe('static')
    const createController = await resolved[0]!.load()
    const listeners = new Set<EventListener>()
    const environment = {
      IntersectionObserver: class { observe() {}; disconnect() {} },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => undefined,
      setTimeout: () => 1,
      clearTimeout: () => undefined,
      addEventListener: (_target: EventTarget, _type: string, listener: EventListener) => { listeners.add(listener) },
      removeEventListener: (_target: EventTarget, _type: string, listener: EventListener) => { listeners.delete(listener) },
    }
    for (let index = 0; index < 20; index += 1) {
      const controller = createController({ environment })
      controller.mount(document.createElement('div'))
      controller.dispose()
      expect(controller.state).toBe('disposed')
    }
    expect(listeners.size).toBe(0)
  })
})
