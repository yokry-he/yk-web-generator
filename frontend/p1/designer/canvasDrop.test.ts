// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { dropHint } from './canvasDrop'

function box(x: number, y: number, width: number, height: number, id?: string) {
  const el = document.createElement('div')
  if (id) {
    el.className = 'yk-canvas-node'
    el.dataset.nodeId = id
  }
  el.getBoundingClientRect = () => new DOMRect(x, y, width, height)
  return el
}

function fixture() {
  const root = box(10, 30, 500, 400)
  const grid = box(60, 70, 400, 320, 'grid')
  grid.dataset.flow = 'grid'
  grid.dataset.columns = '2'
  const first = box(80, 90, 160, 90, 'first')
  const second = box(280, 90, 160, 30, 'second')
  const third = box(80, 200, 160, 100, 'third')
  const fourth = box(280, 200, 160, 80, 'fourth')
  const last = box(80, 320, 160, 40, 'last')
  grid.append(first, second, third, fourth, last)
  root.append(grid)
  function drop(clientX: number, clientY: number, target = grid, source: HTMLElement | null = null) {
    return dropHint(root, { clientX, clientY, target }, source)
  }
  return { drop, grid, first, second, third, last }
}

describe('网格拖放', () => {
  it('横向换行时分行寻找落点，跳过绝对定位图层且保留真实下标', () => {
    const { drop, grid, first } = fixture()
    delete grid.dataset.columns
    grid.dataset.flow = 'row'
    grid.style.flexWrap = 'wrap'
    expect(drop(260, 110)).toMatchObject({ to: { index: 1 }, line: { top: '15%', height: '22.5%' } })
    expect(drop(260, 230)).toMatchObject({ to: { index: 3 }, line: { top: '42.5%', height: '25%' } })
    const free = box(200, 190, 70, 75, 'free')
    free.style.position = 'absolute'
    first.after(free)
    expect(drop(260, 110)?.to.index).toBe(2)
    expect(drop(260, 230)?.to.index).toBe(4)
  })
  it('纵向换列时，指示线只覆盖所在列', () => {
    const { drop, grid, first, second, third, last } = fixture()
    delete grid.dataset.columns
    grid.dataset.flow = 'column'
    grid.style.flexWrap = 'wrap'
    grid.replaceChildren(first, third, last, second, box(280, 200, 160, 60, 'fifth'))
    expect(drop(330, 180)).toMatchObject({ to: { index: 4 }, line: { left: '54%', width: '32%' } })
  })
  it('按整行高度划分间隙，指示线不跨行，位置相对画布', () => {
    const { drop } = fixture()
    expect(drop(260, 189)).toMatchObject({
      to: { parentId: 'grid', index: 1 },
      line: { left: '50%', top: '15%', height: '22.5%' },
    })
    expect(drop(260, 191)).toMatchObject({
      to: { parentId: 'grid', index: 3 },
      line: { left: '50%', top: '42.5%', height: '25%' },
    })
  })

  it('跨列后按实际图层分界插入，行首不借用上一行的末端', () => {
    const { grid, third, drop } = fixture()
    const wide = box(80, 90, 360, 80, 'wide')
    wide.style.gridColumn = 'span 2'
    grid.replaceChildren(wide, third, box(280, 200, 160, 70, 'right'))
    expect(drop(300, 120, wide)).toMatchObject({ to: { index: 1 }, line: { left: '86%', height: '20%' } })
    expect(drop(100, 225, third)).toMatchObject({ to: { index: 1 }, line: { top: '42.5%', height: '25%' } })
    expect(drop(260, 224)?.to.index).toBe(2)
  })

  it('跨行时下半区仍属于同一图层，忽略悬浮层并避免原位拖放', () => {
    const { grid, second, drop } = fixture()
    const tall = box(80, 90, 160, 210, 'tall')
    tall.style.gridRow = 'span 2'
    const free = box(300, 180, 60, 50, 'free')
    free.style.position = 'absolute'
    const right = box(280, 200, 160, 70, 'right')
    grid.replaceChildren(tall, second, free, right)
    expect(drop(210, 240, tall)).toMatchObject({ to: { index: 1 }, line: { top: '15%', height: '52.5%' } })
    expect(drop(100, 240, tall, tall)).toBeNull()
    expect(drop(302, 220, free)).toMatchObject({ to: { index: 3 }, line: { top: '42.5%', height: '17.5%' } })
  })

  it('行尾和下一行行首指向同一槽位，最后一行空列可追加', () => {
    const { drop, second, third } = fixture()
    expect(drop(400, 105, second)).toMatchObject({ to: { index: 2 }, line: { left: '86%' } })
    const next = drop(100, 230, third)
    expect(next?.to.index).toBe(2)
    expect(parseFloat(String(next?.line.left))).toBeCloseTo(14)
    expect(drop(400, 335)?.to).toEqual({ parentId: 'grid', index: 5 })
  })

  it('保留删除前的索引，原位、相邻槽位和移入自身不发命令', () => {
    const { drop, grid, first, second, third, last } = fixture()
    expect(drop(225, 340, last, first)?.to).toEqual({ parentId: 'grid', index: 5 })
    expect(drop(300, 105, second, second)).toBeNull()
    expect(drop(100, 230, third, second)).toBeNull()
    expect(drop(120, 230, third, grid)).toBeNull()
  })

  it('容器中间可嵌套，左右边缘保留同级排序，网格外边缘可退到根层', () => {
    const { drop, third } = fixture()
    third.dataset.flow = 'column'
    expect(drop(150, 230, third)?.to).toEqual({ parentId: 'third', index: 0 })
    expect(drop(85, 230, third)?.to).toEqual({ parentId: 'grid', index: 2 })
    expect(drop(235, 230, third)?.to).toEqual({ parentId: 'grid', index: 3 })
    expect(drop(150, 75)?.to).toEqual({ parentId: null, index: 0 })
  })

  it('单列沿纵轴排序，空网格可插入，恢复横排后沿横轴排序', () => {
    const { drop, grid, first, second, third } = fixture()
    grid.dataset.columns = '1'
    grid.replaceChildren(first, third)
    expect(drop(100, 265, third)).toMatchObject({ to: { index: 2 }, line: { height: '3px' } })
    grid.dataset.columns = '6'
    grid.replaceChildren()
    expect(drop(100, 265)?.to).toEqual({ parentId: 'grid', index: 0 })
    delete grid.dataset.columns
    grid.dataset.flow = 'row'
    grid.append(first, second)
    expect(drop(300, 105, second)).toMatchObject({ to: { index: 1 }, line: { width: '3px' } })
  })
})
