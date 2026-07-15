// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { NDropdown } from 'naive-ui'

import {
  ComponentRegistry,
  createFixtureRegistry,
  type ComponentDescriptor,
} from '../core/registry'
import { createBuilderFixture } from '../core/fixtures'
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

function slotPreview(name: string): Component {
  return defineComponent({
    name,
    setup: (_, { slots }) => () => h('div', { class: name }, slots.default?.()),
  })
}

function canvasFixture(): {
  document: BuilderDocument
  page: BuilderPage
  templatePackage: TemplatePackage
  selectedNodeId: string | null
} {
  const document = createBuilderFixture()
  const descriptors = createFixtureRegistry().list().map((descriptor) => {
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
  return {
    document,
    page: document.pages[0]!,
    templatePackage: {
      id: 'canvas-test',
      version: '1.0.0',
      components: registry,
      editorComponents,
      themeIds: ['default'],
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

describe('BuilderCanvas', () => {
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

  it('includes the concrete node ID in menu actions', () => {
    const page = createBuilderFixture().pages[0]!
    const wrapper = mount(BuilderLayers, {
      props: { page, selectedNodeId: null },
    })

    wrapper.findAllComponents(NDropdown)[0]!.vm.$emit('select', 'remove')

    expect(wrapper.emitted('action')?.[0]).toEqual([
      'home-page-root',
      'remove',
    ])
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
      'duplicate',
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

  it('rejects an invalid insertion target without dispatching', async () => {
    const wrapper = mount(BuilderComponentBrowser, {
      props: {
        document: createBuilderFixture(),
        templatePackage: createTestTemplatePackage(),
        parentId: 'home-page-root',
        slot: 'default',
        index: 1,
      },
    })

    await wrapper.get('[aria-label="插入 Hero"]').trigger('click')

    expect(wrapper.emitted('dispatch')).toBeUndefined()
    expect(wrapper.get('[role="alert"]').text()).toContain('无法插入组件')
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
