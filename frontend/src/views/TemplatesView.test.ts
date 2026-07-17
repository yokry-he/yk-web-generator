// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createBuilderFixture } from '../features/builder/core/fixtures'
import { workspaceContextKey, type WorkspaceContext } from '../features/workspace/workspaceContext'
import TemplatesView from './TemplatesView.vue'

function workspace(options: {
  token?: string
  actorId?: string
  permissions?: readonly string[]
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
    platformToken: ref(options.token ?? 'platform-token'),
    platformSession: ref(options.actorId === '' ? null : {
      user: { id: options.actorId ?? 'actor-1' },
      permissions: permissions.map((code) => ({ code })),
    }),
    router: {
      push: vi.fn(async () => undefined),
      replace: vi.fn(async () => undefined),
    },
  } as unknown as WorkspaceContext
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
      provide: { [workspaceContextKey as symbol]: context },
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
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('TemplatesView Builder catalog', () => {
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

  it('clones with the dynamic token and replaces both real named routes', async () => {
    const context = workspace()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ templates: [summary()] }))
      .mockResolvedValueOnce(jsonResponse({ templates: [summary()] }))
      .mockResolvedValueOnce(jsonResponse(cloneBody(), {
        status: 201,
        headers: { ETag: '"builder-bdoc_created-r0"', 'X-Request-ID': 'req_clone' },
      }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountView(context)
    await flushPromises()
    context.platformToken.value = 'rotated-token'
    await flushPromises()
    await button(wrapper, '开始使用').trigger('click')
    await wrapper.get('.start-template-dialog input').setValue('我的站点')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()

    const cloneInit = fetchMock.mock.calls[2]![1] as RequestInit
    expect(new Headers(cloneInit.headers).get('Authorization')).toBe('Bearer rotated-token')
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

  it('closes an active operation and ignores its late success when authentication changes', async () => {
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
