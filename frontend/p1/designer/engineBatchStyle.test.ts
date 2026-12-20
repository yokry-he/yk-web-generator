import { describe, expect, it } from 'vitest'
import { applyCommand, createHistory } from './engine'
import type { Command, DesignDoc, DesignNode, NodePatch } from './model'

function layer(id: string, children: DesignNode[] = []): DesignNode {
  return { id, kind: 'section', text: id, style: { x: 5 }, children }
}

function design(nodes: DesignNode[]): DesignDoc {
  return {
    schemaVersion: 2,
    pages: [
      { id: 'other', name: '其他页', nodes: [] },
      { id: 'p', name: '首页', nodes },
    ],
  }
}

function siblings(count = 64) {
  return Array.from({ length: count }, (_, i) => layer('n' + i))
}

function patch(id: string, patch: NodePatch): Command {
  return { type: 'patch', id, patch }
}

function styles(nodes: DesignNode[], value: NodePatch = { style: { x: 20 } }) {
  return nodes.map(({ id }) => patch(id, value))
}

describe('同级图层批量样式', () => {
  it('逆序修改嵌套选区，只复制变更路径，三端样式隔离且整批只撤销一次', () => {
    const nodes = siblings(998)
    const doc = design([layer('root', [layer('group', nodes)])])
    const history = createHistory(doc)
    const value = { style: { width: 30 }, tablet: { x: 10 }, mobile: { x: 20 } }
    const commands = styles(nodes.slice(1).reverse(), value)
    commands[0] = patch(nodes[997].id, { style: { x: 5 } })
    history.dispatch('p', { type: 'batch', commands })
    const changed = history.doc
    const children = changed.pages[1].nodes[0].children[0].children
    expect(changed.pages[0]).toBe(doc.pages[0])
    expect(children.map((node) => node.id)).toEqual(nodes.map((node) => node.id))
    expect(children[0]).toBe(nodes[0])
    expect(children[997]).toBe(nodes[997])
    expect(children[1].children).toBe(nodes[1].children)
    value.style.width = value.tablet.x = value.mobile.x = 99
    expect(children[1].style).toEqual({ width: 30 })
    expect(children[1].tablet).toEqual({ x: 10 })
    expect(children[1].mobile).toEqual({ x: 20 })
    expect(nodes[1].style).toEqual({ x: 5 })
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toBe(changed)
  })

  it('批量修改根节点时不会为每条命令重新扫描前面的未选图层', () => {
    // 统计标识读取而非墙钟耗时，允许初次定位、建立索引和最终校验各自遍历。
    let reads = 0
    const first = new Proxy(layer('first'), {
      get(target, key, receiver) {
        if (key === 'id') reads++
        return Reflect.get(target, key, receiver)
      },
    })
    const nodes = siblings(600)
    const history = createHistory(design([first, ...nodes]))
    reads = 0
    history.dispatch('p', { type: 'batch', commands: styles(nodes, { tablet: { x: 25 } }) })
    expect(history.doc.pages[1].nodes[600].tablet).toEqual({ x: 25 })
    expect(reads).toBeLessThan(10)
  })

  it('空批次、等值和失败操作保留重做，最终快照仍检查上传引用', () => {
    const nodes = siblings()
    const doc = design(nodes)
    const history = createHistory(doc)
    history.dispatch('p', { type: 'batch', commands: styles(nodes) })
    const changed = history.doc
    history.undo()
    history.dispatch('p', { type: 'batch', commands: [] })
    history.dispatch('p', { type: 'batch', commands: styles(nodes, { style: { x: 5 }, mobile: undefined }) })
    const commands = styles(nodes)
    commands[63] = patch('n63', { mobile: { backgroundImage: 'upload-' + crypto.randomUUID() } })
    expect(() => history.dispatch('p', { type: 'batch', commands })).toThrow('样式值无效：backgroundImage')
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.doc).toBe(changed)
  })

  it('按命令顺序检查祖先锁、本层锁和样式，不提前读取后续非法输入', () => {
    const nodes = siblings()
    nodes[1].locked = true
    const commands = styles(nodes).reverse()
    const doc = design([layer('root', [layer('group', nodes)])])
    const run = () => applyCommand(doc, 'p', { type: 'batch', commands })
    Object.defineProperty(commands[63], 'patch', {
      get() {
        throw new Error('提前取值')
      },
    })
    expect(run).toThrow('请先单独解锁图层')
    commands[1] = patch('n62', { mobile: { width: 0 } })
    expect(run).toThrow('样式值无效：width')
    doc.pages[1].nodes[0].locked = true
    expect(run).toThrow('请先解锁所在区块')
    commands[0] = Object.assign(() => undefined, commands[0])
    expect(run).toThrow('编辑命令无效')
  })

  it('拒绝非法命令、隐藏字段、访问器和稀疏数组，失败不留下部分编辑', () => {
    const nodes = siblings()
    const doc = design(nodes)
    const history = createHistory(doc)
    const commands = styles(nodes)
    const run = () => history.dispatch('p', { type: 'batch', commands })
    commands[63] = Object.assign(patch('n63', {}), { extra: true })
    expect(run).toThrow('包含未支持的字段')
    commands[63] = patch('n63', Object.defineProperty({}, 'style', { value: { x: 5 } }))
    expect(run).toThrow('字段必须是可枚举的数据属性')
    commands[63] = patch('n63', {
      get style(): never {
        throw new Error('不应调用')
      },
    })
    expect(run).toThrow('字段必须是可枚举的数据属性')
    delete commands[63]
    expect(run).toThrow('编辑命令无效')
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
    expect(nodes[0].style).toEqual({ x: 5 })
  })

  it('重复目标、跨层和混合命令仍在上一步结果上顺序执行', () => {
    const nodes = siblings(70)
    nodes[0].children = [layer('child')]
    const doc = design(nodes)
    const prefix = styles(nodes.slice(0, 64))
    const run = (...rest: Command[]) =>
      applyCommand(doc, 'p', { type: 'batch', commands: [...prefix, ...rest] }).pages[1].nodes
    expect(run(patch('n0', { style: { x: 30 } }))[0].style.x).toBe(30)
    expect(run(patch('child', { tablet: { y: 7 } }))[0].children[0].tablet).toEqual({ y: 7 })
    expect(run(patch('n64', { text: '新文案' }))[64].text).toBe('新文案')
    expect(run({ type: 'remove', id: 'n0' })[0]).toMatchObject({ id: 'n1', style: { x: 20 } })
    expect(() => run(patch('missing', {}))).toThrow('当前页面找不到该节点')
  })
})
