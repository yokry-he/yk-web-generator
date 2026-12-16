import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultLoginAppearance, publishLoginAppearance, readLoginAppearance } from './appearancePublication'
import { authSession } from './session'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('登录外观客户端', () => {
  it.each([
    { enabledIds: [] }, { enabledIds: ['unknown'] }, { enabledIds: ['login-paper', 'login-paper'] },
    { defaultId: 'login-studio' }, { revision: -1 }, { revision: 1.5 },
  ])('拒绝无效的发布快照 %j', async invalid => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      enabledIds: ['login-paper'], defaultId: 'login-paper', revision: 0, ...invalid,
    })))
    await expect(readLoginAppearance()).rejects.toMatchObject({ code: 'invalid_login_appearance' })
  })

  it('访客读取不带凭据，也不复用过期缓存', async () => {
    const value = defaultLoginAppearance()
    const fetcher = vi.fn().mockResolvedValue(Response.json(value))
    vi.stubGlobal('fetch', fetcher)
    await expect(readLoginAppearance()).resolves.toEqual(value)
    expect(fetcher).toHaveBeenCalledWith('/api/auth/login-appearance',
      expect.objectContaining({ cache: 'no-store', credentials: 'omit' }))
  })

  it('使用当前会话发布并保留冲突状态供草稿恢复', async () => {
    const value = defaultLoginAppearance()
    const request = vi.spyOn(authSession, 'request').mockResolvedValue(new Response(null, { status: 409 }))
    await expect(publishLoginAppearance(value)).rejects.toMatchObject({ status: 409 })
    expect(request).toHaveBeenCalledWith('/api/settings/login-appearance',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify(value) }))
  })
})
