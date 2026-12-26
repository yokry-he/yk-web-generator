import { nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Project } from './studio'

const key = 'yk-p1-design-v1'
const data = new Map<string, string>()
const getItem = vi.fn((name: string) => data.get(name) ?? null)
const setItem = vi.fn((name: string, value: string) => {
  data.set(name, value)
})
function full(): never {
  throw new DOMException('空间不足', 'QuotaExceededError')
}

// 模块加载时即读取并监听会话；每次重新打开都只继承模拟存储，不继承内存状态。
async function openStudio(accountMode = false) {
  vi.resetModules()
  vi.doMock('./repository', () => ({
    accountMode,
    ProjectError: class extends Error {},
    openAccount: async () => ({
      account: { user: { id: 'owner' }, permissions: [{ code: 'builder.edit' }] },
      records: [],
    }),
    writeProject: async (project: Project) => ({ ...project, revision: 1 }),
  }))
  return import('./studio')
}

beforeEach(() => {
  data.clear()
  vi.stubGlobal('localStorage', { getItem, setItem })
})
afterEach(async () => {
  await nextTick()
  vi.unstubAllGlobals()
  vi.doUnmock('./repository')
  vi.resetAllMocks()
})

async function prepareCopy() {
  const studio = await openStudio()
  const home = { id: 'home', name: '首页', nodes: [] }
  const copy = { ...home, id: 'copy', name: '首页 副本' }
  expect(await studio.persist({
    ...studio.projects.value[0],
    pages: [home.name],
    design: { schemaVersion: 1, pages: [home] },
  })).toBe(true)
  const before = studio.projects.value[0]
  const next: Project = {
    ...before,
    pages: [home.name, copy.name],
    design: { schemaVersion: 1, pages: [home, copy] },
  }
  return { studio, before, next }
}

it('本机保存先写入再发布，合并同一轮的偏好变化，监听器不重复写入', async () => {
  const { session, projects, persist, makeProject } = await openStudio()
  const project = makeProject('新项目', 2, 'form')
  session.value.space = 'personal'
  session.value.look.style = 'mint'
  setItem.mockClear()
  let countAtWrite: number | undefined
  setItem.mockImplementationOnce((name, value) => {
    countAtWrite = projects.value.length
    data.set(name, value)
  })
  expect(await persist(project)).toBe(true)
  await nextTick()
  expect(countAtWrite).toBe(0)
  expect(projects.value).toEqual([project])
  expect(setItem).toHaveBeenCalledTimes(1)
  expect(JSON.parse(data.get(key)!)).toEqual(session.value)
  projects.value[0].lastOpen++
  await nextTick()
  expect(setItem).toHaveBeenCalledTimes(2)
  expect(JSON.parse(data.get(key)!)).toEqual(session.value)
})

it('复制首页写满时保留上次保存版本，释放空间后重试可持久化页面和设计树', async () => {
  const { studio, before, next } = await prepareCopy()
  const { persist, saveError, storageError, saving, openProject } = studio
  const stored = data.get(key)
  setItem.mockClear().mockImplementationOnce(full)
  expect(await persist(next)).toBe(false)
  await nextTick()
  expect(saving.value).toBe(false)
  expect(saveError.value).toBe('writeFailed')
  expect(storageError.value).toBe(true)
  expect(await openProject(before.id)).toBe(before)
  expect(data.get(key)).toBe(stored)
  expect(setItem).toHaveBeenCalledTimes(1)

  expect(await persist(next)).toBe(true)
  await nextTick()
  expect(saveError.value).toBe('')
  expect(storageError.value).toBe(false)
  expect(setItem).toHaveBeenCalledTimes(2)
  expect(await (await openStudio()).openProject(before.id)).toEqual(next)
})

it('放弃失败的复制后，返回概览更新最近打开时间也不会带回副本', async () => {
  const { studio, before, next } = await prepareCopy()
  setItem.mockImplementationOnce(full)
  expect(await studio.persist(next)).toBe(false)
  const reopened = (await studio.openProject(before.id))!
  reopened.lastOpen++
  await nextTick()
  expect(reopened).toBe(before)
  expect(reopened.pages).not.toContain('首页 副本')
  expect(await (await openStudio()).openProject(before.id)).toEqual(before)
})

it('首次初始化写满后仍可重试，新建失败不插入项目', async () => {
  setItem.mockImplementationOnce(full)
  const { persist, projects, makeProject, storageError } = await openStudio()
  expect(storageError.value).toBe(true)
  const project = makeProject('新建', 0, 'cafe')
  setItem.mockImplementationOnce(full)
  expect(await persist(project)).toBe(false)
  expect(projects.value).not.toContainEqual(project)
  expect(data.has(key)).toBe(false)
  expect(await persist(project)).toBe(true)
  expect(storageError.value).toBe(false)
  expect(JSON.parse(data.get(key)!).demo[0]).toEqual(project)
})

it.each(['{', '', '{"space":"demo"}'])('初始本机数据损坏时保护原文，不用示例覆盖：%j', async (raw) => {
  data.set(key, raw)
  const { storageError, persist, projects, session, saveError } = await openStudio()
  expect(storageError.value).toBe(true)
  session.value.look.style = 'mint'
  await nextTick()
  const before = projects.value[0]
  expect(await persist({ ...before, name: '更新项目' })).toBe(false)
  expect(saveError.value).toBe('localError')
  expect(projects.value[0]).toBe(before)
  expect(setItem).not.toHaveBeenCalled()
  expect(data.get(key)).toBe(raw)
})

it('初始化无法读取时不把未知存储当作空白，恢复访问后仍保护原数据', async () => {
  const { before } = await prepareCopy()
  setItem.mockClear()
  getItem.mockImplementationOnce(() => {
    throw new DOMException('无法读取', 'SecurityError')
  })
  const { storageError, persist, projects } = await openStudio()
  expect(storageError.value).toBe(true)
  expect(await persist(projects.value[0])).toBe(false)
  expect(setItem).not.toHaveBeenCalled()
  expect(await (await openStudio()).openProject(before.id)).toEqual(before)
})

it.each(['修改', '删除'])('写满后其他标签%s了存储，重试和监听器都不能覆盖', async (action) => {
  const { studio, before, next } = await prepareCopy()
  const { projects, persist, session, saveError, localConflict, storageError } = studio
  setItem.mockImplementationOnce(full)
  expect(await persist(next)).toBe(false)
  if (action === '删除') data.delete(key)
  else data.set(key, JSON.stringify({ ...session.value, space: 'personal' }))
  const other = data.get(key)
  setItem.mockClear()
  expect(await persist(next)).toBe(false)
  expect(saveError.value).toBe('conflict')
  expect(localConflict.value).toBe(true)
  expect(storageError.value).toBe(false)
  session.value.look.style = 'ink'
  await nextTick()
  expect(projects.value[0]).toBe(before)
  expect(setItem).not.toHaveBeenCalled()
  expect(data.get(key)).toBe(other)
})

it('保存前读不到当前版本时拒绝盲写，恢复读取后可重试', async () => {
  const { studio, next } = await prepareCopy()
  const { persist } = studio
  setItem.mockClear()
  getItem.mockImplementationOnce(() => {
    throw new DOMException('无法读取', 'SecurityError')
  })
  expect(await persist(next)).toBe(false)
  expect(setItem).not.toHaveBeenCalled()
  expect(await persist(next)).toBe(true)
  expect(setItem).toHaveBeenCalledTimes(1)
})

it('账号模式以服务器返回的修订为准，本机偏好写满不阻断保存', async () => {
  const { bootstrap, projects, persist, makeProject, storageError, saveError } = await openStudio(true)
  setItem.mockImplementationOnce(full)
  await bootstrap()
  await nextTick()
  expect(storageError.value).toBe(true)
  const project = makeProject('账号项目', 0, 'cafe')
  expect(await persist(project)).toBe(true)
  expect(projects.value[0]).toEqual({ ...project, revision: 1 })
  expect(saveError.value).toBe('')
  expect(data.has(key)).toBe(false)
})

it('账号壁纸写满时保留上次设置，清除图片后可继续保存', async () => {
  const { bootstrap, session, storageError } = await openStudio(true)
  const settings = 'yk-studio-settings-v1:owner'
  await bootstrap()
  await nextTick()
  const previous = data.get(settings)
  setItem.mockImplementationOnce(full)
  session.value.look.wallpaperCustom = 'data:image/jpeg;base64,YWJj'
  await nextTick()
  expect(storageError.value).toBe(true)
  expect(data.get(settings)).toBe(previous)
  session.value.look.wallpaperCustom = ''
  session.value.look = { ...session.value.look, layout: 'rail' }
  await nextTick()
  expect(storageError.value).toBe(false)
  expect(JSON.parse(data.get(settings)!).look.layout).toBe('rail')
})

it.each(['{', '', 'null', '[]'])('账号偏好解析失败时保留原始数据 %j', async (raw) => {
  const settings = 'yk-studio-settings-v1:owner'
  data.set(settings, raw)
  const { bootstrap, session, storageError } = await openStudio(true)
  await bootstrap()
  session.value.look = { ...session.value.look, layout: 'sidebar' }
  await nextTick()
  expect(storageError.value).toBe(true)
  expect(data.get(settings)).toBe(raw)
})
