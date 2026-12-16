// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useApi } from '../composables/useApi'
import { createAuthSessionSource } from '../features/auth/session'
import { createWorkspaceAuth } from '../features/workspace/auth'
import { i18n, languages } from '../i18n'
import AppTopbar from './AppTopbar.vue'

const { context } = vi.hoisted(() => ({ context: vi.fn() }))
vi.mock('../features/workspace/workspaceContext', () => ({ useWorkspaceContext: context }))

const session = {
  user: { id: 'user-1', displayName: '林晓', status: 'active' as const },
  role: { id: 'creator', name: '创作者' },
  permissions: [], expiresAt: '2099-01-01T00:00:00Z', csrfToken: 'test-csrf',
}
let wrapper: VueWrapper

function render(fetcher = vi.fn<typeof fetch>()) {
  const authentication = createAuthSessionSource({ fetcher })
  const auth = createWorkspaceAuth({
    authentication, api: useApi(authentication), liveMessage: ref(''), t: i18n.global.t,
  })
  context.mockReturnValue({
    ...auth, activeLanguage: ref('zh-CN'), activeLanguageOption: ref(languages[0]),
    languages, breadcrumbItems: ref([]), t: i18n.global.t, route: { fullPath: '/projects' },
  })
  wrapper = mount(AppTopbar, {
    attachTo: document.body,
    props: { mobileNavOpen: false, appearanceOpen: false, topNavigation: false },
  })
  return { authentication, auth }
}

afterEach(() => wrapper.unmount())

describe('工作台顶栏账户入口', () => {
  it('随会话恢复显示姓名与角色，缺少显示名时使用账户标识', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(session))
    const { authentication } = render(fetcher)
    expect(wrapper.find('.account-launcher').exists()).toBe(false)
    await authentication.restore()
    const trigger = wrapper.get('.account-launcher')
    expect(trigger.text()).toContain('林晓')
    await trigger.trigger('click')
    expect(wrapper.get('.account-details').text()).toContain('创作者')
    expect(trigger.attributes('aria-expanded')).toBe('true')
    const logout = wrapper.get<HTMLButtonElement>('.account-logout')
    logout.element.focus()
    await logout.trigger('keydown', { key: 'Escape' })
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger.element)

    authentication.accept({ ...session, user: { ...session.user, displayName: '  ' } })
    await nextTick()
    expect(trigger.text()).toContain('user-1')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('从顶栏撤销当前会话，退出期间共用同一个操作', async () => {
    let finish!: (response: Response) => void
    const fetcher = vi.fn<typeof fetch>(() => new Promise(resolve => { finish = resolve }))
    const { authentication, auth } = render(fetcher)
    authentication.accept(session)
    await nextTick()
    await wrapper.get('.account-launcher').trigger('click')
    await wrapper.get('.account-logout').trigger('click')
    expect(wrapper.get('.account-logout').attributes('disabled')).toBeDefined()
    const repeated = auth.logoutPlatform()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({
      method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': session.csrfToken },
    }))
    finish(new Response(null, { status: 204 }))
    await repeated
    await flushPromises()
    expect(wrapper.find('.account-launcher').exists()).toBe(false)
    expect(authentication.state.value.status).toBe('anonymous')
  })

  it('读取成员列表时仍可退出，迟到的响应不会恢复旧账户数据', async () => {
    let completeUsers!: (response: Response) => void
    const fetcher = vi.fn<typeof fetch>(async input => {
      if (input === '/api/users') return new Promise(resolve => { completeUsers = resolve })
      if (input === '/api/auth/logout') return new Response(null, { status: 204 })
      throw new Error('未预期的请求')
    })
    const { authentication, auth } = render(fetcher)
    authentication.accept({ ...session, permissions: [{ code: 'users.manage' }] })
    const refreshing = auth.refreshPlatformConsole()
    await nextTick()
    await wrapper.get('.account-launcher').trigger('click')
    await wrapper.get('.account-logout').trigger('click')
    await flushPromises()
    expect(authentication.state.value.status).toBe('anonymous')
    completeUsers(Response.json([{ id: 'old-member', displayName: '原账户成员' }]))
    await refreshing
    expect(auth.platformUsers.value).toEqual([])
  })
})
