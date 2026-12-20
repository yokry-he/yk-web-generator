import { afterEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createPortfolio, useHistory } from './index'

afterEach(() => vi.restoreAllMocks())

describe('作品集不可变历史', () => {
  it('改名和重排分别撤销、重做，前后状态始终是原引用', () => {
    const initial = createPortfolio()
    const doc = shallowRef(initial)
    const { change, undo, redo, canUndo, canRedo } = useHistory(doc)
    expect(canUndo.value).toBe(false)
    expect(canRedo.value).toBe(false)
    undo()
    expect(doc.value).toBe(initial)

    const renamed = { ...initial, title: '山野建筑' }
    const reordered = { ...renamed, blocks: [...renamed.blocks].reverse() }
    change(renamed)
    change(reordered)
    expect(doc.value).toBe(reordered)
    expect(canUndo.value).toBe(true)
    expect(canRedo.value).toBe(false)
    undo()
    expect(doc.value).toBe(renamed)
    expect(canRedo.value).toBe(true)
    undo()
    expect(doc.value).toBe(initial)
    expect(canUndo.value).toBe(false)
    redo()
    expect(doc.value).toBe(renamed)
    redo()
    redo()
    expect(doc.value).toBe(reordered)
    expect(canRedo.value).toBe(false)
  })

  it('相同引用不写历史也不丢弃重做，等值新引用仍会建立分支', () => {
    const doc = shallowRef(createPortfolio())
    const { change, undo, redo, canUndo, canRedo } = useHistory(doc)
    change(doc.value)
    expect(canUndo.value).toBe(false)
    change({ ...doc.value, title: '初稿' })
    undo()
    change(doc.value)
    expect(canRedo.value).toBe(true)
    const branch = { ...doc.value }
    change(branch)
    expect(canUndo.value).toBe(true)
    expect(canRedo.value).toBe(false)
    redo()
    expect(doc.value).toBe(branch)
  })

  it('同键以最后一次输入为准滚动合并，停顿超过 700ms 或换键则分组', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const initial = createPortfolio()
    const doc = shallowRef(initial)
    const { change, undo, redo } = useHistory(doc)
    change({ ...initial, title: '山' }, 'title')
    now.mockReturnValue(1600)
    change({ ...initial, title: '山野' }, 'title')
    now.mockReturnValue(2200)
    const last = { ...initial, title: '山野建筑' }
    change(last, 'title')
    now.mockReturnValue(2901)
    const paused = { ...initial, title: '山野建筑事务所' }
    change(paused, 'title')
    change({ ...paused, theme: 'ink' }, 'theme')
    undo()
    expect(doc.value).toBe(paused)
    undo()
    expect(doc.value).toBe(last)
    undo()
    expect(doc.value).toBe(initial)
    redo()
    expect(doc.value).toBe(last)
  })

  it('撤销或重做后立即编辑同字段，不能并入此前输入', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    const initial = createPortfolio()
    const doc = shallowRef(initial)
    const { change, undo, redo, canRedo } = useHistory(doc)
    const renamed = { ...initial, title: '初稿' }
    change(renamed, 'title')
    undo()
    redo()
    change({ ...renamed, title: '修改' }, 'title')
    undo()
    expect(doc.value).toBe(renamed)
    change({ ...renamed, title: '定稿' }, 'title')
    expect(canRedo.value).toBe(false)
    undo()
    expect(doc.value).toBe(renamed)
    undo()
    expect(doc.value).toBe(initial)
  })

  it('清空会释放两边的记录、保留当前文档并重置合并状态', () => {
    const doc = shallowRef(createPortfolio())
    const { change, undo, redo, clear, canUndo, canRedo } = useHistory(doc)
    const current = { ...doc.value, title: '保留' }
    change(current)
    change({ ...current, theme: 'clay' })
    undo()
    clear()
    expect(canUndo.value).toBe(false)
    expect(canRedo.value).toBe(false)
    undo()
    redo()
    expect(doc.value).toBe(current)

    const next = { ...current, title: '修改' }
    change(next, 'title')
    clear()
    change({ ...next, title: '定稿' }, 'title')
    undo()
    expect(doc.value).toBe(next)
  })

  it('只保留最近 40 步，边界处继续撤销或重做不改变文档', () => {
    const doc = shallowRef(createPortfolio())
    const { change, undo, redo, canUndo, canRedo } = useHistory(doc)
    for (let i = 1; i <= 45; i++) change({ ...doc.value, title: String(i) })
    for (let i = 0; i < 41; i++) undo()
    expect(doc.value.title).toBe('5')
    expect(canUndo.value).toBe(false)
    for (let i = 0; i < 41; i++) redo()
    expect(doc.value.title).toBe('45')
    expect(canRedo.value).toBe(false)
  })
})
