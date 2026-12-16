// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NButton, NDrawer, NDropdown, NInputNumber, NSelect } from 'naive-ui'
import { createMemoryHistory, createRouter } from 'vue-router'

import type { BuilderApiClient, BuilderDocumentEnvelope } from '../api/types'
import { BuilderApiError } from '../api/types'
import { findBuilderNode } from '../core/commands'
import { createBuilderFixture } from '../core/fixtures'
import type { BuilderDocument, BuilderNode } from '../core/types'
import BuilderCanvas from '../canvas/BuilderCanvas.vue'
import BuilderPagesPanel from '../canvas/BuilderPagesPanel.vue'
import BuilderInspector from '../inspector/BuilderInspector.vue'
import { validateBuilderDocument } from '../core/validation'
import { TemplatePackageProvider } from '../packages/provider'
import { createTestTemplatePackage } from '../packages/testPackage'
import { memoryRecoveryStorage, type RecoveryStorage } from '../session/recovery'
import { workspaceContextKey, type WorkspaceContext } from '../../workspace/workspaceContext'
import BuilderEditorView, { type BuilderEditorRuntime } from './BuilderEditorView.vue'
import BuilderMobileActions from './BuilderMobileActions.vue'
import BuilderResourcePanel from './BuilderResourcePanel.vue'
import BuilderTopbar from './BuilderTopbar.vue'
import BuilderVersionDrawer from './BuilderVersionDrawer.vue'
import BuilderConflictDialog from './BuilderConflictDialog.vue'
import SavePersonalTemplateDialog from './SavePersonalTemplateDialog.vue'
import { useBuilderViewport } from './useBuilderViewport'

interface ControlledMediaQueryList extends Omit<MediaQueryList, 'matches'> {
  matches: boolean
  setMatches(value: boolean): void
  listenerCount(): number
}

let activeMediaLists: ControlledMediaQueryList[] = []

function mediaMatchesAtWidth(condition: string, width: number): boolean {
  const minimum = /min-width:\s*(\d+)px/.exec(condition)?.[1]
  const maximum = /max-width:\s*(\d+)px/.exec(condition)?.[1]
  return (minimum === undefined || width >= Number(minimum))
    && (maximum === undefined || width <= Number(maximum))
}

function resolvedCssProperty(element: Element, property: string, width: number): string {
  const style = document.createElement('style')
  style.textContent = readFileSync(resolve(process.cwd(), 'src/features/builder/styles/editor.css'), 'utf8')
  document.head.append(style)
  let winner = { specificity: -1, order: -1, value: '' }
  let order = 0

  function visit(rules: CSSRuleList): void {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        if (mediaMatchesAtWidth(rule.conditionText, width)) visit(rule.cssRules)
        continue
      }
      if (!(rule instanceof CSSStyleRule) || !element.matches(rule.selectorText)) continue
      const value = rule.style.getPropertyValue(property)
      if (value === '') continue
      const specificity = (rule.selectorText.match(/\.[A-Za-z0-9_-]+/g) ?? []).length
      if (specificity > winner.specificity || specificity === winner.specificity && order > winner.order) {
        winner = { specificity, order, value }
      }
      order += 1
    }
  }

  try {
    if (style.sheet === null) throw new Error('Builder editor stylesheet was not parsed')
    visit(style.sheet.cssRules)
    return winner.value
  } finally {
    style.remove()
  }
}

function installMatchMedia(width: number): ControlledMediaQueryList[] {
  const lists: ControlledMediaQueryList[] = []
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query: string) => {
      const listeners = new Set<(event: MediaQueryListEvent) => void>()
      const minimum = /min-width:\s*(\d+)px/.exec(query)?.[1]
      const maximum = /max-width:\s*(\d+)px/.exec(query)?.[1]
      const list = {
        media: query,
        matches: (minimum === undefined || width >= Number(minimum)) && (maximum === undefined || width <= Number(maximum)),
        onchange: null,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
        addListener: (listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
        removeListener: (listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
        dispatchEvent: () => true,
        listenerCount: () => listeners.size,
        setMatches(value: boolean) {
          this.matches = value
          const event = { matches: value, media: query } as MediaQueryListEvent
          for (const listener of listeners) listener(event)
        },
      } as ControlledMediaQueryList
      lists.push(list)
      return list
    }),
  })
  activeMediaLists = lists
  return lists
}

function envelope(documentId = 'bdoc_view_test'): BuilderDocumentEnvelope {
  const document = createBuilderFixture()
  document.id = documentId
  document.templatePackageId = 'test-package'
  return {
    document,
    revision: document.revision,
    pageRevisions: Object.fromEntries(document.pages.map((page) => [page.id, 0])),
    etag: `builder-${documentId}-r${document.revision}`,
    requestId: 'request-view-test',
  }
}

function apiClient(initial = envelope()): BuilderApiClient {
  return {
    getDocument: vi.fn(async () => initial),
    applyCommands: vi.fn(async () => initial),
    listTemplates: vi.fn(), cloneTemplate: vi.fn(), createVersion: vi.fn(),
    getVersion: vi.fn(), listVersions: vi.fn(), restoreVersion: vi.fn(),
    getPublication: vi.fn(), publishVersion: vi.fn(),
  } as unknown as BuilderApiClient
}

function runtime(api: BuilderApiClient, featureEnabled = true, storage: RecoveryStorage = memoryRecoveryStorage()): BuilderEditorRuntime {
  return {
    createApiClient: vi.fn(() => api),
    packageProvider: new TemplatePackageProvider([createTestTemplatePackage]),
    storage,
    featureEnabled,
  }
}

function workspace(sessionVersion = '2026-07-18T12:00:00Z', actor = 'actor-1') {
  return {
    platformSession: ref({
      user: { id: actor, displayName: 'Actor', status: 'active' },
      role: { id: 'role-1', name: 'basic-creator' },
      permissions: [{ code: 'builder.read' }, { code: 'builder.edit' }],
      expiresAt: sessionVersion,
    }),
    router: { push: vi.fn(async () => undefined), replace: vi.fn(async () => undefined) },
  }
}

function mountView(options: { width?: number; documentId?: string; runtime?: BuilderEditorRuntime; workspace?: ReturnType<typeof workspace> | WorkspaceContext } = {}) {
  installMatchMedia(options.width ?? 1440)
  return mount(BuilderEditorView, {
    props: { documentId: options.documentId ?? 'bdoc_view_test', runtime: options.runtime },
    global: { provide: { [workspaceContextKey as symbol]: (options.workspace ?? workspace()) as WorkspaceContext } },
  })
}

function clickBodyButton(label: string): void {
  const match = [...document.body.querySelectorAll('button')].reverse().find((button) => button.textContent?.includes(label))
  if (match === undefined) throw new Error(`Missing body button: ${label}`)
  match.click()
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

describe('builder viewport', () => {
  it.each([[1440, 'desktop'], [900, 'tablet'], [390, 'mobile']] as const)('classifies %dpx as %s', async (width, expected) => {
    installMatchMedia(width)
    const viewport = useBuilderViewport()
    await nextTick()
    expect(viewport.mode.value).toBe(expected)
    expect(viewport.width.value).toBe(width)
  })
})

describe('responsive builder workspace', () => {
  it('keeps the reusable editor core independent from personal-site implementations', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/features/builder/views/BuilderEditorView.vue'), 'utf8')
    expect(source).not.toMatch(/from ['"][^'"]*personal-site\//)
  })

  it.each([
    [1440, 'desktop', false, false, true],
    [900, 'tablet', false, true, true],
    [390, 'mobile', false, true, false],
  ] as const)('uses capability layout at %dpx', async (width, mode, permanentInspector, compactNav, dnd) => {
    const wrapper = mountView({ width, runtime: runtime(apiClient()) })
    await flushPromises()
    expect(wrapper.get('[data-testid="builder-workspace"]').attributes('data-editor-mode')).toBe(mode)
    expect(wrapper.find('[data-permanent-inspector]').exists()).toBe(permanentInspector)
    expect(wrapper.find('[data-compact-navigation]').exists()).toBe(compactNav)
    expect(wrapper.find('[data-builder-drag-provider]').exists()).toBe(dnd)
    expect(wrapper.findComponent(BuilderTopbar).props('breakpoint')).toBe(mode)
    wrapper.unmount()
  })

  it('redirects an exact disabled flag without fetching', async () => {
    const api = apiClient()
    const context = workspace()
    mountView({ runtime: runtime(api, false), workspace: context })
    await flushPromises()
    expect(context.router.replace).toHaveBeenCalledWith('/templates')
    expect(api.getDocument).not.toHaveBeenCalled()
  })

  it('redirects safely when the localStorage getter is blocked', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new DOMException('blocked', 'SecurityError') } })
    try {
      const api = apiClient()
      const context = workspace()
      mountView({ runtime: runtime(api, false), workspace: context })
      await flushPromises()
      expect(context.router.replace).toHaveBeenCalledWith('/templates')
      expect(api.getDocument).not.toHaveBeenCalled()
    } finally {
      if (descriptor !== undefined) Object.defineProperty(window, 'localStorage', descriptor)
    }
  })

  it('falls back to memory recovery with a visible notice when persistent storage is blocked', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new DOMException('blocked', 'SecurityError') } })
    try {
      const selectedRuntime = { ...runtime(apiClient()), storage: undefined }
      const wrapper = mountView({ runtime: selectedRuntime })
      await flushPromises()
      expect(wrapper.get('[data-testid="builder-workspace"]').attributes('aria-label')).toBe('页面搭建器')
      expect(wrapper.get('[role="alert"]').text()).toContain('持久存储不可用')
    } finally {
      if (descriptor !== undefined) Object.defineProperty(window, 'localStorage', descriptor)
    }
  })

  it('keeps one Builder session and its recovery queue across a Cookie session refresh', async () => {
    const initial = envelope()
    const api = apiClient(initial)
    let resolveApply!: (value: BuilderDocumentEnvelope) => void
    vi.mocked(api.applyCommands).mockReturnValueOnce(new Promise((resolve) => { resolveApply = resolve }))
    const storage = memoryRecoveryStorage()
    const context = workspace('2026-07-18T12:00:00Z', 'actor-1')
    const selectedRuntime = runtime(api, true, storage)
    const wrapper = mountView({ runtime: selectedRuntime, workspace: context })
    await flushPromises()
    wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', { type: 'UpdatePage', pageId: 'home-page', patch: { title: 'A' } })
    wrapper.findComponent(BuilderTopbar).vm.$emit('save')
    await nextTick()
    context.platformSession.value = {
      ...context.platformSession.value,
      expiresAt: '2026-07-18T13:00:00Z',
    }
    await nextTick()
    wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', { type: 'UpdatePage', pageId: 'home-page', patch: { title: 'B' } })
    const acknowledgement = envelope()
    acknowledgement.document.pages[0]!.title = 'A'
    acknowledgement.document.revision = 1
    acknowledgement.revision = 1
    acknowledgement.pageRevisions['home-page'] = 1
    acknowledgement.etag = 'builder-bdoc_view_test-r1'
    resolveApply(acknowledgement)
    await flushPromises()
    expect(selectedRuntime.createApiClient).toHaveBeenCalledTimes(1)
    expect(api.getDocument).toHaveBeenCalledTimes(1)
    expect([...storage.entries.values()].join('')).toContain('B')
    expect(selectedRuntime.createApiClient).toHaveBeenCalledWith()
    wrapper.unmount()
  })

  it('rejects invalid document IDs before fetching', async () => {
    const api = apiClient()
    const wrapper = mountView({ documentId: '../secret', runtime: runtime(api) })
    await flushPromises()
    expect(api.getDocument).not.toHaveBeenCalled()
    expect(wrapper.get('[data-builder-state="unavailable"]').text()).toContain('未发起网络请求')
  })

  it('creates the Cookie-backed API client and requires an authenticated actor', async () => {
    const api = apiClient()
    const context = workspace('2026-07-18T12:00:00Z', 'actor-9')
    const selectedRuntime = runtime(api)
    mountView({ runtime: selectedRuntime, workspace: context })
    await flushPromises()
    expect(selectedRuntime.createApiClient).toHaveBeenCalledWith()

    const missingActorApi = apiClient()
    const unavailable = mountView({ runtime: runtime(missingActorApi), workspace: workspace('2026-07-18T12:00:00Z', '') })
    await flushPromises()
    expect(unavailable.get('[data-builder-state="read-only"]').text()).toContain('重新登录')
    expect(missingActorApi.getDocument).not.toHaveBeenCalled()
  })

  it.each([
    [401, 'token_expired', '登录已失效，请重新登录'],
    [403, 'permission_denied', '没有编辑权限'],
  ] as const)('maps %d to a sanitized read-only state', async (status, code, message) => {
    const api = apiClient()
    vi.mocked(api.getDocument).mockRejectedValueOnce(new BuilderApiError(status, code, 'Bearer secret-token', 'request-auth-safe'))
    const wrapper = mountView({ runtime: runtime(api) })
    await flushPromises()
    const state = wrapper.get('[data-builder-state="read-only"]')
    expect(state.text()).toContain(message)
    expect(state.text()).toContain('request-auth-safe')
    expect(state.text()).not.toContain('secret-token')
  })

  it('shows loading, not-found and unavailable states without leaking details', async () => {
    let resolve!: (value: BuilderDocumentEnvelope) => void
    const pending = new Promise<BuilderDocumentEnvelope>((done) => { resolve = done })
    const loadingApi = apiClient()
    vi.mocked(loadingApi.getDocument).mockReturnValueOnce(pending)
    const loading = mountView({ runtime: runtime(loadingApi) })
    expect(loading.get('[data-builder-state="loading"]').text()).toContain('正在加载')
    resolve(envelope())
    await flushPromises()

    const missingApi = apiClient()
    vi.mocked(missingApi.getDocument).mockRejectedValueOnce(new BuilderApiError(404, 'document_not_found', 'internal path /secret', 'request-safe'))
    const missing = mountView({ runtime: runtime(missingApi) })
    await flushPromises()
    expect(missing.get('[data-builder-state="not-found"]').text()).not.toContain('/secret')
    expect(missing.text()).toContain('request-safe')

    const networkApi = apiClient()
    vi.mocked(networkApi.getDocument).mockRejectedValueOnce(new Error('token=secret'))
    const unavailable = mountView({ runtime: runtime(networkApi) })
    await flushPromises()
    expect(unavailable.get('[data-builder-state="unavailable"]').text()).not.toContain('secret')
  })

  it('exposes every desktop resource and compact mobile actions', async () => {
    const desktop = mountView({ runtime: runtime(apiClient()) })
    await flushPromises()
    expect(desktop.findAll('button.builder-tool-rail__button').map((button) => button.text())).toEqual([
      '页面', '组件', '图层', '属性', '主题', '资产', '数据', '历史',
    ])
    const pages = desktop.get('button[aria-controls="builder-resource-panel"]')
    await pages.trigger('click')
    expect(desktop.find('[data-permanent-resource]').exists()).toBe(false)
    const assets = desktop.findAll('button.builder-tool-rail__button').find((button) => button.text() === '资产')!
    await assets.trigger('click')
    expect(desktop.findComponent(BuilderResourcePanel).props('kind')).toBe('assets')
    expect(desktop.findComponent(BuilderResourcePanel).text()).toContain('当前文档暂无资产')
    const data = desktop.findAll('button.builder-tool-rail__button').find((button) => button.text() === '数据')!
    await data.trigger('click')
    expect(desktop.findComponent(BuilderResourcePanel).props('kind')).toBe('data')
    const themes = desktop.findAll('button.builder-tool-rail__button').find((button) => button.text() === '主题')!
    await themes.trigger('click')
    expect(desktop.findComponent(BuilderResourcePanel).props('kind')).toBe('themes')
    expect(desktop.findComponent(BuilderResourcePanel).text()).toContain('Default')
    const history = desktop.findAll('button.builder-tool-rail__button').find((button) => button.text() === '历史')!
    desktop.findComponent(BuilderResourcePanel).vm.$emit('dispatch', { type: 'UpdatePage', pageId: 'home-page', patch: { title: 'History edit' } })
    await nextTick()
    await history.trigger('click')
    expect(desktop.findComponent(BuilderResourcePanel).props('kind')).toBe('history')
    expect(desktop.findComponent(BuilderVersionDrawer).props('show')).toBe(false)
    await desktop.findComponent(BuilderResourcePanel).findAll('button').find((button) => button.text().includes('撤销'))!.trigger('click')
    expect(desktop.findComponent(BuilderTopbar).props('pageTitle')).toBe('Home')

    const mobile = mountView({ width: 390, runtime: runtime(apiClient()) })
    await flushPromises()
    expect(mobile.get('[aria-label="移动编辑操作"]').findAll('button').map((button) => button.text())).toEqual(['内容', '主题', '更多', '保存'])
    const mobileTheme = mobile.get('[aria-label="移动编辑操作"]').findAll('button')[1]!
    await mobileTheme.trigger('click')
    expect(mobileTheme.attributes('aria-pressed')).toBe('true')
    expect(mobile.findComponent(BuilderResourcePanel).props('kind')).toBe('themes')
  })

  it('shows every trusted package asset and distinguishes document references', async () => {
    const initial = envelope()
    initial.document.assetIds = ['used-asset']
    const templatePackage = () => {
      const value = createTestTemplatePackage()
      value.catalog.assets = [
        { id: 'used-asset', path: '/personal-site/v1/assets/used.svg', kind: 'image' },
        { id: 'available-asset', path: '/personal-site/v1/assets/available.svg', kind: 'image' },
      ]
      return value
    }
    const selectedRuntime = runtime(apiClient(initial))
    selectedRuntime.packageProvider = new TemplatePackageProvider([templatePackage])
    const wrapper = mountView({ runtime: selectedRuntime })
    await flushPromises()
    await wrapper.findAll('button.builder-tool-rail__button').find((button) => button.text() === '资产')!.trigger('click')
    const panel = wrapper.findComponent(BuilderResourcePanel)
    const assets = panel.findAll('li').map((asset) => ({
      id: asset.get('strong').text(),
      thumbnail: asset.get('img').attributes('src'),
      status: asset.get('span').text(),
    }))
    expect(assets).toEqual([
      { id: 'used-asset', thumbnail: '/personal-site/v1/assets/used.svg', status: '当前文档已引用' },
      { id: 'available-asset', thumbnail: '/personal-site/v1/assets/available.svg', status: '可信包资源' },
    ])
  })

  it('applies a rail theme to the authoritative document and canvas immediately', async () => {
    localStorage.setItem('yk.personal-site.theme', 'default')
    const templatePackage = () => {
      const value = createTestTemplatePackage()
      value.themeIds = ['default', 'alternate']
      value.catalog.themes = [
        ...value.catalog.themes,
        { id: 'alternate', name: 'Alternate', mode: 'dark', motionScale: 1, backgroundEffect: null, tokens: {} },
      ]
      return value
    }
    const selectedRuntime = runtime(apiClient())
    selectedRuntime.packageProvider = new TemplatePackageProvider([templatePackage])
    const wrapper = mountView({ runtime: selectedRuntime })
    await flushPromises()
    await wrapper.findAll('button.builder-tool-rail__button').find((button) => button.text() === '主题')!.trigger('click')
    await wrapper.findComponent(BuilderResourcePanel).findAll('button').find((button) => button.text().includes('Alternate'))!.trigger('click')
    await nextTick()
    expect(wrapper.findComponent(BuilderCanvas).props('themeId')).toBe('alternate')
    expect(wrapper.findComponent(BuilderCanvas).get('[data-builder-output]').attributes('data-theme')).toBe('alternate')
    localStorage.clear()
  })

  it.each([320, 390])('keeps compact mobile actions in one bounded row at %dpx', async (width) => {
    const wrapper = mountView({ width, runtime: runtime(apiClient()) })
    await flushPromises()
    const nav = wrapper.get('.builder-mobile-actions')
    const body = wrapper.get('.builder-editor__body')
    const buttons = nav.findAll('.builder-mobile-actions__button')
    expect(buttons).toHaveLength(4)
    expect(buttons.every((button) => button.attributes('tabindex') !== '-1')).toBe(true)
    expect(resolvedCssProperty(nav.element, 'grid-template-columns', width)).toContain('repeat(4')
    expect(resolvedCssProperty(nav.element, 'grid-template-rows', width)).not.toBe('')
    expect(resolvedCssProperty(nav.element, 'min-height', width)).toBe('var(--builder-mobile-actions-height)')
    expect(resolvedCssProperty(body.element, 'padding-bottom', width)).toBe('var(--builder-mobile-actions-height)')
    expect(resolvedCssProperty(buttons[0]!.element, 'min-width', width)).toBe('0')
    expect(resolvedCssProperty(buttons[0]!.element, 'block-size', width)).toBe('var(--builder-mobile-action-height)')
  })

  it('keeps the complete desktop workspace when the optional drag provider fails', async () => {
    const loadDragProvider = vi.fn(async () => { throw new Error('chunk unavailable') })
    const selectedRuntime = { ...runtime(apiClient()), loadDragProvider }
    const wrapper = mountView({ runtime: selectedRuntime })
    await flushPromises()
    expect(loadDragProvider).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.builder-editor__body').exists()).toBe(true)
    expect(wrapper.findComponent(BuilderCanvas).exists()).toBe(true)
    expect(wrapper.text()).toContain('拖拽不可用，可继续使用图层或键盘操作')
  })

  it('does not load the drag provider on mobile and mounts an injected provider on desktop', async () => {
    const Provider = defineComponent({
      name: 'InjectedDragProvider',
      setup(_props, { slots }) { return () => slots.default?.() },
    })
    const mobileLoader = vi.fn(async () => Provider)
    const mobile = mountView({ width: 390, runtime: { ...runtime(apiClient()), loadDragProvider: mobileLoader } })
    await flushPromises()
    expect(mobileLoader).not.toHaveBeenCalled()
    const desktopLoader = vi.fn(async () => Provider)
    const desktop = mountView({ runtime: { ...runtime(apiClient()), loadDragProvider: desktopLoader } })
    await flushPromises()
    expect(desktopLoader).toHaveBeenCalledTimes(1)
    expect(desktop.findComponent(Provider).exists()).toBe(true)
  })

  it('applies a real preview width and fails closed while previewing', async () => {
    const wrapper = mountView({ runtime: runtime(apiClient()) })
    await flushPromises()
    const resource = wrapper.findComponent(BuilderResourcePanel)
    wrapper.findComponent(BuilderTopbar).vm.$emit('update:breakpoint', 'mobile')
    await nextTick()
    const previewViewport = wrapper.get('[data-preview-breakpoint="mobile"]')
    expect(previewViewport.attributes('style')).toContain('390px')

    wrapper.findComponent(BuilderTopbar).vm.$emit('update:previewing', true)
    await flushPromises()
    expect(wrapper.find('[data-builder-drag-provider]').exists()).toBe(false)
    expect(wrapper.findComponent(BuilderResourcePanel).exists()).toBe(false)
    expect(wrapper.find('.builder-tool-rail').exists()).toBe(false)
    expect(wrapper.find('.builder-editor__inspector').exists()).toBe(false)
    expect(wrapper.find('[aria-label="移动编辑操作"]').exists()).toBe(false)
    const canvas = wrapper.findComponent(BuilderCanvas)
    expect(canvas.props('interactive')).toBe(false)
    expect(canvas.props('selectedNodeId')).toBeNull()
    await canvas.get('[data-builder-node-id]').trigger('click')
    expect(canvas.emitted('select')).toBeUndefined()
    resource.vm.$emit('dispatch', { type: 'UpdatePage', pageId: 'home-page', patch: { title: '不应写入' } })
    canvas.vm.$emit('select', 'hero-main')
    await nextTick()
    expect(wrapper.findComponent(BuilderTopbar).props('pageTitle')).toBe('Home')
    expect(canvas.props('selectedNodeId')).toBeNull()
    expect(wrapper.findComponent(BuilderTopbar).find('button[aria-label="撤销"]').exists()).toBe(false)

    wrapper.findComponent(BuilderTopbar).vm.$emit('update:previewing', false)
    await flushPromises()
    expect(wrapper.findComponent(BuilderResourcePanel).exists()).toBe(true)
    expect(wrapper.find('[data-builder-drag-provider]').exists()).toBe(true)
  })

  it('keeps the 900px tablet preview on one full-width canvas track', async () => {
    const wrapper = mountView({ width: 900, runtime: runtime(apiClient()) })
    await flushPromises()
    wrapper.findComponent(BuilderTopbar).vm.$emit('update:previewing', true)
    await nextTick()

    const body = wrapper.get('.builder-editor__body--preview')
    expect(resolvedCssProperty(body.element, 'grid-template-columns', 900)).toBe('minmax(0, 1fr)')
    expect([...body.element.children].filter((child) => child.classList.contains('builder-editor__canvas'))).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps device controls and exit preview available on mobile', async () => {
    const wrapper = mountView({ width: 390, runtime: runtime(apiClient()) })
    await flushPromises()
    wrapper.findComponent(BuilderTopbar).vm.$emit('update:previewing', true)
    await nextTick()
    const topbar = wrapper.findComponent(BuilderTopbar)
    expect(topbar.find('#builder-preview-breakpoint').exists()).toBe(true)
    expect(topbar.find('#builder-canvas-zoom').exists()).toBe(true)
    expect(topbar.findAll('button').some((button) => button.text() === '退出预览')).toBe(true)
    expect(wrapper.find('[aria-label="移动编辑操作"]').exists()).toBe(false)
  })

  it('ignores stale document responses and keeps fetched documents immutable', async () => {
    const resolvers = new Map<string, (value: BuilderDocumentEnvelope) => void>()
    const api = apiClient()
    vi.mocked(api.getDocument).mockImplementation((id) => new Promise((resolve) => { resolvers.set(id, resolve) }))
    const selectedRuntime = runtime(api)
    const wrapper = mountView({ documentId: 'bdoc_first', runtime: selectedRuntime })
    await wrapper.setProps({ documentId: 'bdoc_second' })
    const second = envelope('bdoc_second')
    second.document.pages[0]!.title = '第二个文档'
    resolvers.get('bdoc_second')!(second)
    await flushPromises()
    expect(wrapper.findComponent(BuilderResourcePanel).props('document').id).toBe('bdoc_second')
    resolvers.get('bdoc_first')!(envelope('bdoc_first'))
    await flushPromises()
    expect(wrapper.findComponent(BuilderResourcePanel).props('document').id).toBe('bdoc_second')

    wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', {
      type: 'UpdatePage', pageId: 'home-page', patch: { title: '新的首页' },
    })
    await nextTick()
    expect(wrapper.findComponent(BuilderTopbar).props('pageTitle')).toBe('新的首页')
    expect(second.document.pages[0]!.title).toBe('第二个文档')
  })

  it('wires canvas selection and inspector commands through the session', async () => {
    const wrapper = mountView({ runtime: runtime(apiClient()) })
    await flushPromises()
    wrapper.findComponent(BuilderCanvas).vm.$emit('select', 'hero-main')
    await nextTick()
    const inspector = wrapper.findComponent(BuilderInspector)
    expect(inspector.props('selectedNodeId')).toBe('hero-main')
    inspector.vm.$emit('dispatch', { type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: '已更新标题' } })
    await nextTick()
    const updated = wrapper.findComponent(BuilderResourcePanel).props('document')
    expect(updated.pages[0].root.children.default[0].children.default[0].children.default[0].props.heading).toBe('已更新标题')
  })

  it('uses the real 390px viewport for inspector authorization while desktop is only a canvas preview', async () => {
    const wrapper = mountView({ width: 390, runtime: runtime(apiClient()) })
    await flushPromises()
    wrapper.findComponent(BuilderCanvas).vm.$emit('select', 'hero-main')
    wrapper.findComponent(BuilderTopbar).vm.$emit('update:breakpoint', 'desktop')
    await nextTick()
    await wrapper.get('[aria-label="移动编辑操作"]').findAll('button')
      .find((button) => button.text() === '内容')!.trigger('click')
    await flushPromises()

    const inspector = wrapper.findComponent(BuilderInspector)
    expect(wrapper.get('[data-preview-breakpoint="desktop"]')).toBeDefined()
    expect(inspector.props('breakpoint')).toBe('mobile')

    inspector.vm.$emit('dispatch', {
      type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'gap',
      breakpoint: 'desktop', value: 48,
    })
    inspector.vm.$emit('dispatch', {
      type: 'UpdateEffects', nodeId: 'hero-main',
      effects: [{ id: 'scroll-reveal', enabled: true, intensity: 'high', options: {} }],
    })
    await nextTick()

    const hero = wrapper.findComponent(BuilderCanvas).props('page')
      .root.children.default[0].children.default[0].children.default[0]
    expect(hero.responsive.gap).toBeUndefined()
    expect(hero.effects).toEqual([])
    expect(wrapper.findAll('[role="alert"]').some((notice) => notice.text().length > 0)).toBe(true)
  })

  it('rejects desktop direct commands that forge undeclared inspector targets', async () => {
    const wrapper = mountView({ width: 1440, runtime: runtime(apiClient()) })
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === '属性')!.trigger('click')

    wrapper.findComponent(BuilderInspector).vm.$emit('dispatch', {
      type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'forged-layout',
      breakpoint: 'desktop', value: 48,
    })
    wrapper.findComponent(BuilderInspector).vm.$emit('dispatch', {
      type: 'UpdateEffects', nodeId: 'hero-main',
      effects: [{ id: 'scroll-reveal', enabled: true, intensity: 'high', options: {} }],
    })
    wrapper.findComponent(BuilderInspector).vm.$emit('dispatch', {
      type: 'UpdateEffects', nodeId: 'hero-main',
      effects: [{ id: 'test-fade', enabled: true, intensity: 'high', options: { forged: true } }],
    })
    await nextTick()
    const hero = wrapper.findComponent(BuilderResourcePanel).props('document')
      .pages[0].root.children.default[0].children.default[0].children.default[0]
    expect(hero.responsive['forged-layout']).toBeUndefined()
    expect(hero.effects).toEqual([])
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('fails closed for every structural command emitted directly at 390px', async () => {
    const initial = envelope()
    const wrapper = mountView({ width: 390, runtime: runtime(apiClient(initial)) })
    await flushPromises()
    await wrapper.get('[aria-label="移动编辑操作"]').findAll('button')
      .find((button) => button.text() === '内容')!.trigger('click')
    await flushPromises()
    const inspector = wrapper.findComponent(BuilderInspector)
    const page = structuredClone(initial.document.pages[0]!)
    page.id = 'forged-page'
    const node = structuredClone(page.root.children.default[0]!)
    node.id = 'forged-node'
    const commands = [
      { type: 'AddPage', page },
      { type: 'MovePage', pageId: page.id, index: 0 },
      { type: 'RemovePage', pageId: initial.document.pages[0]!.id },
      { type: 'InsertNode', parentId: initial.document.pages[0]!.root.id, slot: 'default', index: 0, node },
      { type: 'MoveNode', nodeId: 'hero-main', parentId: initial.document.pages[0]!.root.id, slot: 'default', index: 0 },
      { type: 'RemoveNode', nodeId: 'hero-main' },
      { type: 'DuplicateNode', nodeId: 'hero-main', newIds: { 'hero-main': 'forged-copy' } },
      { type: 'WrapNodes', nodeIds: ['hero-main'], parentId: initial.document.pages[0]!.root.id, slot: 'default', index: 0, wrapper: node },
    ] as const
    const before = JSON.stringify(wrapper.findComponent(BuilderCanvas).props('page'))
    for (const command of commands) inspector.vm.$emit('dispatch', command)
    await nextTick()
    expect(JSON.stringify(wrapper.findComponent(BuilderCanvas).props('page'))).toBe(before)
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('rejects a tablet MoveNode across slots of the same parent', async () => {
    const initial = envelope()
    const container = initial.document.pages[0]!.root.children.default[0]!.children.default[0]!
    container.children.secondary = []
    const wrapper = mountView({ width: 900, runtime: runtime(apiClient(initial)) })
    await flushPromises()
    await wrapper.findAll('button.builder-tool-rail__button')
      .find((button) => button.text() === '属性')!.trigger('click')
    await flushPromises()

    wrapper.findComponent(BuilderInspector).vm.$emit('dispatch', {
      type: 'MoveNode', nodeId: 'hero-main', parentId: container.id,
      slot: 'secondary', index: 0,
    })
    await nextTick()

    const updatedContainer = wrapper.findComponent(BuilderCanvas).props('page')
      .root.children.default[0]!.children.default[0]!
    expect(updatedContainer.children.default.map((node) => node.id)).toContain('hero-main')
    expect(updatedContainer.children.secondary).toEqual([])
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('allows a tablet MoveNode reorder within the exact same parent slot', async () => {
    const initial = envelope()
    const container = initial.document.pages[0]!.root.children.default[0]!.children.default[0]!
    const sibling = structuredClone(container.children.default[0]!)
    sibling.id = 'hero-sibling'
    container.children.default.push(sibling)
    const wrapper = mountView({ width: 900, runtime: runtime(apiClient(initial)) })
    await flushPromises()
    await wrapper.findAll('button.builder-tool-rail__button')
      .find((button) => button.text() === '属性')!.trigger('click')
    await flushPromises()

    wrapper.findComponent(BuilderInspector).vm.$emit('dispatch', {
      type: 'MoveNode', nodeId: 'hero-main', parentId: container.id,
      slot: 'default', index: 1,
    })
    await nextTick()

    const updatedContainer = wrapper.findComponent(BuilderCanvas).props('page')
      .root.children.default[0]!.children.default[0]!
    expect(updatedContainer.children.default.map((node) => node.id)).toEqual([
      'hero-sibling', 'hero-main',
    ])
  })

  it('allows a desktop nested MoveNode and rejects stale, root, and invalid-slot sources', async () => {
    const initial = envelope()
    const section = initial.document.pages[0]!.root.children.default[0]!
    const sourceContainer = section.children.default[0]!
    const targetContainer = structuredClone(sourceContainer)
    targetContainer.id = 'target-container'
    targetContainer.children.default = []
    section.children.default.push(targetContainer)
    const wrapper = mountView({ width: 1440, runtime: runtime(apiClient(initial)) })
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === '属性')!.trigger('click')


    wrapper.findComponent(BuilderInspector).vm.$emit('dispatch', {
      type: 'MoveNode', nodeId: 'hero-main', parentId: targetContainer.id,
      slot: 'default', index: 0,
    })
    await nextTick()
    let updated = wrapper.findComponent(BuilderResourcePanel).props('document')
    expect(findBuilderNode(updated, targetContainer.id)!.children.default.map((node) => node.id)).toEqual(['hero-main'])

    const snapshot = JSON.stringify(updated)
    for (const command of [
      { type: 'MoveNode', nodeId: 'stale-node', parentId: sourceContainer.id, slot: 'default', index: 0 },
      { type: 'MoveNode', nodeId: initial.document.pages[0]!.root.id, parentId: sourceContainer.id, slot: 'default', index: 0 },
      { type: 'MoveNode', nodeId: 'hero-main', parentId: targetContainer.id, slot: 'missing', index: 0 },
    ] as const) wrapper.findComponent(BuilderInspector).vm.$emit('dispatch', command)
    await nextTick()
    updated = wrapper.findComponent(BuilderResourcePanel).props('document')
    expect(JSON.stringify(updated)).toBe(snapshot)
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('maps hosted internal navigation to Builder page selection without entering the app router', async () => {
    const initial = envelope()
    const work = structuredClone(initial.document.pages[0]!)
    work.id = 'work-page'
    work.key = 'work'
    work.title = 'Work page'
    work.routePath = '/work'
    work.sortOrder = 1
    const pending = [work.root]
    while (pending.length > 0) {
      const node = pending.pop()!
      node.id = `work-${node.id}`
      for (const children of Object.values(node.children)) pending.push(...children)
    }
    initial.document.pages.push(work)
    initial.pageRevisions[work.id] = 0
    const wrapper = mountView({ runtime: runtime(apiClient(initial)) })
    await flushPromises()

    wrapper.findComponent(BuilderCanvas).vm.$emit('navigate', '/work')
    await nextTick()

    expect(wrapper.findComponent(BuilderTopbar).props('pageTitle')).toBe('Work page')
    expect(wrapper.findComponent(BuilderCanvas).props('navigationMode')).toBe('host')
  })

  it('creates and selects a blank page with an empty insertion container', async () => {
    const selectedRuntime = runtime(apiClient(envelope()))
    const wrapper = mountView({ runtime: selectedRuntime })
    await flushPromises()
    await wrapper.get('[data-add-blank-page]').trigger('click')
    const panel = wrapper.findComponent(BuilderResourcePanel)
    const updated = panel.props('document')
    expect(updated.pages).toHaveLength(2)
    const blank = updated.pages[1]!
    expect(panel.props('selectedPageId')).toBe(blank.id)
    const container = blank.root.children.default[0]!.children.default[0]!
    expect(container.componentType).toBe('layout.container')
    expect(container.children.default).toEqual([])
    expect(validateBuilderDocument(updated, selectedRuntime.packageProvider.require('test-package', '1.0.0').components)).toEqual([])
  })

  it('adds a valid cloned page with fresh iterative IDs and no source mutation', async () => {
    const initial = envelope()
    const sourceSnapshot = JSON.stringify(initial.document.pages[0])
    const selectedRuntime = runtime(apiClient(initial))
    const wrapper = mountView({ runtime: selectedRuntime })
    await flushPromises()
    await wrapper.findComponent(BuilderPagesPanel).findAll('button').find((button) => button.text() === '复制当前页')!.trigger('click')
    await nextTick()
    const updated = wrapper.findComponent(BuilderResourcePanel).props('document')
    expect(updated.pages).toHaveLength(2)
    expect(validateBuilderDocument(updated, selectedRuntime.packageProvider.require('test-package', '1.0.0').components)).toEqual([])
    expect(JSON.stringify(initial.document.pages[0])).toBe(sourceSnapshot)
    const ids = (root: typeof updated.pages[0]['root']) => {
      const result: string[] = []
      const pending = [root]
      while (pending.length > 0) {
        const node = pending.pop()!
        result.push(node.id)
        for (const children of Object.values(node.children)) pending.push(...children)
      }
      return result
    }
    const originalIds = new Set(ids(updated.pages[0].root))
    expect(ids(updated.pages[1].root).every((id) => !originalIds.has(id))).toBe(true)
  })

  it.each([
    ['more than 1000 nodes', (document: BuilderDocument) => {
      const source = document.pages[0]!.root.children.default[0]!
      document.pages[0]!.root.children.default = Array.from({ length: 1000 }, (_, index) => ({
        ...source,
        id: `wide-node-${index}`,
        props: { ...source.props },
        styles: { ...source.styles },
        responsive: { ...source.responsive },
        effects: [...source.effects],
        bindings: { ...source.bindings },
        visibility: { ...source.visibility },
        editor: { ...source.editor },
        children: {},
      }))
    }],
    ['a node deeper than 64 levels', (document: BuilderDocument) => {
      let parent = document.pages[0]!.root
      const source = parent.children.default[0]!
      parent.children = {}
      for (let depth = 1; depth <= 65; depth += 1) {
        const child: BuilderNode = {
          ...source,
          id: `deep-node-${depth}`,
          props: { ...source.props },
          styles: { ...source.styles },
          responsive: { ...source.responsive },
          effects: [...source.effects],
          bindings: { ...source.bindings },
          visibility: { ...source.visibility },
          editor: { ...source.editor },
          children: {},
        }
        parent.children.default = [child]
        parent = child
      }
    }],
    ['serialized page data above the byte budget', (document: BuilderDocument) => {
      document.pages[0]!.root.props.oversized = 'x'.repeat(193 * 1024)
    }],
  ])('rejects cloning %s before crypto or dispatch', async (_label, makeUnsafe) => {
    const initial = envelope()
    const api = apiClient(initial)
    const wrapper = mountView({ runtime: runtime(api) })
    await flushPromises()
    const current = wrapper.findComponent(BuilderResourcePanel).props('document') as BuilderDocument
    makeUnsafe(current)
    const sourceSnapshot = JSON.stringify(current)
    const randomUuid = vi.spyOn(globalThis.crypto, 'randomUUID')
    randomUuid.mockClear()

    await wrapper.findComponent(BuilderPagesPanel).findAll('button').find((button) => button.text() === '复制当前页')!.trigger('click')
    await nextTick()

    expect(randomUuid).not.toHaveBeenCalled()
    expect(api.applyCommands).not.toHaveBeenCalled()
    expect(wrapper.findComponent(BuilderResourcePanel).props('document').pages).toHaveLength(1)
    expect(JSON.stringify(current)).toBe(sourceSnapshot)
    expect(wrapper.findComponent(BuilderPagesPanel).text()).toContain('无法应用页面操作')
    expect(wrapper.findAll('[role="alert"]').some((notice) => notice.text() === '当前页面内容过大，无法复制。')).toBe(true)
  })

  it('provides mobile undo and redo through the compact overflow after a content edit', async () => {
    const wrapper = mountView({ width: 390, runtime: runtime(apiClient()) })
    await flushPromises()
    document.body.appendChild(wrapper.element)
    wrapper.findComponent(BuilderCanvas).vm.$emit('select', 'hero-main')
    await nextTick()
    await wrapper.get('[aria-label="移动编辑操作"]').findAll('button').find((button) => button.text() === '内容')!.trigger('click')
    await flushPromises()
    const input = [...document.body.querySelectorAll<HTMLInputElement>('.builder-inspector-field input')].find((candidate) => candidate.value.includes('Build a memorable'))!
    input.value = '手机内容'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new FocusEvent('blur', { bubbles: true }))
    await flushPromises()
    const topbar = wrapper.findComponent(BuilderTopbar)
    expect(topbar.props('compact')).toBe(true)
    expect(topbar.props('canUndo')).toBe(true)
    expect(topbar.find('button[aria-label="撤销"]').exists()).toBe(false)
    expect(wrapper.findComponent(BuilderCanvas).props('page').root.children.default[0].children.default[0].children.default[0].props.heading).toBe('手机内容')
    const actions = wrapper.findComponent(BuilderMobileActions)
    const menu = actions.findComponent(NDropdown)
    expect(menu.props('options')).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'undo', disabled: false }),
      expect.objectContaining({ key: 'redo', disabled: true }),
    ]))
    ;(menu.vm.$.vnode.props?.onSelect as ((key: string) => void))('undo')
    await nextTick()
    expect(wrapper.findComponent(BuilderCanvas).props('page').root.children.default[0].children.default[0].children.default[0].props.heading).toBe('Build a memorable personal presence')
    ;(menu.vm.$.vnode.props?.onSelect as ((key: string) => void))('redo')
    await nextTick()
    expect(wrapper.findComponent(BuilderCanvas).props('page').root.children.default[0].children.default[0].children.default[0].props.heading).toBe('手机内容')
    wrapper.unmount()
  })

  it('opens mobile version and template flows from the compact overflow', async () => {
    const wrapper = mountView({ width: 390, runtime: runtime(apiClient()) })
    await flushPromises()
    const actions = wrapper.findComponent(BuilderMobileActions)
    const menu = actions.findComponent(NDropdown)
    const select = menu.vm.$.vnode.props?.onSelect as ((key: string) => void)

    select('version')
    await nextTick()
    expect(wrapper.findComponent(BuilderVersionDrawer).props('show')).toBe(true)
    wrapper.findComponent(BuilderVersionDrawer).vm.$emit('update:show', false)
    await nextTick()

    select('template')
    await nextTick()
    expect(wrapper.findComponent(SavePersonalTemplateDialog).props('show')).toBe(true)
  })

  it('exposes an explicit mobile retry action after a save error', async () => {
    const api = apiClient()
    vi.mocked(api.applyCommands)
      .mockRejectedValueOnce(new BuilderApiError(400, 'invalid_command', 'internal details', 'request-mobile-retry'))
      .mockRejectedValueOnce(new BuilderApiError(401, 'token_expired', 'server secret', 'request-mobile-auth'))
    const storage = memoryRecoveryStorage()
    const wrapper = mountView({ width: 390, runtime: runtime(api, true, storage) })
    await flushPromises()
    document.body.appendChild(wrapper.element)
    wrapper.findComponent(BuilderCanvas).vm.$emit('select', 'hero-main')
    await nextTick()
    await wrapper.get('[aria-label="移动编辑操作"]').findAll('button').find((button) => button.text() === '内容')!.trigger('click')
    await flushPromises()
    const inspector = wrapper.findComponent(BuilderInspector)
    inspector.vm.$emit('dispatch', { type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: '待重试内容' } })
    await nextTick()

    await wrapper.get('[aria-label="移动编辑操作"]').findAll('button').find((button) => button.text() === '保存')!.trigger('click')
    await flushPromises()
    const retry = wrapper.get('[aria-label="移动编辑操作"]').findAll('button').find((button) => button.text() === '重试')!
    expect(retry.attributes('aria-label')).toBe('重试')
    expect(api.applyCommands).toHaveBeenCalledTimes(1)

    await retry.trigger('click')
    await flushPromises()
    expect(api.applyCommands).toHaveBeenCalledTimes(2)
    const state = wrapper.get('[data-builder-state="read-only"]')
    expect(state.text()).toContain('request-mobile-auth')
    expect(state.text()).not.toContain('server secret')
    expect([...storage.entries.values()].join('')).toContain('待重试内容')
    wrapper.unmount()
  })

  it('restores focus after a tablet drawer closes', async () => {
    const wrapper = mountView({ width: 900, runtime: runtime(apiClient()) })
    await flushPromises()
    document.body.appendChild(wrapper.element)
    const pages = wrapper.findAll('button.builder-tool-rail__button').find((button) => button.text() === '页面')!
    await pages.trigger('click')
    expect(pages.attributes('aria-controls')).toBe('builder-resource-panel')
    const drawer = wrapper.findAllComponents(NDrawer)[0]!
    expect(drawer.props('show')).toBe(true)
    drawer.vm.$emit('update:show', false)
    await nextTick()
    const afterLeave = drawer.vm.$.vnode.props?.onAfterLeave as (() => void) | undefined
    expect(afterLeave).toBeTypeOf('function')
    afterLeave!()
    await flushPromises()
    expect(document.activeElement).toBe(pages.element)
    wrapper.unmount()
  })

  it('reflects actual rail expansion and only references mounted panels', async () => {
    const tablet = mountView({ width: 900, runtime: runtime(apiClient()) })
    await flushPromises()
    const pages = tablet.get('button[aria-controls], button.builder-tool-rail__button')
    expect(pages.attributes('aria-pressed')).toBe('false')
    expect(pages.attributes('aria-controls')).toBeUndefined()
    await pages.trigger('click')
    expect(pages.attributes('aria-pressed')).toBe('true')
    expect(tablet.find(`#${pages.attributes('aria-controls')}`).exists() || document.getElementById(pages.attributes('aria-controls')!)).toBeTruthy()
    const drawer = tablet.findAllComponents(NDrawer)[0]!
    drawer.vm.$emit('update:show', false)
    await nextTick()
    expect(pages.attributes('aria-pressed')).toBe('false')
    expect(pages.attributes('aria-controls')).toBeUndefined()
  })

  it('does not create a version from a stale document session', async () => {
    let resolveApply!: (value: BuilderDocumentEnvelope) => void
    const apiA = apiClient(envelope('bdoc_version_a'))
    vi.mocked(apiA.applyCommands).mockReturnValueOnce(new Promise((resolve) => { resolveApply = resolve }))
    const runtimeA = runtime(apiA)
    const apiB = apiClient(envelope('bdoc_version_b'))
    const runtimeB = runtime(apiB)
    const wrapper = mountView({ documentId: 'bdoc_version_a', runtime: runtimeA })
    await flushPromises()
    wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', { type: 'UpdatePage', pageId: 'home-page', patch: { title: 'A pending' } })
    wrapper.findComponent(BuilderTopbar).vm.$emit('version')
    await nextTick()
    clickBodyButton('创建版本')
    await nextTick()
    await wrapper.setProps({ documentId: 'bdoc_version_b', runtime: runtimeB })
    await flushPromises()
    const acknowledgement = envelope('bdoc_version_a')
    acknowledgement.document.pages[0]!.title = 'A pending'
    acknowledgement.document.revision = 1
    acknowledgement.revision = 1
    acknowledgement.pageRevisions['home-page'] = 1
    acknowledgement.etag = 'builder-bdoc_version_a-r1'
    resolveApply(acknowledgement)
    await flushPromises()
    expect(apiA.createVersion).not.toHaveBeenCalled()
    expect(apiB.createVersion).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('创建版本失败')
  })

  it('creates a version with the active session revision and ETag', async () => {
    const api = apiClient()
    const wrapper = mountView({ runtime: runtime(api) })
    await flushPromises()
    wrapper.findComponent(BuilderTopbar).vm.$emit('version')
    await nextTick()
    clickBodyButton('创建版本')
    await nextTick()
    await flushPromises()
    expect(api.createVersion).toHaveBeenCalledWith('bdoc_view_test', { baseRevision: 0 }, 'builder-bdoc_view_test-r0')
  })

  it('opens the public address for a reader while keeping publication actions disabled', async () => {
    const initial = envelope()
    initial.document.templatePackageId = 'personal-site'
    initial.document.templatePackageVersion = '1.0.0'
    const api = apiClient(initial)
    vi.mocked(api.getPublication).mockResolvedValue({ versionId: 'live', versionNumber: 1 })
    vi.mocked(api.listVersions).mockResolvedValue({ versions: [], requestId: '' })
    const selectedRuntime = runtime(api)
    selectedRuntime.packageProvider = new TemplatePackageProvider([
      () => ({ ...createTestTemplatePackage(), id: 'personal-site', version: '1.0.0' }),
    ])
    const context = workspace()
    context.platformSession.value.permissions = [{ code: 'builder.read' }]
    const wrapper = mountView({ runtime: selectedRuntime, workspace: context })
    await flushPromises()
    await wrapper.get('[data-open-versions]').trigger('click')
    await flushPromises()
    expect(api.getPublication).toHaveBeenCalledWith(initial.document.id)
    expect(document.querySelector('[data-published-site]')?.getAttribute('href')).toBe('/s/' + initial.document.id)
    expect(wrapper.getComponent(BuilderVersionDrawer).props('readOnly')).toBe(true)
    expect(api.publishVersion).not.toHaveBeenCalled()
  })

  it('maps a post-load version permission error to a sanitized reloadable state', async () => {
    const api = apiClient()
    vi.mocked(api.createVersion).mockRejectedValueOnce(new BuilderApiError(403, 'permission_denied', 'server secret', 'request-version-403'))
    const context = workspace('2026-07-18T12:00:00Z')
    const selectedRuntime = runtime(api)
    const wrapper = mountView({ runtime: selectedRuntime, workspace: context })
    await flushPromises()
    wrapper.findComponent(BuilderTopbar).vm.$emit('version')
    await nextTick()
    clickBodyButton('创建版本')
    await nextTick()
    await flushPromises()
    const state = wrapper.get('[data-builder-state="read-only"]')
    expect(state.text()).toContain('没有编辑权限')
    expect(state.text()).toContain('request-version-403')
    expect(state.text()).not.toContain('server secret')
    context.platformSession.value = {
      ...context.platformSession.value,
      expiresAt: '2026-07-18T13:00:00Z',
    }
    await state.get('button').trigger('click')
    await flushPromises()
    expect(api.getDocument).toHaveBeenCalledTimes(2)
    expect(vi.mocked(selectedRuntime.createApiClient).mock.calls[1]).toEqual([])
  })

  it('opens conflicts automatically and creates a checkpoint from a fresh server envelope', async () => {
    vi.useFakeTimers()
    try {
      const api = apiClient()
      const serverConflict = envelope()
      serverConflict.revision = 4
      serverConflict.document.revision = 4
      serverConflict.etag = 'builder-bdoc_view_test-r4'
      const freshServer = envelope()
      freshServer.revision = 5
      freshServer.document.revision = 5
      freshServer.etag = 'builder-bdoc_view_test-r5'
      vi.mocked(api.applyCommands).mockRejectedValueOnce(new BuilderApiError(409, 'page_revision_conflict', 'conflict', 'req_conflict'))
      vi.mocked(api.getDocument)
        .mockResolvedValueOnce(envelope())
        .mockResolvedValueOnce(serverConflict)
        .mockResolvedValueOnce(freshServer)
      const wrapper = mountView({ runtime: runtime(api) })
      await flushPromises()
      wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', {
        type: 'UpdatePage', pageId: 'home-page', patch: { title: 'local draft' },
      })
      await vi.advanceTimersByTimeAsync(500)
      await flushPromises()
      const dialog = wrapper.findComponent(BuilderConflictDialog)
      expect(dialog.props('show')).toBe(true)
      dialog.vm.$emit('version-server')
      await flushPromises()
      expect(api.createVersion).toHaveBeenCalledWith(
        'bdoc_view_test', { baseRevision: 5 }, 'builder-bdoc_view_test-r5',
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a deferred conflict export locked across tasks and unlocks reload after completion', async () => {
    vi.useFakeTimers()
    try {
      let finishDownload!: () => void
      const download = vi.fn(() => new Promise<void>((resolve) => { finishDownload = resolve }))
      const api = apiClient()
      vi.mocked(api.applyCommands).mockRejectedValueOnce(
        new BuilderApiError(409, 'page_revision_conflict', 'conflict', 'req_export_conflict'),
      )
      const selectedRuntime = { ...runtime(api), downloadRecovery: download }
      const wrapper = mountView({ runtime: selectedRuntime })
      await flushPromises()
      wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', {
        type: 'UpdatePage', pageId: 'home-page', patch: { title: 'local export draft' },
      })
      await vi.advanceTimersByTimeAsync(500)
      await flushPromises()
      const dialog = wrapper.findComponent(BuilderConflictDialog)
      expect(dialog.props('show')).toBe(true)

      clickBodyButton('导出本地恢复副本')
      await nextTick()
      expect(download).toHaveBeenCalledTimes(1)
      expect(dialog.props('pending')).toBe(true)
      clickBodyButton('导出本地恢复副本')
      await nextTick()
      expect(download).toHaveBeenCalledTimes(1)

      finishDownload()
      await flushPromises()
      expect(dialog.props('pending')).toBe(false)
      const requestsBeforeReload = vi.mocked(api.getDocument).mock.calls.length
      clickBodyButton('重新载入最新版本')
      await flushPromises()
      expect(api.getDocument).toHaveBeenCalledTimes(requestsBeforeReload + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('unlocks conflict export after a synchronous download failure and shows only a generic notice', async () => {
    vi.useFakeTimers()
    try {
      const api = apiClient()
      vi.mocked(api.applyCommands).mockRejectedValueOnce(
        new BuilderApiError(409, 'page_revision_conflict', 'conflict', 'req_export_failure'),
      )
      const selectedRuntime = {
        ...runtime(api),
        downloadRecovery: vi.fn(() => { throw new Error('private download details') }),
      }
      const wrapper = mountView({ runtime: selectedRuntime })
      await flushPromises()
      wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', {
        type: 'UpdatePage', pageId: 'home-page', patch: { title: 'failed export draft' },
      })
      await vi.advanceTimersByTimeAsync(500)
      await flushPromises()
      const dialog = wrapper.findComponent(BuilderConflictDialog)

      clickBodyButton('导出本地恢复副本')
      await flushPromises()
      expect(dialog.props('pending')).toBe(false)
      expect(wrapper.get('[role="alert"]').text()).toBe('导出恢复副本失败，请稍后重试。')
      expect(wrapper.text()).not.toContain('private download details')
      const requestsBeforeReload = vi.mocked(api.getDocument).mock.calls.length
      clickBodyButton('重新载入最新版本')
      await flushPromises()
      expect(api.getDocument).toHaveBeenCalledTimes(requestsBeforeReload + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('maps an asynchronous conflict export authorization failure without exposing details', async () => {
    vi.useFakeTimers()
    try {
      const api = apiClient()
      vi.mocked(api.applyCommands).mockRejectedValueOnce(
        new BuilderApiError(409, 'page_revision_conflict', 'conflict', 'req_export_auth_conflict'),
      )
      const selectedRuntime = {
        ...runtime(api),
        downloadRecovery: vi.fn(async () => {
          throw new BuilderApiError(401, 'token_expired', 'private auth details', 'request-export-401')
        }),
      }
      const wrapper = mountView({ runtime: selectedRuntime })
      await flushPromises()
      wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', {
        type: 'UpdatePage', pageId: 'home-page', patch: { title: 'authorized export draft' },
      })
      await vi.advanceTimersByTimeAsync(500)
      await flushPromises()

      clickBodyButton('导出本地恢复副本')
      await flushPromises()
      const state = wrapper.get('[data-builder-state="read-only"]')
      expect(state.text()).toContain('登录已失效')
      expect(state.text()).toContain('request-export-401')
      expect(state.text()).not.toContain('private auth details')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not let a stale conflict export clear a newer session export lock', async () => {
    vi.useFakeTimers()
    try {
      const finishes: Array<() => void> = []
      const download = vi.fn(() => new Promise<void>((resolve) => { finishes.push(resolve) }))
      const api = apiClient()
      vi.mocked(api.applyCommands)
        .mockRejectedValueOnce(new BuilderApiError(409, 'page_revision_conflict', 'first conflict', 'req_first'))
        .mockRejectedValueOnce(new BuilderApiError(409, 'page_revision_conflict', 'second conflict', 'req_second'))
      const context = workspace()
      const wrapper = mountView({ runtime: { ...runtime(api), downloadRecovery: download }, workspace: context })
      await flushPromises()
      wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', {
        type: 'UpdatePage', pageId: 'home-page', patch: { title: 'first draft' },
      })
      await vi.advanceTimersByTimeAsync(500)
      await flushPromises()
      clickBodyButton('导出本地恢复副本')
      await nextTick()
      expect(download).toHaveBeenCalledTimes(1)

      context.platformSession.value = { user: { id: 'actor-2' } } as never
      await flushPromises()
      wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', {
        type: 'UpdatePage', pageId: 'home-page', patch: { title: 'second draft' },
      })
      await vi.advanceTimersByTimeAsync(500)
      await flushPromises()
      const dialog = wrapper.findComponent(BuilderConflictDialog)
      expect(dialog.props('show')).toBe(true)
      clickBodyButton('导出本地恢复副本')
      await nextTick()
      expect(download).toHaveBeenCalledTimes(2)
      expect(dialog.props('pending')).toBe(true)

      finishes[0]!()
      await flushPromises()
      expect(dialog.props('pending')).toBe(true)
      finishes[1]!()
      await flushPromises()
      expect(dialog.props('pending')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('maps dialog authentication loss to read-only and rejects duplicate personal-template navigation', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/templates', name: 'templates', component: { template: '<div />' } },
      ],
    })
    await router.push('/templates?builderTab=personal')
    await router.isReady()
    const context = workspace()
    context.router = router as never
    const wrapper = mountView({ runtime: runtime(apiClient()), workspace: context })
    await flushPromises()
    const dialog = wrapper.findComponent(SavePersonalTemplateDialog)
    await expect(dialog.props('navigate')()).rejects.toThrow('BUILDER_PERSONAL_TEMPLATE_NAVIGATION_FAILED')
    dialog.vm.$emit('authorization-error', new BuilderApiError(401, 'token_expired', 'secret', 'request-dialog-401'))
    await nextTick()
    const state = wrapper.get('[data-builder-state="read-only"]')
    expect(state.text()).toContain('登录已失效')
    expect(state.text()).toContain('request-dialog-401')
    expect(state.text()).not.toContain('secret')
  })

  it('preserves recovery and stops editing after an autosave authentication error', async () => {
    vi.useFakeTimers()
    try {
      const api = apiClient()
      vi.mocked(api.applyCommands).mockRejectedValueOnce(new BuilderApiError(401, 'token_expired', 'server secret', 'request-autosave-401'))
      const storage = memoryRecoveryStorage()
      const wrapper = mountView({ runtime: runtime(api, true, storage) })
      await vi.runAllTimersAsync()
      await flushPromises()
      wrapper.findComponent(BuilderResourcePanel).vm.$emit('dispatch', { type: 'UpdatePage', pageId: 'home-page', patch: { title: '离线草稿' } })
      await vi.advanceTimersByTimeAsync(500)
      await flushPromises()
      const state = wrapper.get('[data-builder-state="read-only"]')
      expect(state.text()).toContain('重新登录')
      expect(state.text()).toContain('request-autosave-401')
      expect(state.text()).not.toContain('server secret')
      expect([...storage.entries.values()].join('')).toContain('离线草稿')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows a sanitized notice for invalid drops', async () => {
    const wrapper = mountView({ runtime: runtime(apiClient()) })
    await flushPromises()
    const provider = wrapper.findComponent({ name: 'BuilderDragProvider' })
    provider.vm.$emit('drop', { activeNodeId: 'secret/source', targetNodeId: 'missing', targetSlot: null, placement: 'before' })
    await nextTick()
    expect(wrapper.get('[role="alert"]').text()).toBe('无法移动组件，请选择当前页面中的有效位置。')
    expect(wrapper.text()).not.toContain('secret/source')
  })

  it('cleans media listeners and ignores pending loads after unmount', async () => {
    let resolve!: (value: BuilderDocumentEnvelope) => void
    const api = apiClient()
    vi.mocked(api.getDocument).mockReturnValueOnce(new Promise((done) => { resolve = done }))
    const wrapper = mountView({ runtime: runtime(api) })
    await nextTick()
    expect(activeMediaLists.some((list) => list.listenerCount() > 0)).toBe(true)
    wrapper.unmount()
    expect(activeMediaLists.every((list) => list.listenerCount() === 0)).toBe(true)
    resolve(envelope())
    await flushPromises()
    expect(wrapper.find('[data-testid="builder-workspace"]').exists()).toBe(false)
  })
})

describe('BuilderTopbar', () => {
  it('emits all available actions, bounds zoom and opens version exports', async () => {
    const wrapper = mount(BuilderTopbar, { props: {
      pageTitle: '首页', saveStatus: 'error', canUndo: true, canRedo: true,
      breakpoint: 'desktop', zoom: 100, previewing: false,
    } })
    await wrapper.get('button[aria-label="撤销"]').trigger('click')
    await wrapper.get('button[aria-label="重做"]').trigger('click')
    expect(wrapper.emitted('undo')).toHaveLength(1)
    expect(wrapper.emitted('redo')).toHaveLength(1)
    expect(wrapper.text()).toContain('保存失败')
    expect(wrapper.get('#builder-preview-breakpoint').attributes('aria-label')).toBe('预览断点')
    expect(wrapper.get('#builder-canvas-zoom').attributes('aria-label')).toBe('画布缩放百分比')
    await wrapper.get('button[aria-label="我的项目"]').trigger('click')
    await wrapper.get('button[aria-pressed="false"]').trigger('click')
    await wrapper.get('[data-open-versions]').trigger('click')
    await wrapper.findAll('button').find((button) => button.text() === '保存为模板')!.trigger('click')
    await wrapper.findAll('button').find((button) => button.text() === '重试')!.trigger('click')
    wrapper.findComponent(NSelect).vm.$emit('update:value', 'tablet')
    wrapper.findComponent(NInputNumber).vm.$emit('update:value', 999)
    await nextTick()
    expect(wrapper.emitted('back')).toHaveLength(1)
    expect(wrapper.emitted('update:previewing')?.[0]).toEqual([true])
    expect(wrapper.emitted('update:breakpoint')?.[0]).toEqual(['tablet'])
    expect(wrapper.emitted('update:zoom')?.[0]).toEqual([150])
    expect(wrapper.emitted('version')).toHaveLength(1)
    expect(wrapper.emitted('template')).toHaveLength(1)
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })
})

describe('BuilderMobileActions', () => {
  it('keeps secondary history and document actions in an accessible compact menu', () => {
    const wrapper = mount(BuilderMobileActions, {
      props: { saveStatus: 'saved', canUndo: true, canRedo: false },
    })
    const menu = wrapper.getComponent(NDropdown)
    expect(menu.props('options')).toEqual([
      { key: 'undo', label: '撤销', disabled: false },
      { key: 'redo', label: '重做', disabled: true },
      { key: 'version', label: '版本', disabled: false },
      { key: 'template', label: '模板', disabled: false },
    ])
    const trigger = menu.get('button')
    expect(trigger.attributes('aria-label')).toBe('更多编辑操作')
    ;(menu.vm.$.vnode.props?.onSelect as ((key: string) => void))('undo')
    ;(menu.vm.$.vnode.props?.onSelect as ((key: string) => void))('version')
    expect(wrapper.emitted('undo')).toHaveLength(1)
    expect(wrapper.emitted('version')).toHaveLength(1)
  })

  it('emits retry for errors and shows loading while saving or retrying', async () => {
    const wrapper = mount(BuilderMobileActions, { props: { saveStatus: 'error' } })
    const action = () => wrapper.findAllComponents(NButton).at(-1)!
    expect(action().text()).toBe('重试')
    expect(action().attributes('aria-label')).toBe('重试')
    await action().trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
    expect(wrapper.emitted('save')).toBeUndefined()

    await wrapper.setProps({ saveStatus: 'saving' })
    expect(action().text()).toContain('保存')
    expect(action().props('loading')).toBe(true)
    await wrapper.setProps({ saveStatus: 'retrying' })
    expect(action().props('loading')).toBe(true)
    await wrapper.setProps({ saveStatus: 'saved' })
    expect(action().props('loading')).toBe(false)
  })
})
