// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import {
  createApp,
  defineComponent,
  h,
  markRaw,
  nextTick,
  type Component,
} from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { NDropdown, NInput } from 'naive-ui'

import {
  ComponentRegistry,
  createFixtureRegistry,
  type ComponentDescriptor,
} from '../core/registry'
import { createBuilderFixture } from '../core/fixtures'
import { createProjectInstance } from '../core/projectComponents'
import type {
  BuilderDocument,
  BuilderNode,
  BuilderPage,
} from '../core/types'
import { createTestTemplatePackage } from '../packages/testPackage'
import type {
  EditorComponentDescriptor,
  TemplatePackage,
} from '../packages/types'
import BuilderCanvas from './BuilderCanvas.vue'
import BuilderComponentBrowser from './BuilderComponentBrowser.vue'
import BuilderLayers from './BuilderLayers.vue'
import BuilderPagesPanel from './BuilderPagesPanel.vue'
import {
  BUILDER_LAYER_MAX_INDENT,
  BUILDER_LAYER_RENDER_LIMIT,
  buildVisibleLayerEntries,
} from './layerTree'

function slotPreview(name: string): Component {
  return defineComponent({
    name,
    setup: (_, { slots }) => () => h('div', { class: name }, slots.default?.()),
  })
}

function builderNode(
  id: string,
  componentType = 'layout.container',
): BuilderNode {
  return {
    id,
    kind: componentType === 'personal-hero' ? 'component' : 'container',
    componentType,
    componentVersion: 1,
    props: {},
    styles: {},
    responsive: {},
    effects: [],
    bindings: {},
    visibility: { base: true },
    editor: { locked: false, label: id },
    children: { default: [] },
  }
}

function nonFailingCanvasFixture() {
  const props = canvasFixture()
  for (const [type, descriptor] of props.templatePackage.editorComponents) {
    props.templatePackage.editorComponents.set(type, {
      ...descriptor,
      preview: async () => slotPreview(type.replace('.', '-')),
    })
  }
  return props
}

function canvasFixture(): {
  document: BuilderDocument
  page: BuilderPage
  templatePackage: TemplatePackage
  selectedNodeId: string | null
} {
  const document = createBuilderFixture()
  const fixtureRegistry = createFixtureRegistry()
  const descriptors = fixtureRegistry.list().map((descriptor) => {
    const copy = structuredClone(descriptor) as ComponentDescriptor
    if (copy.type === 'content.hero') copy.type = 'personal-hero'
    copy.allowedParents = copy.allowedParents.map((type) =>
      type === 'content.hero' ? 'personal-hero' : type,
    )
    for (const slot of Object.values(copy.slots)) {
      slot.accepts = slot.accepts.map((type) =>
        type === 'content.hero' ? 'personal-hero' : type,
      )
    }
    return copy
  })
  const registry = new ComponentRegistry()
  for (const effect of fixtureRegistry.listEffects()) registry.registerEffect(effect)
  const editorComponents = new Map<string, EditorComponentDescriptor>()
  for (const descriptor of descriptors) {
    registry.register(descriptor)
    editorComponents.set(descriptor.type, {
      ...descriptor,
      displayName: descriptor.type,
      category: descriptor.type.startsWith('layout.') ? 'layout' : 'content',
      inspector: [],
      preview:
        descriptor.type === 'personal-hero'
          ? async () =>
              defineComponent({
                name: 'FailingPersonalHero',
                setup: () => () => {
                  throw new Error('secret stack and internal cause')
                },
              })
          : async () => slotPreview(descriptor.type.replace('.', '-')),
    })
  }
  registry.validateConfiguration()
  const hero = document.pages[0]!.root.children.default[0]!.children.default[0]!
    .children.default[0]!
  hero.componentType = 'personal-hero'
  document.pages[0]!.root.id = 'main-container'
  const protocol = createTestTemplatePackage()
  return {
    document,
    page: document.pages[0]!,
    templatePackage: {
      id: 'canvas-test',
      version: '1.0.0',
      components: registry,
      editorComponents,
      themeIds: ['default'],
      catalog: protocol.catalog,
      runtime: protocol.runtime,
    },
    selectedNodeId: null,
  }
}

function appendWorkPage(document: BuilderDocument): BuilderPage {
  const page = structuredClone(document.pages[0]!)
  page.id = 'work-page'
  page.key = 'work'
  page.title = 'Work'
  page.routePath = '/work'
  page.sortOrder = 1
  const stack: BuilderNode[] = [page.root]
  while (stack.length > 0) {
    const node = stack.pop()!
    node.id = `work-${node.id}`
    for (const children of Object.values(node.children)) stack.push(...children)
  }
  document.pages.push(page)
  return page
}

function domRect(
  left: number,
  top: number,
  width: number,
  height: number,
): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }
}

describe('BuilderCanvas', () => {
  it('在画布中点项目组件的内部链接选中实例，在预览中打开目标页', async () => {
    const props = nonFailingCanvasFixture()
    const children = props.page.root.children.default[0]!.children.default[0]!.children.default
    const definition = { name: '产品链接', fields: [], root: children[0]! }
    children[0] = createProjectInstance('product', 'product-link')
    const descriptor = props.templatePackage.editorComponents.get('personal-hero')!
    props.templatePackage.editorComponents.set('personal-hero', {
      ...descriptor,
      preview: async () => defineComponent({
        setup: () => () => h('a', { href: '/work' }, '查看产品'),
      }),
    })
    const wrapper = mount(BuilderCanvas, {
      props: { ...props, navigationMode: 'host', projectComponents: { product: definition } },
    })
    await flushPromises()
    await wrapper.get('a').trigger('click')
    expect(wrapper.emitted('select')).toEqual([['product-link']])
    expect(wrapper.emitted('navigate')).toBeUndefined()
    await wrapper.setProps({ interactive: false })
    await wrapper.get('a').trigger('click')
    expect(wrapper.emitted('navigate')).toEqual([['/work']])
    wrapper.unmount()
  })

  it('delegates internal links to a host router while preventing unsafe or app-router navigation', async () => {
    const props = nonFailingCanvasFixture()
    const descriptor = props.templatePackage.editorComponents.get('personal-hero')!
    props.templatePackage.editorComponents.set('personal-hero', {
      ...descriptor,
      preview: async () => defineComponent({
        setup: () => () => h('div', [
          h('a', { href: '/work', 'data-internal-link': '' }, 'Work'),
          h('a', { href: 'https://example.test/', target: '_blank', rel: 'noopener noreferrer', 'data-external-link': '' }, 'External'),
          h('a', { href: 'javascript:alert(1)', 'data-unsafe-link': '' }, 'Unsafe'),
		  h('a', { href: 'work', 'data-relative-link': '' }, 'Relative'),
		  h('a', { href: '\\work', 'data-backslash-link': '' }, 'Backslash'),
		  h('a', { href: '//example.test/work', 'data-protocol-relative-link': '' }, 'Protocol relative'),
        ]),
      }),
    })
    const wrapper = mount(BuilderCanvas, { props: { ...props, navigationMode: 'host' } })
    await flushPromises()

    const internal = wrapper.get('[data-internal-link]').element
    // 这里要断言原生 dispatchEvent 的取消结果，不能用 trigger。Vue 的嵌套捕获监听
    // 会忽略与挂载同毫秒的事件；等挂载时间戳过去再模拟用户点击。
    const mountedAt = Date.now()
    await vi.waitUntil(() => Date.now() > mountedAt, { interval: 1 })
    expect(internal.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false)
    expect(wrapper.emitted('navigate')).toEqual([['/work']])
    for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const) {
      expect(internal.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        [modifier]: true,
      })), `${modifier} internal navigation`).toBe(false)
      expect(wrapper.emitted('navigate')).toEqual([['/work']])
    }
    expect(wrapper.get('[data-unsafe-link]').element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false)
	for (const selector of ['[data-relative-link]', '[data-backslash-link]', '[data-protocol-relative-link]']) {
		expect(wrapper.get(selector).element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false)
	}
    expect(wrapper.get('[data-external-link]').attributes()).toMatchObject({
      href: 'https://example.test/',
      target: '_blank',
      rel: 'noopener noreferrer',
    })

    await wrapper.setProps({ navigationMode: 'native' })
    expect(internal.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(true)
    expect(wrapper.emitted('navigate')).toEqual([['/work']])
    wrapper.unmount()
  })

  it('keeps the document theme authoritative over saved visitor preferences', async () => {
    localStorage.setItem('yk.personal-site.theme', 'alternate')
    const props = nonFailingCanvasFixture()
    const wrapper = mount(BuilderCanvas, { props: { ...props, themeId: 'default' } })
    await flushPromises()
    expect(wrapper.get('[data-builder-output]').attributes('data-theme')).toBe('default')
    expect(wrapper.find('[data-theme-switcher]').exists()).toBe(false)
    wrapper.unmount()
    localStorage.clear()
  })

  it('owns package theme preference switching and cleanup', async () => {
    const props = nonFailingCanvasFixture()
    const select = vi.fn()
    const dispose = vi.fn()
    const createPreference = vi.fn(({ root, projectThemeId }: { root: HTMLElement; projectThemeId: string }) => {
      root.setAttribute('data-theme', projectThemeId)
      return {
        themeId: projectThemeId,
        preference: projectThemeId,
        select,
        dispose,
      }
    })
    props.templatePackage.catalog = {
      ...props.templatePackage.catalog,
      themes: [...props.templatePackage.catalog.themes, {
        id: 'alternate', name: 'Alternate', mode: 'dark', motionScale: 1, backgroundEffect: null, tokens: {},
      }],
    }
    props.templatePackage.themeIds = [...props.templatePackage.themeIds, 'alternate']
    props.templatePackage.runtime.themes.createPreference = createPreference

    const wrapper = mount(BuilderCanvas, { attachTo: document.body, props: { ...props, themeId: 'alternate', visitorThemeSwitcher: true } })
    await flushPromises()
    expect(createPreference).toHaveBeenCalledWith(expect.objectContaining({ projectThemeId: 'alternate' }))
    expect(wrapper.get('[data-builder-output]').attributes('data-theme')).toBe('alternate')

    const selectElement = wrapper.get('[data-theme-switcher] select')
    ;(selectElement.element as HTMLSelectElement).focus()
    await selectElement.trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(selectElement.element)
    expect((selectElement.element as HTMLSelectElement).value).toBe('default')
    expect(select).toHaveBeenCalledWith('default')
    expect(wrapper.emitted('apply-theme')?.[0]).toEqual(['default'])
    wrapper.unmount()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('mounts package effects, disposes them on node changes, and exposes failure fallback', async () => {
    const props = nonFailingCanvasFixture()
    const target = props.page.root.children.default[0]!.children.default[0]!.children.default[0]!
    target.effects = [{ id: 'runtime-effect', enabled: true, intensity: 'medium', options: {} }]
    const mountEffect = vi.fn()
    const disposeEffect = vi.fn()
    const resolveEffect = vi.fn(() => [{
      id: 'runtime-effect',
      mode: 'enhanced' as const,
      fallback: 'static',
      create: async () => ({
        state: 'idle' as const,
        mount: mountEffect,
        pause: vi.fn(),
        resume: vi.fn(),
        dispose: disposeEffect,
      }),
    }])
    props.templatePackage.runtime.effects.resolve = resolveEffect
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()

    const effectRoot = wrapper.get('[data-builder-node-id="hero-main"]')
    expect(resolveEffect).toHaveBeenCalledWith(
      'personal-hero',
      ['runtime-effect'],
      expect.objectContaining({ performanceTier: 3 }),
    )
    expect(mountEffect).toHaveBeenCalledWith(effectRoot.element)

    const changedPage = structuredClone(props.page)
    changedPage.root.children.default[0]!.children.default[0]!.children.default[0]!.effects = []
    await wrapper.setProps({ page: changedPage })
    await flushPromises()
    expect(disposeEffect).toHaveBeenCalledTimes(1)
    wrapper.unmount()

    const failed = nonFailingCanvasFixture()
    failed.page.root.children.default[0]!.children.default[0]!.children.default[0]!.effects = [
      { id: 'failed-effect', enabled: true, intensity: 'medium', options: {} },
    ]
    failed.templatePackage.runtime.effects.resolve = () => [{
      id: 'failed-effect', mode: 'enhanced', fallback: 'static', create: async () => { throw new Error('WebGL unavailable') },
    }]
    const failedWrapper = mount(BuilderCanvas, { props: failed })
    await flushPromises()
    expect(failedWrapper.get('[data-builder-node-id="hero-main"]').attributes('data-effect-fallback')).toBe('failed-effect')
    failedWrapper.unmount()
  })

  it('disposes a controller whose mount partially allocates then throws', async () => {
    const props = nonFailingCanvasFixture()
    const target = props.page.root.children.default[0]!.children.default[0]!.children.default[0]!
    target.effects = [{ id: 'partial', enabled: true, intensity: 'medium', options: {} }]
    const listener = () => undefined
    const remove = vi.spyOn(window, 'removeEventListener')
    const request = vi.spyOn(window, 'requestAnimationFrame')
    const cancel = vi.spyOn(window, 'cancelAnimationFrame')
    let frameId: number | undefined
    const frameCallback: FrameRequestCallback = () => undefined
    const dispose = vi.fn(() => {
      window.removeEventListener('resize', listener)
      if (frameId !== undefined) window.cancelAnimationFrame(frameId)
    })
    props.templatePackage.runtime.effects.resolve = () => [{
      id: 'partial', mode: 'enhanced', fallback: 'static',
      create: async () => ({ state: 'idle', pause: vi.fn(), resume: vi.fn(), dispose, mount: () => {
        window.addEventListener('resize', listener)
        frameId = window.requestAnimationFrame(frameCallback)
        throw new Error('partial mount')
      } }),
    }]
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('resize', listener)
    expect(request).toHaveBeenCalledWith(frameCallback)
    expect(frameId).toBeDefined()
    expect(cancel).toHaveBeenCalledWith(frameId)
    expect(wrapper.get('[data-builder-node-id="hero-main"]').attributes('data-effect-fallback')).toBe('partial')
    wrapper.unmount()
    expect(dispose).toHaveBeenCalledTimes(1)
    remove.mockRestore()
    request.mockRestore()
    cancel.mockRestore()
  })

  it('does not publish a stale fallback after an obsolete effect create rejects', async () => {
    const props = nonFailingCanvasFixture()
    const target = props.page.root.children.default[0]!.children.default[0]!.children.default[0]!
    target.effects = [{ id: 'slow', enabled: true, intensity: 'medium', options: {} }]
    let rejectCreate!: (reason: Error) => void
    props.templatePackage.runtime.effects.resolve = () => [{
      id: 'slow', mode: 'enhanced', fallback: 'static',
      create: () => new Promise((_resolve, reject) => { rejectCreate = reject }),
    }]
    const wrapper = mount(BuilderCanvas, { props })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(rejectCreate).toBeTypeOf('function')
    const changed = structuredClone(props.page)
    changed.root.children.default[0]!.children.default[0]!.children.default[0]!.effects = []
    await wrapper.setProps({ page: changed })
    rejectCreate(new Error('late failure'))
    await flushPromises()
    expect(wrapper.get('[data-builder-node-id="hero-main"]').attributes('data-effect-fallback')).toBeUndefined()
    wrapper.unmount()
  })

  it('selects by node ID without editor chrome in output markup', async () => {
    const props = canvasFixture()
    props.templatePackage.editorComponents.set('personal-hero', {
      ...props.templatePackage.editorComponents.get('personal-hero')!,
      preview: async () => slotPreview('personal-hero'),
    })
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()

    await wrapper.get('[data-builder-node-id="hero-main"]').trigger('click')

    expect(wrapper.emitted('select')?.[0]).toEqual(['hero-main'])
    expect(
      wrapper.get('[data-builder-output]').find('[data-editor-handle]').exists(),
    ).toBe(false)
    wrapper.unmount()
  })

  it('renders selection chrome as an output sibling and cleans global listeners', async () => {
    const props = canvasFixture()
    props.templatePackage.editorComponents.set('personal-hero', {
      ...props.templatePackage.editorComponents.get('personal-hero')!,
      preview: async () => slotPreview('personal-hero'),
    })
    props.selectedNodeId = 'hero-main'
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 20))

    const output = wrapper.get('[data-builder-output]')
    const chrome = wrapper.get('[data-editor-chrome]')
    expect(output.find('[data-editor-chrome]').exists()).toBe(false)
    expect(chrome.element.parentElement).toBe(output.element.parentElement)
    expect(chrome.findAll('[data-editor-handle]')).toHaveLength(4)

    wrapper.unmount()
    expect(removeListener).toHaveBeenCalledWith(
      'scroll',
      expect.any(Function),
      true,
    )
    expect(removeListener).toHaveBeenCalledWith('resize', expect.any(Function))
    removeListener.mockRestore()
  })

  it('keeps stable resize observations and coalesces observer callbacks', async () => {
    let resizeCallback: ResizeObserverCallback | undefined
    const observed = new Set<Element>()
    const observe = vi.fn((element: Element) => observed.add(element))
    const unobserve = vi.fn((element: Element) => observed.delete(element))
    const disconnect = vi.fn(() => observed.clear())
    class ControlledResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback
      }
      observe = observe
      unobserve = unobserve
      disconnect = disconnect
    }
    vi.stubGlobal('ResizeObserver', ControlledResizeObserver)

    let frameId = 0
    const frames = new Map<number, FrameRequestCallback>()
    const requestFrame = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        frameId += 1
        frames.set(frameId, callback)
        return frameId
      })
    const cancelFrame = vi
      .spyOn(window, 'cancelAnimationFrame')
      .mockImplementation((id) => {
        frames.delete(id)
      })
    const flushFrames = async () => {
      for (let cycle = 0; cycle < 10 && frames.size > 0; cycle += 1) {
        const pending = [...frames.values()]
        frames.clear()
        for (const callback of pending) callback(0)
        await nextTick()
      }
    }

    const props = canvasFixture()
    props.templatePackage.editorComponents.set('personal-hero', {
      ...props.templatePackage.editorComponents.get('personal-hero')!,
      preview: async () => slotPreview('personal-hero'),
    })
    props.selectedNodeId = 'hero-main'
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()
    await flushFrames()

    const viewport = wrapper.element
    const output = wrapper.get('[data-builder-output]').element
    const target = wrapper.get('[data-builder-node-id="hero-main"]').element
    expect(observed).toEqual(new Set([viewport, output, target]))
    expect(disconnect).not.toHaveBeenCalled()

    const requestCount = requestFrame.mock.calls.length
    resizeCallback?.([], {} as ResizeObserver)
    resizeCallback?.([], {} as ResizeObserver)
    expect(requestFrame).toHaveBeenCalledTimes(requestCount + 1)
    expect(observe).toHaveBeenCalledTimes(3)
    expect(unobserve).not.toHaveBeenCalled()

    await wrapper.setProps({ selectedNodeId: null })
    await flushFrames()
    expect(observed).toEqual(new Set([viewport, output]))
    expect(unobserve).toHaveBeenCalledTimes(1)
    expect(unobserve).toHaveBeenCalledWith(target)

    wrapper.unmount()
    expect(disconnect).toHaveBeenCalledTimes(1)
    requestFrame.mockRestore()
    cancelFrame.mockRestore()
    vi.unstubAllGlobals()
  })

  it('contains one component failure while rendering its real sibling', async () => {
    const props = canvasFixture()
    const descriptor = props.templatePackage.editorComponents.get('personal-hero')!
    props.templatePackage.editorComponents.set('personal-hero', {
      ...descriptor,
      preview: async () =>
        defineComponent({
          name: 'ConditionalPersonalHero',
          props: { fail: Boolean },
          setup: (previewProps) => () => {
            if (previewProps.fail) throw new Error('secret stack and internal cause')
            return h('div', { 'data-good-sibling': '' }, 'Good sibling')
          },
        }),
    })
    const container = props.page.root.children.default[0]!.children.default[0]!
    const failing = container.children.default[0]!
    failing.props = { ...failing.props, fail: true }
    const good = structuredClone(failing)
    good.id = 'good-sibling'
    good.props = { ...good.props, fail: false }
    container.children.default.push(good)
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('personal-hero')
    expect(wrapper.get('[role="alert"]').text()).not.toContain('secret stack')
    expect(wrapper.get('[data-builder-node-id="good-sibling"]')).toBeDefined()
    expect(wrapper.get('[data-good-sibling]').text()).toBe('Good sibling')
    wrapper.unmount()
  })

  it('recovers a failed preview after immutable props are corrected', async () => {
    const props = canvasFixture()
    const descriptor = props.templatePackage.editorComponents.get('personal-hero')!
    props.templatePackage.editorComponents.set('personal-hero', {
      ...descriptor,
      preview: async () =>
        defineComponent({
          props: { fail: Boolean },
          setup: (previewProps) => () => {
            if (previewProps.fail) throw new Error('private failure detail')
            return h('div', { 'data-recovered-preview': '' }, 'Recovered')
          },
        }),
    })
    const failingHero = props.page.root.children.default[0]!.children.default[0]!
      .children.default[0]!
    failingHero.props = { ...failingHero.props, fail: true }
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('personal-hero')

    const correctedPage = structuredClone(props.page)
    correctedPage.root.children.default[0]!.children.default[0]!.children.default[0]!
      .props = { ...failingHero.props, fail: false }
    await wrapper.setProps({ page: correctedPage })
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('[data-recovered-preview]').text()).toBe('Recovered')
    wrapper.unmount()
  })

  it('recovers and reloads when a same-version template package is replaced', async () => {
    const props = canvasFixture()
    const originalLoader = vi.fn(
      props.templatePackage.editorComponents.get('personal-hero')!.preview,
    )
    props.templatePackage.editorComponents.set('personal-hero', {
      ...props.templatePackage.editorComponents.get('personal-hero')!,
      preview: originalLoader,
    })
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('personal-hero')

    const replacementLoader = vi.fn(async () => slotPreview('replacement-hero'))
    const replacementPackage: TemplatePackage = {
      ...props.templatePackage,
      editorComponents: new Map(props.templatePackage.editorComponents),
    }
    replacementPackage.editorComponents.set('personal-hero', {
      ...replacementPackage.editorComponents.get('personal-hero')!,
      preview: replacementLoader,
    })
    await wrapper.setProps({ templatePackage: replacementPackage })
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('.replacement-hero').exists()).toBe(true)
    expect(originalLoader).toHaveBeenCalledTimes(1)
    expect(replacementLoader).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('reuses one async preview loader across sibling nodes', async () => {
    const props = nonFailingCanvasFixture()
    const descriptor = props.templatePackage.editorComponents.get('personal-hero')!
    const loader = vi.fn(async () => slotPreview('cached-personal-hero'))
    props.templatePackage.editorComponents.set('personal-hero', {
      ...descriptor,
      preview: loader,
    })
    const container = props.page.root.children.default[0]!.children.default[0]!
    const sibling = structuredClone(container.children.default[0]!)
    sibling.id = 'hero-sibling'
    container.children.default.push(sibling)

    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()

    expect(wrapper.findAll('.cached-personal-hero')).toHaveLength(2)
    expect(loader).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('remeasures selection after a delayed ancestor inserts the target', async () => {
    const props = nonFailingCanvasFixture()
    let resolveContainer: ((component: Component) => void) | undefined
    const delayedContainer = new Promise<Component>((resolve) => {
      resolveContainer = resolve
    })
    const descriptor = props.templatePackage.editorComponents.get('layout.container')!
    props.templatePackage.editorComponents.set('layout.container', {
      ...descriptor,
      preview: () => delayedContainer,
    })
    props.selectedNodeId = 'hero-main'
    const wrapper = mount(BuilderCanvas, { props })
    await flushPromises()
    expect(wrapper.find('[data-builder-node-id="hero-main"]').exists()).toBe(false)
    expect(wrapper.find('[data-editor-chrome]').exists()).toBe(false)

    resolveContainer?.(slotPreview('delayed-container'))
    await flushPromises()
    const target = wrapper.get('[data-builder-node-id="hero-main"]').element as HTMLElement
    vi.spyOn(wrapper.element, 'getBoundingClientRect').mockReturnValue({
      left: 10,
      top: 20,
      width: 500,
      height: 500,
      right: 510,
      bottom: 520,
      x: 10,
      y: 20,
      toJSON: () => ({}),
    })
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
      left: 40,
      top: 70,
      width: 120,
      height: 80,
      right: 160,
      bottom: 150,
      x: 40,
      y: 70,
      toJSON: () => ({}),
    })
    wrapper.get('[data-builder-output]').element.append(document.createTextNode(''))
    await new Promise((resolve) => setTimeout(resolve, 20))

    const chrome = wrapper.get('[data-editor-chrome]')
    expect(chrome.attributes('style')).toContain('left: 30px')
    expect(chrome.attributes('style')).toContain('top: 50px')
    wrapper.unmount()
  })

  it.each([
    {
      scale: 0.5,
      host: domRect(10, 20, 500, 500),
      target: domRect(30, 45, 60, 40),
      expectedLeft: 47,
      expectedTop: 61,
    },
    {
      scale: 1.5,
      host: domRect(10, 20, 750, 750),
      target: domRect(55, 80, 180, 120),
      expectedLeft: 37,
      expectedTop: 51,
    },
  ])(
    'converts physical selection geometry to unscaled canvas coordinates at $scale scale',
    async ({ scale, host, target, expectedLeft, expectedTop }) => {
      const props = nonFailingCanvasFixture()
      props.selectedNodeId = 'hero-main'
      const wrapper = mount(BuilderCanvas, { props: { ...props, scale } })
      await flushPromises()

      const viewport = wrapper.element as HTMLElement
      const selected = wrapper.get(
        '[data-builder-node-id="hero-main"]',
      ).element as HTMLElement
      vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(host)
      vi.spyOn(selected, 'getBoundingClientRect').mockReturnValue(target)
      Object.defineProperty(viewport, 'scrollLeft', {
        configurable: true,
        value: 7,
      })
      Object.defineProperty(viewport, 'scrollTop', {
        configurable: true,
        value: 11,
      })

      window.dispatchEvent(new Event('scroll'))
      await new Promise((resolve) => setTimeout(resolve, 20))

      const chrome = wrapper.get('[data-editor-chrome]')
      expect(chrome.attributes('style')).toContain(`left: ${expectedLeft}px`)
      expect(chrome.attributes('style')).toContain(`top: ${expectedTop}px`)
      expect(chrome.attributes('style')).toContain('width: 120px')
      expect(chrome.attributes('style')).toContain('height: 80px')
      expect((chrome.element as HTMLElement).style.transform).toBe('')
      wrapper.unmount()
    },
  )

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'falls back to unscaled geometry for invalid scale %s',
    async (scale) => {
      const props = nonFailingCanvasFixture()
      props.selectedNodeId = 'hero-main'
      const wrapper = mount(BuilderCanvas, { props: { ...props, scale } })
      await flushPromises()

      const viewport = wrapper.element as HTMLElement
      const selected = wrapper.get(
        '[data-builder-node-id="hero-main"]',
      ).element as HTMLElement
      vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(
        domRect(10, 20, 500, 500),
      )
      vi.spyOn(selected, 'getBoundingClientRect').mockReturnValue(
        domRect(40, 70, 120, 80),
      )

      window.dispatchEvent(new Event('scroll'))
      await new Promise((resolve) => setTimeout(resolve, 20))

      const style = wrapper.get('[data-editor-chrome]').attributes('style')
      expect(style).toContain('left: 30px')
      expect(style).toContain('top: 50px')
      expect(style).toContain('width: 120px')
      expect(style).toContain('height: 80px')
      wrapper.unmount()
    },
  )

  it('bounds 6000-deep and 6000-wide canvas trees without recursive overflow', async () => {
    const deep = nonFailingCanvasFixture()
    deep.page.root.children = { default: [] }
    let parent = deep.page.root
    for (let index = 1; index < 6000; index += 1) {
      const child = builderNode(`deep-${index}`)
      parent.children.default = [child]
      parent = child
    }
    const DeepHarness = defineComponent({
      setup: () => () =>
        h(BuilderCanvas, {
          page: deep.page,
          templatePackage: deep.templatePackage,
          selectedNodeId: deep.selectedNodeId,
        }),
    })
    const deepWrapper = mount(DeepHarness)
    await flushPromises()
    expect(deepWrapper.findAll('[data-builder-node-id]').length).toBeLessThanOrEqual(
      130,
    )
    expect(deepWrapper.get('[data-render-truncated]').attributes('role')).toBe(
      'status',
    )
    deepWrapper.unmount()

    const wide = nonFailingCanvasFixture()
    wide.page.root.children.default = Array.from({ length: 6000 }, (_, index) =>
      builderNode(`wide-${index}`, 'personal-hero'),
    )
    const WideHarness = defineComponent({
      setup: () => () =>
        h(BuilderCanvas, {
          page: wide.page,
          templatePackage: wide.templatePackage,
          selectedNodeId: wide.selectedNodeId,
        }),
    })
    const wideWrapper = mount(WideHarness)
    await flushPromises()
    const configuredLimit = Number(
      wideWrapper.get('[data-builder-output]').attributes('data-render-node-limit'),
    )
    expect(configuredLimit).toBe(1000)
    expect(wideWrapper.findAll('[data-builder-node-id]').length).toBeLessThanOrEqual(
      configuredLimit,
    )
    expect(wideWrapper.find('[data-render-truncated]').exists()).toBe(true)
    wideWrapper.unmount()
  }, 15_000)

  it('rejects an editor preview whose contract differs from the exact registry version', async () => {
    const templatePackage = createTestTemplatePackage()
    const descriptor = templatePackage.editorComponents.get('layout.page-root')!
    const preview = vi.fn(descriptor.preview)
    templatePackage.editorComponents.set('layout.page-root', {
      ...descriptor,
      defaultProps: { heading: 'different contract' },
      preview,
    })
    const document = createBuilderFixture()
    const wrapper = mount(BuilderCanvas, {
      props: {
        page: document.pages[0]!,
        templatePackage,
        selectedNodeId: null,
      },
    })
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('layout.page-root')
    expect(preview).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('BuilderLayers', () => {
  function mountLayerTree(page: BuilderPage) {
    const host = document.createElement('div')
    document.body.append(host)
    const stablePage = markRaw(page)
    const app = createApp({
      setup: () => () =>
        h(BuilderLayers, { page: stablePage, selectedNodeId: null }),
    })
    app.mount(host)
    return {
      host,
      unmount: () => {
        app.unmount()
        host.remove()
      },
    }
  }

  it('caps a mounted 6000-level tree and clamps visual indentation', async () => {
    const page = createBuilderFixture().pages[0]!
    page.root.children = { default: [] }
    let parent = page.root
    for (let index = 1; index < 6000; index += 1) {
      const child = builderNode(`layer-${index}`)
      parent.children.default = [child]
      parent = child
    }
    const mounted = mountLayerTree(page)
    await nextTick()

    const items = [...mounted.host.querySelectorAll<HTMLElement>('[role="treeitem"]')]
    expect(items.length).toBeLessThanOrEqual(BUILDER_LAYER_RENDER_LIMIT)
    const truncated = mounted.host.querySelector<HTMLElement>(
      '[data-layer-truncated]',
    )
    expect(truncated?.getAttribute('role')).toBe('status')
    expect(truncated?.textContent).toContain(`前 ${BUILDER_LAYER_RENDER_LIMIT} 项`)
    const maxIndent = Math.max(
      ...items.map((item) =>
        Number(
          item
            .querySelector<HTMLElement>('.builder-layers__row')
            ?.style.getPropertyValue('--builder-layer-indent'),
        ),
      ),
    )
    expect(maxIndent).toBeLessThanOrEqual(BUILDER_LAYER_MAX_INDENT)
    mounted.unmount()
  }, 15_000)

  it('caps a mounted wide tree and clears truncation after collapsing it', async () => {
    const page = createBuilderFixture().pages[0]!
    page.root.children = {
      default: Array.from({ length: 6000 }, (_, index) =>
        builderNode(`wide-layer-${index}`),
      ),
    }
    const mounted = mountLayerTree(page)
    await nextTick()

    expect(mounted.host.querySelectorAll('[role="treeitem"]')).toHaveLength(
      BUILDER_LAYER_RENDER_LIMIT,
    )
    expect(mounted.host.querySelector('[data-layer-truncated]')).not.toBeNull()

    mounted.host
      .querySelector<HTMLButtonElement>('[aria-label="折叠 Home page"]')!
      .click()
    await nextTick()

    expect(mounted.host.querySelectorAll('[role="treeitem"]')).toHaveLength(1)
    expect(mounted.host.querySelector('[data-layer-truncated]')).toBeNull()
    mounted.unmount()
  }, 15_000)

  it('keeps one visible roving tab stop at the render budget boundary', async () => {
    const page = createBuilderFixture().pages[0]!
    page.root.children = { default: [] }
    let parent = page.root
    for (let index = 1; index <= BUILDER_LAYER_RENDER_LIMIT; index += 1) {
      const child = builderNode(`boundary-layer-${index}`)
      parent.children.default = [child]
      parent = child
    }
    const mounted = mountLayerTree(page)
    await nextTick()
    const items = [
      ...mounted.host.querySelectorAll<HTMLElement>('[role="treeitem"]'),
    ]
    const lastVisible = items.at(-1)!
    lastVisible.focus()
    lastVisible.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    )
    await nextTick()

    const tabbable = mounted.host.querySelectorAll(
      '[role="treeitem"][tabindex="0"]',
    )
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]).toBe(lastVisible)
    mounted.unmount()
  }, 15_000)

  it('bounds helper allocation for a 200000-item slot', () => {
    const page = createBuilderFixture().pages[0]!
    const sharedLeaf = builderNode('shared-wide-layer')
    page.root.children = {
      default: Array.from({ length: 200_000 }, () => sharedLeaf),
    }

    const result = buildVisibleLayerEntries(page.root, new Set())
    expect(result.entries).toHaveLength(BUILDER_LAYER_RENDER_LIMIT)
    expect(result.hasMore).toBe(true)
  })

  it('exposes logical sibling positions on the flat ARIA tree', () => {
    const page = createBuilderFixture().pages[0]!
    const first = builderNode('first')
    const second = builderNode('second')
    first.children.default = [builderNode('first-child-1'), builderNode('first-child-2')]
    page.root.children = { primary: [first], secondary: [second] }
    const wrapper = mount(BuilderLayers, {
      props: { page, selectedNodeId: null },
    })

    const expected = [
      ['home-page-root', '1', '1', '1'],
      ['first', '2', '1', '2'],
      ['first-child-1', '3', '1', '2'],
      ['first-child-2', '3', '2', '2'],
      ['second', '2', '2', '2'],
    ]
    for (const [id, level, position, setSize] of expected) {
      const item = wrapper.get(`[data-layer-node-id="${id}"]`)
      expect(item.attributes('aria-level')).toBe(level)
      expect(item.attributes('aria-posinset')).toBe(position)
      expect(item.attributes('aria-setsize')).toBe(setSize)
    }
    wrapper.unmount()
  })

  it('renders a collapsible semantic tree with keyboard navigation', async () => {
    const page = createBuilderFixture().pages[0]!
    const wrapper = mount(BuilderLayers, {
      attachTo: document.body,
      props: { page, selectedNodeId: null },
    })
    const root = wrapper.get('[role="treeitem"]')
    expect(wrapper.find('[role="tree"]').exists()).toBe(true)
    expect(root.attributes('tabindex')).toBe('0')
    expect(root.attributes('aria-expanded')).toBe('true')

    await root.trigger('keydown', { key: 'End' })
    expect((document.activeElement as HTMLElement).dataset.layerNodeId).toBe(
      'hero-main',
    )
    await root.get('[aria-label="折叠 Home page"]').trigger('click')
    expect(root.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[role="group"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('includes the concrete node ID in confirmed menu actions', async () => {
    const page = createBuilderFixture().pages[0]!
    const wrapper = mount(BuilderLayers, {
      attachTo: document.body,
      props: { page, selectedNodeId: null },
    })

    wrapper.findAllComponents(NDropdown)[0]!.vm.$emit('select', 'remove')
    await nextTick()
    const confirm = [...document.body.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('确认删除'))
    expect(confirm).toBeDefined()
    confirm!.click()
    await nextTick()

    expect(wrapper.emitted('action')?.[0]).toEqual([
      'home-page-root',
      'remove',
    ])
    wrapper.unmount()
  })

  it('keeps keyboard focus inside its own tree instance', async () => {
    const page = createBuilderFixture().pages[0]!
    const first = mount(BuilderLayers, {
      attachTo: document.body,
      props: { page, selectedNodeId: null },
    })
    const second = mount(BuilderLayers, {
      attachTo: document.body,
      props: { page, selectedNodeId: null },
    })

    await second.get('[role="treeitem"]').trigger('keydown', { key: 'End' })

    expect(second.element.contains(document.activeElement)).toBe(true)
    expect(first.element.contains(document.activeElement)).toBe(false)
    first.unmount()
    second.unmount()
  })

  it('keeps internal controls out of tab order and contains their arrow keys', async () => {
    const page = createBuilderFixture().pages[0]!
    const wrapper = mount(BuilderLayers, {
      attachTo: document.body,
      props: { page, selectedNodeId: null },
    })
    const root = wrapper.get('[role="treeitem"]')
    const collapse = root.get('[aria-label="折叠 Home page"]')
    const menu = root.get('[aria-label="打开 Home page 操作菜单"]')
    expect(collapse.attributes('tabindex')).toBe('-1')
    expect(menu.attributes('tabindex')).toBe('-1')

    ;(collapse.element as HTMLElement).focus()
    await collapse.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(collapse.element)

    ;(root.element as HTMLElement).focus()
    await root.trigger('keydown', { key: 'F10', shiftKey: true })
    expect(wrapper.findAllComponents(NDropdown)[0]!.props('show')).toBe(true)
    await root.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(root.element)
    await root.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('action')?.[0]).toEqual([
      'home-page-root',
      'move-up',
    ])
    wrapper.unmount()
  })

  it('repairs roving focus when collapsing an ancestor or replacing the page', async () => {
    const page = createBuilderFixture().pages[0]!
    const wrapper = mount(BuilderLayers, {
      props: { page, selectedNodeId: 'hero-main' },
    })

    await wrapper
      .get('[data-layer-node-id="home-page-root"]')
      .get('[aria-label="折叠 Home page"]')
      .trigger('click')
    let tabbable = wrapper
      .findAll('[role="treeitem"]')
      .filter((item) => item.attributes('tabindex') === '0')
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]!.attributes('data-layer-node-id')).toBe('home-page-root')

    const replacement = structuredClone(page)
    replacement.root = {
      ...replacement.root,
      id: 'replacement-root',
      editor: { locked: false, label: 'Replacement' },
      children: {},
    }
    await wrapper.setProps({ page: replacement, selectedNodeId: 'missing-node' })
    tabbable = wrapper
      .findAll('[role="treeitem"]')
      .filter((item) => item.attributes('tabindex') === '0')
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]!.attributes('data-layer-node-id')).toBe('replacement-root')
  })
})

describe('BuilderPagesPanel', () => {
  it('marks the route input as the full-width narrow-layout field', () => {
    const document = createBuilderFixture()
    const wrapper = mount(BuilderPagesPanel, {
      props: {
        document,
        registry: createFixtureRegistry(),
        selectedPageId: 'home-page',
        createPage: vi.fn(),
      },
    })

    const inputs = wrapper.findAllComponents(NInput)
    expect(inputs).toHaveLength(2)
    expect(inputs[0]!.classes()).not.toContain('builder-pages__route-input')
    expect(inputs[1]!.classes()).toContain('builder-pages__route-input')
  })

  it('protects the home page from deletion', async () => {
    const document = createBuilderFixture()
    appendWorkPage(document)
    const wrapper = mount(BuilderPagesPanel, {
      props: {
        document,
        registry: createFixtureRegistry(),
        selectedPageId: 'home-page',
        createPage: vi.fn(),
      },
    })

    expect(
      wrapper.get('[aria-label="删除页面 Home"]').attributes('disabled'),
    ).toBeDefined()
    expect(wrapper.emitted('dispatch')).toBeUndefined()
  })

  it('rejects invalid routes before dispatch', async () => {
    const document = createBuilderFixture()
    appendWorkPage(document)
    const wrapper = mount(BuilderPagesPanel, {
      props: {
        document,
        registry: createFixtureRegistry(),
        selectedPageId: 'work-page',
        createPage: vi.fn(),
      },
    })

    const route = wrapper.get('[aria-label="页面路由 Work"]')
    await route.setValue('work')
    await route.trigger('change')

    expect(wrapper.emitted('dispatch')).toBeUndefined()
    expect(wrapper.get('[role="alert"]').text()).toContain('无法应用页面操作')
  })

  it('dispatches keyboard page ordering without mutating props', async () => {
    const document = createBuilderFixture()
    const work = appendWorkPage(document)
    const originalOrder = document.pages.map((page) => page.id)
    const wrapper = mount(BuilderPagesPanel, {
      props: {
        document,
        registry: createFixtureRegistry(),
        selectedPageId: work.id,
        createPage: vi.fn(),
      },
    })

    await wrapper.get('[data-page-id="work-page"]').trigger('keydown', {
      key: 'ArrowUp',
    })

    expect(wrapper.emitted('dispatch')?.[0]).toEqual([
      { type: 'MovePage', pageId: 'work-page', index: 0 },
    ])
    expect(document.pages.map((page) => page.id)).toEqual(originalOrder)
  })

  it('uses the current page array index when legacy sortOrder is stale', async () => {
    const document = createBuilderFixture()
    const work = appendWorkPage(document)
    work.sortOrder = 9
    const wrapper = mount(BuilderPagesPanel, {
      props: {
        document,
        registry: createFixtureRegistry(),
        selectedPageId: work.id,
        createPage: vi.fn(),
      },
    })

    await wrapper.get('[data-page-id="work-page"]').trigger('keydown', {
      key: 'ArrowUp',
    })

    expect(wrapper.emitted('dispatch')?.[0]).toEqual([
      { type: 'MovePage', pageId: 'work-page', index: 0 },
    ])
  })

  it('does not reorder pages from arrow keys inside row controls', async () => {
    const document = createBuilderFixture()
    appendWorkPage(document)
    const wrapper = mount(BuilderPagesPanel, {
      props: {
        document,
        registry: createFixtureRegistry(),
        selectedPageId: 'work-page',
        createPage: vi.fn(),
      },
    })

    await wrapper.get('[aria-label="页面名称 Work"]').trigger('keydown', {
      key: 'ArrowUp',
    })

    expect(wrapper.emitted('dispatch')).toBeUndefined()
  })
})

describe('BuilderComponentBrowser', () => {
  it('filters components by display name and type', async () => {
    const templatePackage = createTestTemplatePackage()
    const document = createBuilderFixture()
    const wrapper = mount(BuilderComponentBrowser, {
      props: {
        document,
        templatePackage,
        parentId: 'home-hero-container',
        slot: 'default',
        index: 1,
      },
    })

    await wrapper.get('[aria-label="搜索组件"]').setValue('hero')
    await nextTick()

    expect(wrapper.text()).toContain('Hero')
    expect(wrapper.text()).not.toContain('Page Root')
  })

  it('creates a validated insertion with a crypto-backed unique ID', async () => {
    const randomUUID = vi
      .spyOn(globalThis.crypto, 'randomUUID')
      .mockReturnValue('123e4567-e89b-42d3-a456-426614174000')
    const templatePackage = createTestTemplatePackage()
    const document = createBuilderFixture()
    const wrapper = mount(BuilderComponentBrowser, {
      props: {
        document,
        templatePackage,
        parentId: 'home-hero-container',
        slot: 'default',
        index: 1,
      },
    })

    await wrapper.get('[aria-label="插入 Hero"]').trigger('click')

    const command = wrapper.emitted('dispatch')?.[0]?.[0]
    expect(command).toMatchObject({
      type: 'InsertNode',
      parentId: 'home-hero-container',
      slot: 'default',
      index: 1,
      node: { id: 'bnode_123e4567-e89b-42d3-a456-426614174000' },
    })
    expect(document.pages[0]!.root.children.default).toHaveLength(1)
    randomUUID.mockRestore()
  })

  it('omits components that cannot be inserted into the current slot', async () => {
    const wrapper = mount(BuilderComponentBrowser, {
      props: {
        document: createBuilderFixture(),
        templatePackage: createTestTemplatePackage(),
        parentId: 'home-page-root',
        slot: 'default',
        index: 1,
      },
    })

    expect(wrapper.find('[aria-label="插入 Hero"]').exists()).toBe(false)

    expect(wrapper.emitted('dispatch')).toBeUndefined()
  })

  it('rejects an editor descriptor that differs from its registry contract', async () => {
    const templatePackage = createTestTemplatePackage()
    const descriptor = templatePackage.editorComponents.get('content.hero')!
    templatePackage.editorComponents.set('content.hero', {
      ...descriptor,
      defaultProps: { heading: 'different contract' },
    })
    const wrapper = mount(BuilderComponentBrowser, {
      props: {
        document: createBuilderFixture(),
        templatePackage,
        parentId: 'home-hero-container',
        slot: 'default',
        index: 1,
      },
    })

    await wrapper.get('[aria-label="插入 Hero"]').trigger('click')

    expect(wrapper.emitted('dispatch')).toBeUndefined()
    expect(wrapper.get('[role="alert"]').text()).toContain('无法插入组件')
  })
})
