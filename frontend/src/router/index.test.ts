// @vitest-environment happy-dom
import { createMemoryHistory } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'

import { createAppRouter } from './index'

describe('application router authentication boundary', () => {
  it('registers login as a standalone entry without a second metadata whitelist', () => {
    const source = {
      state: { value: { status: 'anonymous' as const, session: null, csrfToken: '', reason: null } },
      restore: vi.fn(),
    }
    const router = createAppRouter(createMemoryHistory(), source)
    const login = router.getRoutes().find((route) => route.name === 'login')
    expect(login).toMatchObject({ path: '/login', meta: { standalone: true } })
    expect(router.getRoutes().filter((route) => route.meta.public === true)).toEqual([])
    expect(login?.components?.default).toBeDefined()
    expect(String(login?.components?.default)).not.toContain('LoginPlaceholder')
  })
})
