import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppearance, type Appearance } from './useAppearance'

const defaults: Appearance = { style: 'paper', layout: 'sidebar', density: 'comfortable' }
const custom: Appearance = { style: 'mint', layout: 'rail', density: 'compact' }
const key = 'yk-generator-appearance'
const storage = { getItem: vi.fn<() => string | null>(), setItem: vi.fn() }

beforeEach(() => {
  storage.getItem.mockReset().mockReturnValue(null)
  storage.setItem.mockReset()
  vi.stubGlobal('localStorage', storage)
})
afterEach(() => vi.unstubAllGlobals())

describe('工作台外观事务', () => {
  it('实例分别持有状态；草稿立即预览，取消不写入', () => {
    const first = useAppearance()
    const second = useAppearance()
    expect(first.opened.value).toBe(false)
    expect(first.effective.value).toEqual(defaults)
    first.open()
    first.update({ style: 'mint' })
    first.open()
    first.update({ layout: 'rail' })
    expect(first.effective.value).toEqual({ ...defaults, style: 'mint', layout: 'rail' })
    expect(second.opened.value).toBe(false)
    expect(second.effective.value).toEqual(defaults)
    first.cancel()
    expect(first.opened.value).toBe(false)
    first.open()
    expect(first.effective.value).toEqual(defaults)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('应用只保存一次，新的 shell 能读取相同版本的偏好', () => {
    const state = useAppearance()
    state.open()
    state.update(custom)
    state.apply()
    state.apply()
    expect(state.opened.value).toBe(false)
    expect(state.effective.value).toEqual(custom)
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    const [savedKey, saved] = storage.setItem.mock.calls[0]
    expect(savedKey).toBe(key)
    expect(JSON.parse(saved)).toEqual({ version: 1, value: custom })
    storage.getItem.mockReturnValue(saved)
    expect(useAppearance().effective.value).toEqual(custom)
    expect(storage.getItem).toHaveBeenCalledWith(key)
  })

  it('部分更新保留未给出或未定义的字段', () => {
    const state = useAppearance()
    state.open()
    state.update({ layout: 'rail' })
    state.update({ layout: undefined, style: 'precision' })
    expect(state.effective.value).toEqual({ ...defaults, style: 'precision', layout: 'rail' })
  })

  it('恢复默认仅改草稿，可撤销或显式应用；关闭时的操作无效', () => {
    storage.getItem.mockReturnValue(JSON.stringify({ version: 1, value: custom }))
    const state = useAppearance()
    state.reset()
    state.update(defaults)
    state.apply()
    expect(state.effective.value).toEqual(custom)
    state.open()
    state.reset()
    expect(state.opened.value).toBe(true)
    expect(state.effective.value).toEqual(defaults)
    state.cancel()
    expect(state.effective.value).toEqual(custom)
    expect(storage.setItem).not.toHaveBeenCalled()
    state.open()
    state.reset()
    state.apply()
    expect(state.effective.value).toEqual(defaults)
    expect(storage.setItem).toHaveBeenCalledTimes(1)
  })

  it.each([
    'bad JSON',
    'null',
    '[]',
    JSON.stringify({ version: 2, value: custom }),
    JSON.stringify({ version: 1, value: { style: 'mint' } }),
    ...Object.keys(custom).map((field) => JSON.stringify({ version: 1, value: { ...custom, [field]: 'unknown' } })),
  ])('损坏、缺字段或未知版本的记录降级为默认，读取不覆写：%s', (raw) => {
    storage.getItem.mockReturnValue(raw)
    expect(useAppearance().effective.value).toEqual(defaults)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('拒绝读取或写入时仍可在内存应用与回滚', () => {
    storage.getItem.mockImplementation(() => { throw new Error('blocked') })
    storage.setItem.mockImplementation(() => { throw new Error('quota') })
    const state = useAppearance()
    expect(state.effective.value).toEqual(defaults)
    state.open()
    state.update(custom)
    state.apply()
    expect(state.opened.value).toBe(false)
    state.open()
    state.reset()
    state.cancel()
    expect(state.effective.value).toEqual(custom)
  })
})
