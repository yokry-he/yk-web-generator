// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NDropdown } from 'naive-ui'

import en from '../../i18n/locales/en.json'
import ja from '../../i18n/locales/ja.json'
import zh from '../../i18n/locales/zh-CN.json'
import { workspaceContextKey, type WorkspaceContext } from '../workspace/workspaceContext'
import type { BuilderApiClient, BuilderDocumentEnvelope } from './api/types'
import BuilderLayers from './canvas/BuilderLayers.vue'
import { createBuilderFixture } from './core/fixtures'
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
  'builder.drag.moved',
  'builder.conflict.title',
] as const

const localizedBuilderSources = [
  'src/features/builder/canvas/BuilderLayers.vue',
  'src/features/builder/views/BuilderConflictDialog.vue',
  'src/features/builder/views/BuilderEditorView.vue',
  'src/features/builder/views/BuilderToolRail.vue',
  'src/features/builder/views/BuilderTopbar.vue',
] as const

function editorEnvelope(): BuilderDocumentEnvelope {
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
  return {
    document,
    revision: 0,
    pageRevisions: { 'home-page': 0 },
    etag: 'builder-bdoc_accessibility-r0',
    requestId: 'request-accessibility',
  }
}

function mountWorkspace() {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query: string) => ({
      media: query,
      matches: query.includes('min-width: 1200px'),
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: () => true,
    })),
  })
  const initial = editorEnvelope()
  const api = {
    getDocument: vi.fn(async () => initial),
    applyCommands: vi.fn(async () => initial),
  } as unknown as BuilderApiClient
  const runtime: BuilderEditorRuntime = {
    createApiClient: () => api,
    packageProvider: new TemplatePackageProvider([createTestTemplatePackage()]),
    storage: memoryRecoveryStorage(),
    featureEnabled: true,
  }
  const workspace = {
    platformToken: ref('platform-token'),
    platformSession: ref({ user: { id: 'actor-accessibility' } }),
    router: { push: vi.fn(async () => undefined), replace: vi.fn(async () => undefined) },
  } as unknown as WorkspaceContext
  return mount(BuilderEditorView, {
    attachTo: document.body,
    props: { documentId: 'bdoc_accessibility', runtime },
    global: { provide: { [workspaceContextKey as symbol]: workspace } },
  })
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1 })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('builder accessibility acceptance', () => {
  it('ships every builder message used by the accessible editor in all locales', () => {
    const usedKeys = new Set(localizedBuilderSources.flatMap((source) =>
      [...readFileSync(resolve(process.cwd(), source), 'utf8').matchAll(/['"](builder\.[A-Za-z0-9.]+)['"]/g)]
        .map((match) => match[1]!),
    ))
    expect([...usedKeys].sort()).toEqual([...requiredBuilderKeys].sort())
    for (const locale of [zh, en, ja] as Array<Record<string, unknown>>) {
      for (const key of requiredBuilderKeys) {
        expect(locale[key], `${key} must be a non-empty localized string`).toEqual(expect.any(String))
        expect(String(locale[key]).trim(), `${key} must not be empty`).not.toBe('')
      }
    }
  })

  it('supports panel toggles and menu movement from the keyboard with a Chinese announcement and focus return', async () => {
    const wrapper = mountWorkspace()
    await flushPromises()

    const layersButton = wrapper.findAll('button.builder-tool-rail__button')
      .find((button) => button.text() === '图层')!
    ;(layersButton.element as HTMLElement).focus()
    ;(layersButton.element as HTMLElement).click()
    await nextTick()
    expect(layersButton.attributes('aria-pressed')).toBe('true')
    expect(wrapper.findComponent(BuilderLayers).exists()).toBe(true)

    ;(layersButton.element as HTMLElement).click()
    await nextTick()
    expect(layersButton.attributes('aria-pressed')).toBe('false')
    expect(document.activeElement).toBe(layersButton.element)

    ;(layersButton.element as HTMLElement).click()
    await nextTick()
    const layers = wrapper.findComponent(BuilderLayers)
    const hero = layers.get('[data-layer-node-id="hero-main"]')
    ;(hero.element as HTMLElement).focus()
    await hero.trigger('keydown', { key: 'F10', shiftKey: true })
    const menu = layers.findAllComponents(NDropdown).at(-2)!
    expect(menu.props('show')).toBe(true)
    expect(menu.props('options').map((option: { key: string }) => option.key)).toEqual([
      'move-up',
      'move-down',
      'move-inside',
      'move-outside',
      'duplicate',
      'remove',
    ])
    menu.vm.$emit('select', 'move-down')
    await flushPromises()

    const container = wrapper.findComponent(BuilderLayers).props('page')
      .root.children.default[0]!.children.default[0]!
    expect(container.children.default.map((node) => node.id)).toEqual(['hero-second', 'hero-main'])
    const liveRegion = wrapper.get('[data-builder-move-announcement]')
    expect(liveRegion.attributes('aria-live')).toBe('polite')
    expect(liveRegion.text()).toMatch(/^已移动 Main hero 到 Hero container 的第 2 个位置。$/)
    expect((document.activeElement as HTMLElement).dataset.layerNodeId).toBe('hero-main')
    wrapper.unmount()
  })
})
