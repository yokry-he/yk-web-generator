// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NDropdown, NModal, type DropdownOption } from 'naive-ui'

import en from '../../i18n/locales/en.json'
import ja from '../../i18n/locales/ja.json'
import zh from '../../i18n/locales/zh-CN.json'
import { setI18nLanguage, type LanguageId } from '../../i18n'
import { workspaceContextKey, type WorkspaceContext } from '../workspace/workspaceContext'
import type { BuilderApiClient, BuilderDocumentEnvelope } from './api/types'
import BuilderLayers from './canvas/BuilderLayers.vue'
import { createBuilderFixture } from './core/fixtures'
import type { BuilderDocument, BuilderNode } from './core/types'
import { TemplatePackageProvider } from './packages/provider'
import { createTestTemplatePackage } from './packages/testPackage'
import { memoryRecoveryStorage } from './session/recovery'
import BuilderEditorView, { type BuilderEditorRuntime } from './views/BuilderEditorView.vue'

const requiredBuilderKeys = [
  'builder.title',
  'builder.toolRail',
  'builder.panels.pages',
  'builder.panels.components',
  'builder.panels.layers',
  'builder.panels.assets',
  'builder.panels.data',
  'builder.panels.themes',
  'builder.panels.history',
  'builder.panels.inspector',
  'builder.save.saved',
  'builder.save.saving',
  'builder.save.retrying',
  'builder.save.conflict',
  'builder.save.error',
  'builder.layers.title',
  'builder.layers.tree',
  'builder.layers.menu.open',
  'builder.layers.menu.moveUp',
  'builder.layers.menu.moveDown',
  'builder.layers.menu.moveInside',
  'builder.layers.menu.moveOutside',
  'builder.layers.menu.duplicate',
  'builder.layers.menu.remove',
  'builder.layers.duplicated',
  'builder.layers.delete.title',
  'builder.layers.delete.description',
  'builder.layers.delete.confirm',
  'builder.cancel',
  'builder.drag.moved',
  'builder.conflict.title',
] as const

const localizedBuilderSources = [
  'src/features/builder/canvas/BuilderCanvas.vue',
  'src/features/builder/canvas/BuilderComponentBrowser.vue',
  'src/features/builder/canvas/BuilderLayers.vue',
  'src/features/builder/canvas/BuilderNodeBoundary.vue',
  'src/features/builder/canvas/BuilderNodeView.vue',
  'src/features/builder/canvas/BuilderPagesPanel.vue',
  'src/features/builder/inspector/BuilderInspector.vue',
  'src/features/builder/inspector/value.ts',
  'src/features/builder/inspector/ResponsiveField.vue',
  'src/features/builder/views/BuilderConflictDialog.vue',
  'src/features/builder/views/BuilderEditorView.vue',
  'src/features/builder/views/BuilderMobileActions.vue',
  'src/features/builder/views/BuilderRecoveryDialog.vue',
  'src/features/builder/views/BuilderResourcePanel.vue',
  'src/features/builder/views/BuilderVersionDrawer.vue',
  'src/features/builder/views/SavePersonalTemplateDialog.vue',
  'src/features/builder/views/StartTemplateDialog.vue',
  'src/features/builder/views/BuilderToolRail.vue',
  'src/features/builder/views/BuilderTopbar.vue',
] as const

function editorEnvelope(configure?: (document: BuilderDocument) => void): BuilderDocumentEnvelope {
  const document = createBuilderFixture()
  document.id = 'bdoc_accessibility'
  document.templatePackageId = 'test-package'
  const hero = document.pages[0]!.root.children.default[0]!.children.default[0]!
    .children.default[0]!
  const second = structuredClone(hero)
  second.id = 'hero-second'
  second.editor.label = 'Second hero'
  document.pages[0]!.root.children.default[0]!.children.default[0]!
    .children.default.push(second)
  configure?.(document)
  return {
    document,
    revision: 0,
    pageRevisions: { 'home-page': 0 },
    etag: 'builder-bdoc_accessibility-r0',
    requestId: 'request-accessibility',
  }
}

function mountWorkspace(options: { width?: number; configure?: (document: BuilderDocument) => void } = {}) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: options.width ?? 1440,
  })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query: string) => ({
      media: query,
      matches: query.includes('min-width: 1200px')
        ? (options.width ?? 1440) >= 1200
        : query.includes('min-width: 768px')
          ? (options.width ?? 1440) >= 768
          : false,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: () => true,
    })),
  })
  const initial = editorEnvelope(options.configure)
  const api = {
    getDocument: vi.fn(async () => initial),
    applyCommands: vi.fn(async () => initial),
  } as unknown as BuilderApiClient
  const runtime: BuilderEditorRuntime = {
    createApiClient: () => api,
    packageProvider: new TemplatePackageProvider([createTestTemplatePackage]),
    storage: memoryRecoveryStorage(),
    featureEnabled: true,
  }
  const workspace = {
    platformSession: ref({
      user: { id: 'actor-accessibility', displayName: 'Actor', status: 'active' },
      role: { id: 'role-1', name: 'basic-creator' },
      permissions: [{ code: 'builder.read' }, { code: 'builder.edit' }],
      expiresAt: '2026-07-18T12:00:00Z',
    }),
    router: { push: vi.fn(async () => undefined), replace: vi.fn(async () => undefined) },
  } as unknown as WorkspaceContext
  return mount(BuilderEditorView, {
    attachTo: document.body,
    props: { documentId: 'bdoc_accessibility', runtime },
    global: { provide: { [workspaceContextKey as symbol]: workspace } },
  })
}

function insertStackBeforeHero(document: BuilderDocument, withChild = false): void {
  const container = document.pages[0]!.root.children.default[0]!.children.default[0]!
  const hero = container.children.default[0]!
  const stack: BuilderNode = {
    ...structuredClone(container),
    id: 'stack-target',
    kind: 'stack',
    componentType: 'layout.stack',
    editor: { locked: false, label: 'Target stack' },
    children: { default: withChild ? [{ ...structuredClone(hero), id: 'hero-nested' }] : [] },
  }
  container.children.default.unshift(stack)
}

function menuFor(layers: VueWrapper, nodeId: string) {
  const items = layers.findAll('[data-layer-node-id]')
  const index = items.findIndex((item: { attributes: (name: string) => string | undefined }) =>
    item.attributes('data-layer-node-id') === nodeId)
  if (index < 0) throw new Error(`Missing layer node ${nodeId}`)
  const menu = layers.findAllComponents(NDropdown)[index]
  if (menu === undefined) throw new Error(`Missing layer menu ${nodeId}`)
  return menu
}

function optionState(menu: ReturnType<typeof menuFor>, key: string): boolean | undefined {
  const options = menu.props('options') as DropdownOption[] | undefined
  return options?.find((option) => 'key' in option && option.key === key)?.disabled
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1 })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  setI18nLanguage('zh-CN')
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('builder accessibility acceptance', () => {
  it('ships every builder message used by the accessible editor in all locales', () => {
    const sourceContents = localizedBuilderSources.map((source) =>
      readFileSync(resolve(process.cwd(), source), 'utf8'))
    const usedKeys = new Set([
      ...requiredBuilderKeys,
      ...sourceContents.flatMap((source) =>
        [...source.matchAll(/['"](builder\.[A-Za-z0-9.]+)['"]/g)].map((match) => match[1]!),
      ),
    ])
    for (const source of sourceContents) expect(source).not.toMatch(/\p{Script=Han}/u)
    for (const locale of [zh, en, ja] as Array<Record<string, unknown>>) {
      for (const key of requiredBuilderKeys) {
        expect(locale[key], `${key} must be a non-empty localized string`).toEqual(expect.any(String))
        expect(String(locale[key]).trim(), `${key} must not be empty`).not.toBe('')
      }
      for (const key of usedKeys) expect(locale[key], `${key} must exist in every locale`).toEqual(expect.any(String))
    }
    const builderKeys = (locale: Record<string, unknown>) => Object.keys(locale).filter((key) => key.startsWith('builder.')).sort()
    expect(builderKeys(en)).toEqual(builderKeys(zh))
    expect(builderKeys(ja)).toEqual(builderKeys(zh))
  })

  it.each([
    ['zh-CN', zh],
    ['en', en],
    ['ja', ja],
  ] as const)('renders representative workspace text and accessible names in %s', async (locale, messages) => {
    setI18nLanguage(locale as LanguageId)
    const wrapper = mountWorkspace()
    await flushPromises()
    expect(wrapper.get('[data-testid="builder-workspace"]').attributes('aria-label')).toBe(messages['builder.title'])
    expect(wrapper.get('[data-save-status="saved"]').text()).toBe(messages['builder.save.saved'])
    const layersButton = wrapper.findAll('button.builder-tool-rail__button')
      .find((button) => button.text() === messages['builder.panels.layers'])!
    await layersButton.trigger('keydown', { key: 'Enter' })
    await nextTick()
    expect(wrapper.get('[role="tree"]').attributes('aria-label')).toBe(messages['builder.layers.tree'])
    expect(wrapper.get('[data-layer-node-id="hero-main"] button[aria-haspopup="menu"]')
      .attributes('aria-label')).toBe(messages['builder.layers.menu.open'].replace('{label}', 'Main hero'))
    wrapper.unmount()
  })

  it('supports panel toggles and menu movement from the keyboard with a Chinese announcement and focus return', async () => {
    const wrapper = mountWorkspace()
    await flushPromises()

    const layersButton = wrapper.findAll('button.builder-tool-rail__button')
      .find((button) => button.text() === '图层')!
    ;(layersButton.element as HTMLElement).focus()
    await layersButton.trigger('keydown', { key: 'Enter' })
    await nextTick()
    expect(layersButton.attributes('aria-pressed')).toBe('true')
    expect(wrapper.findComponent(BuilderLayers).exists()).toBe(true)

    await layersButton.trigger('keydown', { key: ' ' })
    await layersButton.trigger('keyup', { key: ' ' })
    await nextTick()
    expect(layersButton.attributes('aria-pressed')).toBe('false')
    expect(document.activeElement).toBe(layersButton.element)

    await layersButton.trigger('keydown', { key: 'Enter' })
    await nextTick()
    const layers = wrapper.findComponent(BuilderLayers)
    const hero = layers.get('[data-layer-node-id="hero-main"]')
    ;(hero.element as HTMLElement).focus()
    await hero.trigger('keydown', { key: 'F10', shiftKey: true })
    const menu = menuFor(layers, 'hero-main')
    expect(menu.props('show')).toBe(true)
    expect(((menu.props('options') as DropdownOption[] | undefined) ?? []).flatMap((option) =>
      'key' in option && typeof option.key === 'string' ? [option.key] : [],
    )).toEqual([
      'move-up',
      'move-down',
      'move-inside',
      'move-outside',
      'duplicate',
      'remove',
    ])
    expect(optionState(menu, 'move-up')).toBe(true)
    expect(optionState(menu, 'move-inside')).toBe(true)
    menu.vm.$emit('select', 'move-down')
    await flushPromises()

    const container = wrapper.findComponent(BuilderLayers).props('page')
      .root.children.default[0]!.children.default[0]!
    expect(container.children.default.map((node) => node.id)).toEqual(['hero-second', 'hero-main'])
    const liveRegion = wrapper.get('[data-builder-move-announcement]')
    expect(liveRegion.attributes('aria-live')).toBe('polite')
    expect(liveRegion.text()).toMatch(/^已移动 Main hero 到 Hero container 的第 2 个位置。$/)
    expect((document.activeElement as HTMLElement).dataset.layerNodeId).toBe('hero-main')
    await wrapper.findComponent(BuilderLayers).get('[data-layer-node-id="hero-main"]')
      .trigger('keydown', { key: 'F10', shiftKey: true })
    const movedMenu = menuFor(wrapper.findComponent(BuilderLayers), 'hero-main')
    expect(optionState(movedMenu, 'move-down')).toBe(true)
    expect(optionState(movedMenu, 'move-inside')).toBe(true)
    await wrapper.findComponent(BuilderLayers).get('[data-layer-node-id="home-hero-section"]')
      .trigger('keydown', { key: 'F10', shiftKey: true })
    const sectionMenu = menuFor(wrapper.findComponent(BuilderLayers), 'home-hero-section')
    expect(optionState(sectionMenu, 'duplicate')).toBe(true)
    expect(optionState(sectionMenu, 'remove')).toBe(true)
    wrapper.unmount()
  })

  it('plans valid inside/outside actions, disables impossible moves, reveals collapsed targets, and restores focus', async () => {
    const wrapper = mountWorkspace({ configure: (document) => insertStackBeforeHero(document, true) })
    await flushPromises()
    const layersButton = wrapper.findAll('button.builder-tool-rail__button')
      .find((button) => button.text() === '图层')!
    await layersButton.trigger('keydown', { key: 'Enter' })
    await nextTick()
    let layers = wrapper.findComponent(BuilderLayers)

    const stack = layers.get('[data-layer-node-id="stack-target"]')
    await stack.get('button[aria-label*="Target stack"]').trigger('click')
    expect(stack.attributes('aria-expanded')).toBe('false')

    const hero = layers.get('[data-layer-node-id="hero-main"]')
    ;(hero.element as HTMLElement).focus()
    await hero.trigger('keydown', { key: 'F10', shiftKey: true })
    let menu = menuFor(layers, 'hero-main')
    expect(optionState(menu, 'move-inside')).toBe(false)
    menu.vm.$emit('select', 'move-inside')
    await flushPromises()

    layers = wrapper.findComponent(BuilderLayers)
    expect(layers.get('[data-layer-node-id="stack-target"]').attributes('aria-expanded')).toBe('true')
    expect(layers.props('page').root.children.default[0]!.children.default[0]!
      .children.default[0]!.children.default.map((node) => node.id)).toEqual(['hero-nested', 'hero-main'])
    expect((document.activeElement as HTMLElement).dataset.layerNodeId).toBe('hero-main')
    expect(wrapper.get('[data-builder-move-announcement]').text()).toContain('Target stack')

    await layers.get('[data-layer-node-id="hero-main"]').trigger('keydown', { key: 'F10', shiftKey: true })
    menu = menuFor(layers, 'hero-main')
    expect(optionState(menu, 'move-outside')).toBe(false)
    menu.vm.$emit('select', 'move-outside')
    await flushPromises()
    const container = wrapper.findComponent(BuilderLayers).props('page')
      .root.children.default[0]!.children.default[0]!
    expect(container.children.default.map((node) => node.id)).toEqual([
      'stack-target', 'hero-main', 'hero-second',
    ])
    expect((document.activeElement as HTMLElement).dataset.layerNodeId).toBe('hero-main')

    const rootMenu = menuFor(wrapper.findComponent(BuilderLayers), 'home-page-root')
    expect(['move-up', 'move-down', 'move-inside', 'move-outside', 'duplicate', 'remove']
      .every((key) => optionState(rootMenu, key) === true)).toBe(true)
    wrapper.unmount()

    const tablet = mountWorkspace({ width: 900, configure: (document) => insertStackBeforeHero(document) })
    await flushPromises()
    const tabletLayersButton = tablet.findAll('button.builder-tool-rail__button')
      .find((button) => button.text() === '图层')!
    await tabletLayersButton.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const tabletLayers = tablet.findComponent(BuilderLayers)
    await tabletLayers.get('[data-layer-node-id="hero-main"]').trigger('keydown', { key: 'F10', shiftKey: true })
    expect(optionState(menuFor(tabletLayers, 'hero-main'), 'move-inside')).toBe(true)
    tablet.unmount()
  })

  it('duplicates full subtrees and confirms deletion with deterministic focus and locked boundaries', async () => {
    const wrapper = mountWorkspace({ configure: (document) => {
      insertStackBeforeHero(document, true)
      const container = document.pages[0]!.root.children.default[0]!.children.default[0]!
      const stack = container.children.default[0]!
      stack.id = '__proto__'
      stack.children.default[0]!.id = 'constructor'
      stack.children.default.push({
        ...structuredClone(stack.children.default[0]!),
        id: 'toString',
      })
      container.children.default[2]!.editor.locked = true
    } })
    await flushPromises()
    const layersButton = wrapper.findAll('button.builder-tool-rail__button')
      .find((button) => button.text() === '图层')!
    await layersButton.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    let layers = wrapper.findComponent(BuilderLayers)

    const lockedMenu = menuFor(layers, 'hero-second')
    expect(['move-up', 'move-down', 'move-inside', 'move-outside', 'duplicate', 'remove']
      .every((key) => optionState(lockedMenu, key) === true)).toBe(true)

    const stack = layers.get('[data-layer-node-id="__proto__"]')
    ;(stack.element as HTMLElement).focus()
    await stack.trigger('keydown', { key: 'F10', shiftKey: true })
    menuFor(layers, '__proto__').vm.$emit('select', 'duplicate')
    await flushPromises()
    layers = wrapper.findComponent(BuilderLayers)
    const container = layers.props('page').root.children.default[0]!.children.default[0]!
    const duplicate = container.children.default[1]!
    const sourceIds = ['__proto__', 'constructor', 'toString']
    const duplicateIds = [duplicate.id, ...duplicate.children.default.map((node) => node.id)]
    expect(duplicateIds).toHaveLength(sourceIds.length)
    expect(new Set(duplicateIds).size).toBe(sourceIds.length)
    expect(duplicateIds.every((id) => !sourceIds.includes(id))).toBe(true)
    const allIds: string[] = []
    const pending = [layers.props('page').root]
    while (pending.length > 0) {
      const node = pending.pop()!
      allIds.push(node.id)
      for (const children of Object.values(node.children)) pending.push(...children)
    }
    expect(new Set(allIds).size).toBe(allIds.length)
    expect((document.activeElement as HTMLElement).dataset.layerNodeId).toBe(duplicate.id)

    const duplicateItem = layers.get(`[data-layer-node-id="${duplicate.id}"]`)
    await duplicateItem.trigger('keydown', { key: 'F10', shiftKey: true })
    menuFor(layers, duplicate.id).vm.$emit('select', 'remove')
    await flushPromises()
    expect(document.body.querySelectorAll('[role="alertdialog"]')).toHaveLength(1)
    expect(layers.find(`[data-layer-node-id="${duplicate.id}"]`).exists()).toBe(true)

    const cancel = [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === '取消')!
    ;(cancel as HTMLElement).focus()
    cancel.click()
    await flushPromises()
    expect(document.activeElement?.getAttribute('data-layer-node-id')).not.toBe(duplicate.id)
    layers.findComponent(NModal).vm.$emit('after-leave')
    await flushPromises()
    expect(document.activeElement?.getAttribute('data-layer-node-id')).toBe(duplicate.id)

    await layers.get(`[data-layer-node-id="${duplicate.id}"]`).trigger('keydown', { key: 'F10', shiftKey: true })
    menuFor(layers, duplicate.id).vm.$emit('select', 'remove')
    await flushPromises()
    const confirm = [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === '确认删除')!
    ;(confirm as HTMLElement).focus()
    confirm.click()
    await flushPromises()
    expect(wrapper.find(`[data-layer-node-id="${duplicate.id}"]`).exists()).toBe(false)
    expect(document.activeElement?.getAttribute('data-layer-node-id')).not.toBe('hero-main')
    layers.findComponent(NModal).vm.$emit('after-leave')
    await flushPromises()
    expect(document.activeElement?.getAttribute('data-layer-node-id')).toBe('hero-main')
    wrapper.unmount()
  })
})
