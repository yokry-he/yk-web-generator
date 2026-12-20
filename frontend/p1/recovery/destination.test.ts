import { afterEach, expect, it, vi } from 'vitest'
import type { Project } from '../studio'

const write = vi.fn(async (draft: Project) => ({ ...draft, revision: 1 }))

async function open(cloud: boolean) {
  vi.resetModules()
  let stored: string | null = null
  const setItem = vi.fn((_key: string, value: string) => { stored = value })
  vi.stubGlobal('localStorage', { setItem, getItem: () => stored })
  const owner = { user: { id: 'owner' }, permissions: [{ code: 'builder.read' }, { code: 'builder.edit' }] }
  const live = { session: structuredClone(owner) }
  vi.doMock('../../src/features/auth/session', () => ({ authSession: { state: { value: live } } }))
  vi.doMock('../repository', () => ({
    accountMode: cloud, ProjectError: class extends Error {}, writeProject: write,
    openAccount: async () => ({ account: owner, records: [] }),
  }))
  const studio = await import('../studio')
  if (cloud) await studio.bootstrap()
  const baseline = studio.makeProject('原稿', 0, 'cafe')
  studio.projects.value.unshift(baseline)
  const target = studio.recoveryDestination(studio.projects.value[0])
  const draft = studio.makeProject('新项目', 0, 'custom')
  return { studio, baseline, draft, target, live, setItem, stored: () => stored }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.doUnmock('../repository')
  vi.doUnmock('../../src/features/auth/session')
})

it('本机写满、ID 冲突和切换工作区都不更新原列表，也不会写入另一工作区', async () => {
  const { studio, baseline, draft, target, setItem, stored } = await open(false)
  const before = stored()
  const original = studio.snapshot(baseline)
  await expect(target.create(baseline)).rejects.toThrow('conflict')
  setItem.mockImplementationOnce(() => { throw new Error('容量不足') })
  await expect(target.create(draft)).rejects.toThrow('writeFailed')
  expect(stored()).toBe(before)
  expect(studio.projects.value[0]).toEqual(original)
  studio.session.value.space = 'personal'
  await expect(target.create(draft)).rejects.toThrow('denied')
  expect(studio.projects.value).toHaveLength(0)
  expect(write).not.toHaveBeenCalled()
})

it('账号只能创建新 ID 的首个修订，重复创建、已有修订或摘要均拒绝', async () => {
  const { studio, target, baseline, draft } = await open(true)
  await expect(target.create({ ...draft, revision: 2 })).rejects.toThrow('invalidProject')
  await expect(target.create({ ...draft, summaryOnly: true })).rejects.toThrow('invalidProject')
  const first = target.create(draft)
  await expect(target.create({ ...draft, id: 'parallel' })).rejects.toThrow('conflict')
  await first
  await expect(target.create(draft)).rejects.toThrow('conflict')
  expect(write).toHaveBeenCalledOnce()
  expect(studio.projects.value).toEqual([{ ...draft, revision: 1 }, baseline])
  expect(studio.saving.value).toBe(false)
})

it('选择后切号、失去权限或写入期间会话变化，旧内容不进入新列表', async () => {
  const { studio, target, live, draft, baseline } = await open(true)
  live.session.user.id = 'another'
  await expect(target.create(draft)).rejects.toThrow('denied')
  live.session.user.id = 'owner'
  live.session.permissions.pop()
  expect(target.current()).toBe(true)
  await expect(target.create(draft)).rejects.toThrow('denied')
  expect(write).not.toHaveBeenCalled()
  live.session.permissions.push({ code: 'builder.edit' })
  const pending = target.create(draft)
  live.session.user.id = 'another'
  await expect(pending).rejects.toThrow('denied')
  expect(studio.projects.value).toEqual([baseline])
  expect(studio.saving.value).toBe(false)
})
