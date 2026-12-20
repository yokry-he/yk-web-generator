import { computed, shallowRef } from 'vue'
import { expect, it, vi } from 'vitest'
import { createHistory, makeNode } from './engine'
import { useSelection } from './useSelection'
import type { Command, Device } from './model'

vi.mock('naive-ui', () => ({ useMessage: () => ({ info: vi.fn() }) }))

function setup(free = true) {
  const parent = makeNode('section')
  parent.style.freeLayout = free
  parent.children = [makeNode('text'), makeNode('button'), makeNode('text')]
  if (!free) parent.children[0].style = { position: 'absolute', x: 40, y: 32 }
  parent.children[2].locked = true
  const history = createHistory({ schemaVersion: 2, pages: [{ id: 'page', name: '画布', nodes: [parent] }] })
  const doc = shallowRef(history.doc)
  const page = computed(() => doc.value.pages[0])
  const device = shallowRef<Device>('mobile')
  function execute(command: Command) {
    history.dispatch('page', command)
    doc.value = history.doc
    if (command.type === 'insert') selection.select(command.node.id)
    if (command.type === 'batch')
      selection.selectMany(command.commands.flatMap((c) => c.type === 'insert' ? [c.node.id] : []))
    return true
  }
  const selection = useSelection(page, doc, device, execute)
  const ids = parent.children.map((child) => child.id)
  return { selection, ids, history, device, execute }
}

it('多选副本共用偏移、保留默认自由坐标，连续创建逐次撤销', () => {
  const { selection, ids, history } = setup()
  const original = history.doc
  selection.duplicateLayers(ids.slice(0, 2), { free: true, dx: 32, dy: 0, limit: 300 })
  const first = history.doc
  expect(selection.selected.value.map((item) => item.mobile)).toEqual([
    { freeX: 32, freeY: 0 }, { freeX: 32, freeY: 64 },
  ])
  expect(first.pages[0].nodes[0].children.slice(0, 3)).toEqual(original.pages[0].nodes[0].children)
  selection.operate('duplicate')
  expect(selection.node.value?.mobile).toEqual({ freeX: 64, freeY: 64 })
  history.undo()
  expect(history.doc).toBe(first)
  history.undo()
  expect(history.doc).toBe(original)
})

it('绝对层按百分比连续复制，移动副本后重算间隔；切换设备清除间隔', () => {
  const { selection, ids, device, execute } = setup(false)
  selection.duplicateLayers([ids[0]], { free: false, dx: -5, dy: 20, limit: 100 })
  const item = selection.node.value!
  expect(item.mobile).toEqual({ x: 35, y: 52 })
  execute({ type: 'patch', id: item.id, patch: { mobile: { x: 30, y: 52 } } })
  selection.operate('duplicate')
  expect(selection.node.value?.mobile).toEqual({ x: 20, y: 72 })
  device.value = 'desktop'
  selection.operate('duplicate')
  expect(selection.node.value?.style).toMatchObject({ x: 42, y: 48 })
})

it('锁定、越界原地松开、布局失效和重复图层均不写历史', () => {
  const { selection, ids, history } = setup()
  const shift = { free: true, dx: -30, dy: -10, limit: 300 }
  selection.duplicateLayers([ids[0]], shift)
  selection.duplicateLayers(ids, { ...shift, dx: 10 })
  selection.duplicateLayers([ids[1]], { ...shift, free: false })
  selection.duplicateLayers([ids[1], ids[1]], shift)
  expect(history.canUndo).toBe(false)
})
