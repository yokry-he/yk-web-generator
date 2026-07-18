// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'

const { useWorkspace } = vi.hoisted(() => ({ useWorkspace: vi.fn() }))
vi.mock('./features/workspace/useWorkspace', () => ({ useWorkspace }))

import App from './App.vue'

describe('application authentication shell', () => {
  it('renders the public login route without creating the protected workspace or AppShell', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/login',
        name: 'login',
        component: defineComponent(() => () => h('main', { class: 'login-test' }, 'login')),
        meta: { standalone: true },
      }],
    })
    await router.push('/login')
    await router.isReady()

    const wrapper = mount(App, { global: { plugins: [router] } })
    expect(wrapper.find('.login-test').exists()).toBe(true)
    expect(wrapper.find('.app-shell').exists()).toBe(false)
    expect(useWorkspace).not.toHaveBeenCalled()
  })
})
