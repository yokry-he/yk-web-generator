// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, isNavigationFailure } from 'vue-router'

import { createBuilderFixture } from '../features/builder/core/fixtures'
import { authSession } from '../features/auth/session'
import { workspaceContextKey, type WorkspaceContext } from '../features/workspace/workspaceContext'
import TemplatesView from './TemplatesView.vue'

function workspace(options: {
  sessionVersion?: string
  actorId?: string
  permissions?: readonly string[]
  builderTab?: string
} = {}) {
  const permissions = options.permissions ?? ['builder.read', 'builder.edit']
  return {
    applyTemplate: vi.fn(),
    catalog: ref({ templates: [] }),
    familyLabel: vi.fn((value: string) => value),
    form: reactive({ template: '' }),
    lc: vi.fn((_key: string, fallback: string) => fallback),
    listPreview: vi.fn((values: string[]) => values.join(' / ')),
    macroLabel: vi.fn((value: string) => value),
    riskLabel: vi.fn((value: string) => value),
    statusLabel: vi.fn((value: string) => value),
    t: vi.fn((value: string) => value),
    templateFamilies: ref([]),
    platformSession: ref(options.actorId === '' ? null : {
      user: { id: options.actorId ?? 'actor-1', displayName: 'Actor', status: 'active' as const },
      role: { id: 'role-1', name: 'basic-creator' },
      permissions: permissions.map((code) => ({ code })),
      expiresAt: options.sessionVersion ?? '2026-07-18T12:00:00Z',
    }),
    router: {
      push: vi.fn(async () => undefined),
      replace: vi.fn(async () => undefined),
    },
    route: reactive({ query: options.builderTab === undefined ? {} : { builderTab: options.builderTab } }),
  }
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
}

function summary(overrides: Record<string, unknown> = {}) {
  return {
    id: 'btpl_official',
    templatePackageId: 'personal-site',
    templatePackageVersion: '1.0.0',
    kind: 'official',
    name: '个人主页',
    slug: 'personal-home',
    status: 'published',
    currentVersionNumber: 1,
    createdAt: '2026-07-15T09:00:00Z',
    updatedAt: '2026-07-15T09:00:00Z',
    ...overrides,
  }
}

function cloneBody() {
  const document = createBuilderFixture()
  document.id = 'bdoc_created'
  document.projectId = 'project_created'
  return {
    project: {
      id: 'project_created',
      name: '我的站点',
      status: 'draft',
      createdBy: 'actor-1',
      createdAt: '2026-07-15T09:00:00Z',
      updatedAt: '2026-07-15T09:00:00Z',
    },
    document: {
      document,
      revision: 0,
      pageRevisions: Object.fromEntries(document.pages.map((page) => [page.id, 0])),
    },
  }
}

function mountView(context = workspace()) {
  return mount(TemplatesView, {
    attachTo: document.body,
    global: {
      provide: { [workspaceContextKey as symbol]: context as unknown as WorkspaceContext },
      stubs: { teleport: true, NDataTable: true, 'n-data-table': true },
    },
  })
}

function button(wrapper: ReturnType<typeof mount>, label: string) {
  const match = wrapper.findAll('button').find((item) => item.text().includes(label))
  if (match === undefined) throw new Error(`Missing button: ${label}`)
  return match
}

beforeEach(() => {
  authSession.accept({
    user: { id: 'actor-1', displayName: 'Actor', status: 'active' },
    role: { id: 'role-1', name: 'basic-creator' },
    permissions: [{ code: 'builder.read' }, { code: 'builder.edit' }],
    expiresAt: '2026-07-18T12:00:00Z',
    csrfToken: 'csrf-test',
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  authSession.clear()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('TemplatesView Builder catalog', () => {
  it('enriches a canonical official template with its complete trusted package metadata', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      templates: [summary({
        id: 'official-template-01-technical-vanguard',
        templatePackageId: 'personal-site',
        name: 'Technical Vanguard',
        slug: 'technical-vanguard',
        description: 'A systems-led portfolio for technical leaders.',
      })],
    })))
    const wrapper = mountView()
    await flushPromises()

    const card = wrapper.get('[data-builder-template-id="official-template-01-technical-vanguard"]')
    expect(card.get('[data-trusted-package-metadata]').text()).toContain('personal-site@1.0.0')
    expect(card.text()).toContain('技术负责人')
    expect(card.text()).toContain('Home')
    expect(card.text()).toContain('深色终端')
  })

  it('does not enrich a spoofed API record that only reuses a canonical ID', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      templates: [summary({
        id: 'official-template-01-technical-vanguard',
        templatePackageId: 'test-package',
        name: 'Spoofed template',
        slug: 'spoofed-template',
        description: 'Not canonical.',
      })],
    })))
    const wrapper = mountView()
    await flushPromises()

    const card = wrapper.get('[data-builder-template-id="official-template-01-technical-vanguard"]')
    expect(card.find('[data-trusted-package-metadata]').exists()).toBe(false)
  })

  it('opens the personal catalog only for the exact personal query state', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ templates: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(workspace({ builderTab: 'personal' }))
    await flushPromises()

    expect(fetchMock.mock.calls[0]![0]).toBe('/api/builder/templates?kind=personal')
    expect(wrapper.get('[data-builder-tab="personal"]').attributes('aria-selected')).toBe('true')
  })

  it('ignores unknown builder tab query values', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ templates: [] }))
    vi.stubGlobal('fetch', fetchMock)
    mountView(workspace({ builderTab: 'Personal' }))
    await flushPromises()
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/builder/templates?kind=official&status=published')
  })
  it('loads only published official templates and starts only a valid current version', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      templates: [
        summary(),
        summary({ id: 'btpl_unversioned', name: '未发布版本', currentVersionNumber: undefined }),
      ],
    }, { headers: { 'X-Request-ID': 'req_official' } }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()

    expect(fetchMock.mock.calls[0]![0]).toBe(
      '/api/builder/templates?kind=official&status=published',
    )
    expect(wrapper.findAll('[data-builder-template-id]')).toHaveLength(2)
    expect(wrapper.get('[data-builder-template-id="btpl_unversioned"] button').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('请求编号：req_official')
  })

  it('loads a second page, appends new templates, and deduplicates IDs', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary()],
        nextCursor: 'official-page-2',
      }))
      .mockResolvedValueOnce(jsonResponse({
        templates: [
          summary(),
          summary({ id: 'btpl_second', name: '第二页模板' }),
        ],
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()
    await button(wrapper, '加载更多').trigger('click')
    await flushPromises()

    expect(fetchMock.mock.calls[1]![0]).toBe(
      '/api/builder/templates?kind=official&status=published&cursor=official-page-2',
    )
    expect(wrapper.findAll('[data-builder-template-id]')).toHaveLength(2)
    expect(wrapper.text()).toContain('第二页模板')
  })

  it('continues from an empty first page when a next cursor is present', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({
        templates: [],
        nextCursor: 'official-page-2',
      }))
      .mockResolvedValueOnce(jsonResponse({ templates: [summary()] }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()
    await button(wrapper, '加载更多').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-builder-template-id="btpl_official"]').exists()).toBe(true)
  })

  it('treats an empty next cursor as the end of pagination', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      templates: [summary()],
      nextCursor: '',
    }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-builder-template-id="btpl_official"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('分页游标无效')
    expect(wrapper.findAll('button').some((item) => item.text().includes('加载更多'))).toBe(false)
  })

  it('rejects a self cursor without discarding already loaded items', async () => {
    const returnedCursor = 'official-page-2'
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary()],
        nextCursor: 'official-page-2',
      }))
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary({ id: 'btpl_second', name: '第二页模板' })],
        nextCursor: returnedCursor,
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()
    await button(wrapper, '加载更多').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-builder-template-id="btpl_official"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('分页游标无效')
  })

  it('rejects a cursor cycle across multiple pages', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary()],
        nextCursor: 'official-page-2',
      }))
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary({ id: 'btpl_second', name: '第二页模板' })],
        nextCursor: 'official-page-3',
      }))
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary({ id: 'btpl_third', name: '第三页模板' })],
        nextCursor: 'official-page-2',
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()
    await button(wrapper, '加载更多').trigger('click')
    await flushPromises()
    await button(wrapper, '加载更多').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('第二页模板')
    expect(wrapper.text()).not.toContain('第三页模板')
    expect(wrapper.text()).toContain('分页游标无效')
  })

  it('ignores a late next page after switching tabs', async () => {
    let resolveOfficialPage!: (response: Response) => void
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary()],
        nextCursor: 'official-page-2',
      }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => {
        resolveOfficialPage = resolve
      }))
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary({
          id: 'btpl_personal',
          kind: 'personal',
          status: 'draft',
          ownerId: 'actor-1',
          name: '我的模板',
        })],
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()
    void button(wrapper, '加载更多').trigger('click')
    await button(wrapper, '我的模板').trigger('click')
    await flushPromises()
    resolveOfficialPage(jsonResponse({
      templates: [summary({ id: 'btpl_late', name: '迟到模板' })],
    }))
    await flushPromises()

    expect(wrapper.text()).toContain('我的模板')
    expect(wrapper.text()).not.toContain('迟到模板')
  })

  it('keeps existing personal items when a later page violates owner scope', async () => {
    const personal = summary({
      id: 'btpl_personal',
      kind: 'personal',
      status: 'draft',
      ownerId: 'actor-1',
      name: '我的草稿',
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ templates: [] }))
      .mockResolvedValueOnce(jsonResponse({
        templates: [personal],
        nextCursor: 'personal-page-2',
      }))
      .mockResolvedValueOnce(jsonResponse({
        templates: [summary({
          id: 'btpl_other',
          kind: 'personal',
          status: 'draft',
          ownerId: 'actor-other',
          name: '他人模板',
        })],
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()
    await button(wrapper, '我的模板').trigger('click')
    await flushPromises()
    await button(wrapper, '加载更多').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('我的草稿')
    expect(wrapper.text()).not.toContain('他人模板')
    expect(wrapper.text()).toContain('模板暂时无法加载')
  })

  it('stops after 20 pages or 400 unique templates with an explicit limit state', async () => {
    const fetchMock = vi.fn((url: string) => {
      const page = fetchMock.mock.calls.length
      const templates = [summary({
        id: `btpl_limit_${page}`,
        name: `模板 ${page}`,
      })]
      return Promise.resolve(jsonResponse({
        templates,
        nextCursor: `limit-page-${page + 1}`,
      }))
    })
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()
    for (let page = 1; page < 20; page += 1) {
      await button(wrapper, '加载更多').trigger('click')
      await flushPromises()
    }

    expect(fetchMock).toHaveBeenCalledTimes(20)
    expect(wrapper.findAll('[data-builder-template-id]')).toHaveLength(20)
    expect(wrapper.text()).toContain('已达到模板加载上限')
    expect(wrapper.findAll('button').some((item) => item.text().includes('加载更多'))).toBe(false)
  })

  it('caps an oversized page at 400 items and reports truncation without a cursor', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      templates: Array.from({ length: 401 }, (_, index) => summary({
        id: `btpl_oversized_${index}`,
        name: `超量模板 ${index}`,
      })),
    })))
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.findAll('[data-builder-template-id]')).toHaveLength(400)
    expect(wrapper.text()).toContain('仅显示前 400 项')
  })

  it('keeps the newest tab response and enforces personal ownership semantics', async () => {
    let resolveOfficial!: (response: Response) => void
    let resolvePersonal!: (response: Response) => void
    const fetchMock = vi.fn((url: string) => new Promise<Response>((resolve) => {
      if (url.includes('kind=personal')) resolvePersonal = resolve
      else resolveOfficial = resolve
    }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await button(wrapper, '我的模板').trigger('click')
    resolvePersonal(jsonResponse({
      templates: [summary({ id: 'btpl_personal', kind: 'personal', status: 'draft', ownerId: 'actor-1', name: '我的草稿' })],
    }, { headers: { 'X-Request-ID': 'req_personal' } }))
    await flushPromises()
    resolveOfficial(jsonResponse({ templates: [summary()] }, { headers: { 'X-Request-ID': 'req_late' } }))
    await flushPromises()

    expect(fetchMock.mock.calls[1]![0]).toBe('/api/builder/templates?kind=personal')
    expect(wrapper.text()).toContain('我的草稿')
    expect(wrapper.text()).not.toContain('个人主页')
  })

  it('moves tab focus and selection with arrow keys', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ templates: [] })))
    const wrapper = mountView()
    await flushPromises()
    const official = wrapper.get('[data-builder-tab="official"]')
    const personal = wrapper.get('[data-builder-tab="personal"]')
    ;(official.element as HTMLElement).focus()
    await official.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()

    expect(personal.attributes('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(personal.element)
    await personal.trigger('keydown', { key: 'Home' })
    await flushPromises()
    expect(official.attributes('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(official.element)
    await official.trigger('keydown', { key: 'End' })
    await flushPromises()
    expect(personal.attributes('aria-selected')).toBe('true')
    await personal.trigger('keydown', { key: 'ArrowLeft' })
    await flushPromises()
    expect(official.attributes('aria-selected')).toBe('true')
  })

  it('connects each tab to the single active tabpanel', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ templates: [] })))
    const wrapper = mountView()
    await flushPromises()
    const official = wrapper.get('[data-builder-tab="official"]')
    const personal = wrapper.get('[data-builder-tab="personal"]')
    expect(official.attributes('id')).toBe('builder-template-tab-official')
    expect(official.attributes('aria-controls')).toBe('builder-template-panel')
    expect(personal.attributes('aria-controls')).toBe('builder-template-panel')
    expect(wrapper.get('[role="tabpanel"]').attributes()).toMatchObject({
      id: 'builder-template-panel',
      'aria-labelledby': 'builder-template-tab-official',
    })

    await personal.trigger('click')
    await flushPromises()
    expect(wrapper.find('#builder-template-panel').exists()).toBe(true)
    expect(wrapper.get('[role="tabpanel"]').attributes()).toMatchObject({
      id: 'builder-template-panel',
      'aria-labelledby': 'builder-template-tab-personal',
    })
  })

  it('treats a resolved Vue Router navigation failure as retryable navigation only', async () => {
    const guardedRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/blocked', component: { template: '<div />' } },
      ],
    })
    await guardedRouter.push('/')
    guardedRouter.beforeEach((to) => to.path === '/blocked' ? false : true)
    const navigationFailure = await guardedRouter.replace('/blocked')
    expect(isNavigationFailure(navigationFailure)).toBe(true)

    const context = workspace()
    context.router.replace = vi
      .fn()
      .mockResolvedValueOnce(navigationFailure)
      .mockResolvedValueOnce(undefined)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ templates: [summary()] }))
      .mockResolvedValueOnce(jsonResponse(cloneBody(), {
        status: 201,
        headers: { ETag: '"builder-bdoc_created-r0"' },
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(context)
    await flushPromises()
    await button(wrapper, '开始使用').trigger('click')
    await wrapper.get('.start-template-dialog input').setValue('导航失败项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('项目已创建，跳转失败')
    expect(wrapper.text()).not.toContain('修改后重新开始')
    await button(wrapper, '重试跳转').trigger('click')
    await flushPromises()
    const cloneRequests = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
    expect(cloneRequests).toHaveLength(1)
    expect(context.router.replace).toHaveBeenCalledTimes(2)
  })

  it('shows sanitized catalog errors with safe request IDs and retries', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(
        { error: { code: 'unavailable', message: 'internal database path' } },
        { status: 503, headers: { 'X-Request-ID': 'req_catalog' } },
      ))
      .mockResolvedValueOnce(jsonResponse({ templates: [] }, { headers: { 'X-Request-ID': 'bad/request' } }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('模板暂时无法加载')
    expect(wrapper.text()).not.toContain('internal database path')
    expect(wrapper.text()).toContain('请求编号：req_catalog')
    await button(wrapper, '重试').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('bad/request')
    expect(wrapper.text()).toContain('暂无可用模板')
  })

  it('clones through the Cookie session and replaces both real named routes', async () => {
    const context = workspace()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ templates: [summary()] }))
      .mockResolvedValueOnce(jsonResponse(cloneBody(), {
        status: 201,
        headers: { ETag: '"builder-bdoc_created-r0"', 'X-Request-ID': 'req_clone' },
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(context)
    await flushPromises()
    await button(wrapper, '开始使用').trigger('click')
    await wrapper.get('.start-template-dialog input').setValue('我的站点')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()

    const cloneInit = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1] as RequestInit
    expect(new Headers(cloneInit.headers).has('Authorization')).toBe(false)
    expect(new Headers(cloneInit.headers).get('X-CSRF-Token')).toBe('csrf-test')
    expect(cloneInit.credentials).toBe('include')
    expect(new Headers(cloneInit.headers).get('Idempotency-Key')).toMatch(/^clone-[a-f0-9]{32}$/)
    expect(context.router.replace).toHaveBeenCalledWith({
      name: 'builder-editor',
      params: { documentId: 'bdoc_created' },
    })
  })

  it('completes direct use through the same clone endpoint and replaces projects', async () => {
    const context = workspace()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ templates: [summary()] }))
      .mockResolvedValueOnce(jsonResponse(cloneBody(), {
        status: 201,
        headers: { ETag: '"builder-bdoc_created-r0"' },
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(context)
    await flushPromises()
    await button(wrapper, '开始使用').trigger('click')
    await wrapper.get('.start-template-dialog input').setValue('项目中心站点')
    await button(wrapper, '直接使用').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(context.router.replace).toHaveBeenCalledWith({ name: 'projects' })
  })

  it('preserves a failed operation across a non-empty Cookie session refresh', async () => {
    const context = workspace({ sessionVersion: '2026-07-18T12:00:00Z' })
    let cloneAttempts = 0
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        cloneAttempts += 1
        return Promise.resolve(cloneAttempts === 1
          ? jsonResponse({ error: { code: 'unavailable', message: 'temporary' } }, { status: 503 })
          : jsonResponse(cloneBody(), { status: 201 }))
      }
      return Promise.resolve(jsonResponse({ templates: [summary()] }))
    })
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(context)
    await flushPromises()
    await button(wrapper, '开始使用').trigger('click')
    await wrapper.get('.start-template-dialog input').setValue('令牌刷新项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Builder 服务暂时不可用')

    context.platformSession.value = {
      ...context.platformSession.value!,
      expiresAt: '2026-07-18T13:00:00Z',
    }
    authSession.accept({
      ...context.platformSession.value!,
      csrfToken: 'csrf-after',
    })
    await flushPromises()
    expect(wrapper.find('.start-template-dialog').exists()).toBe(true)
    await button(wrapper, '重试').trigger('click')
    await flushPromises()

    const cloneRequests = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(cloneRequests).toHaveLength(2)
    expect(new Headers(cloneRequests[0]![1]?.headers).get('Idempotency-Key')).toBe(
      new Headers(cloneRequests[1]![1]?.headers).get('Idempotency-Key'),
    )
    expect(new Headers(cloneRequests[1]![1]?.headers).has('Authorization')).toBe(false)
    expect(new Headers(cloneRequests[1]![1]?.headers).get('X-CSRF-Token')).toBe('csrf-after')
  })

  it('reopens the same pending operation without issuing another clone request', async () => {
    const context = workspace()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ templates: [summary()] }))
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(context)
    await flushPromises()
    await button(wrapper, '开始使用').trigger('click')
    await wrapper.get('.start-template-dialog input').setValue('重开项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await wrapper.get('.n-card-header__close').trigger('click')
    await flushPromises()

    await button(wrapper, '开始使用').trigger('click')
    expect(button(wrapper, '创建并编辑').attributes('disabled')).toBeDefined()
    const cloneRequests = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(cloneRequests).toHaveLength(1)
  })

  it('clears a hidden operation and ignores its late success when authentication changes', async () => {
    const context = workspace()
    let resolveClone!: (response: Response) => void
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ templates: [summary()] }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveClone = resolve }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(context)
    await flushPromises()
    await button(wrapper, '开始使用').trigger('click')
    await wrapper.get('.start-template-dialog input').setValue('旧会话项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await wrapper.get('.n-card-header__close').trigger('click')
    await flushPromises()
    context.platformSession.value = null
    await flushPromises()
    resolveClone(jsonResponse(cloneBody(), {
      status: 201,
      headers: { ETag: '"builder-bdoc_created-r0"' },
    }))
    await flushPromises()

    expect(wrapper.find('.start-template-dialog').exists()).toBe(false)
    expect(context.router.replace).not.toHaveBeenCalled()
  })

  it('does not fetch or expose start actions when the feature flag is off', async () => {
    vi.stubEnv('VITE_BUILDER_EDITOR_ENABLED', 'false')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView()
    await flushPromises()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Builder 功能当前未启用')
    expect(wrapper.find('[data-builder-template-id]').exists()).toBe(false)
  })

  it('keeps narrow cards and actions inside explicit business containers', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ templates: [summary()] })))
    const wrapper = mountView()
    await flushPromises()
    const card = wrapper.get('[data-builder-template-id="btpl_official"]')
    expect(card.find('.builder-template-card__copy').exists()).toBe(true)
    expect(card.get('button').text()).toContain('开始使用')
    const source = readFileSync(resolve(process.cwd(), 'src/views/TemplatesView.vue'), 'utf8')
    expect(source).toMatch(/@media \(max-width: 560px\)[\s\S]*\.builder-template-card[\s\S]*flex-direction: column/)
    expect(source).not.toMatch(/\.builder-template-catalog\s+(?:div|span|button|\*)/)
  })

  it.each([
    ['missing auth', { actorId: '' }],
    ['read only', { permissions: ['builder.read'] }],
  ] as const)('fails safe for %s', async (_label, options) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ templates: [summary()] }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(workspace(options))
    await flushPromises()
    if ('actorId' in options) {
      expect(fetchMock).not.toHaveBeenCalled()
      expect(wrapper.text()).toContain('登录')
    } else {
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(button(wrapper, '开始使用').attributes('disabled')).toBeDefined()
    }
  })
})
