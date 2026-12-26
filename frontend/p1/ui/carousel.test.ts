import { expect, it } from 'vitest'
import { cyclicIndex, slideOffset, slidePose } from './carousel'

it('位置跨过首尾时，正面两张卡仍沿原方向移动', () => {
  for (const count of [3, 4, 7]) {
    for (const direction of [-1, 1]) {
      const from = direction === 1 ? count - 1 : 0
      const to = cyclicIndex(from + direction, count)
      let outgoing = 0
      let incoming = 1
      for (let n = 1; n <= 20; n++) {
        const t = n / 20
        const phase = from + t * direction
        const nextOut = slidePose(from, phase, count)['--orbit-x'] * direction
        const nextIn = slidePose(to, phase, count)['--orbit-x'] * direction
        expect(nextOut).toBeLessThan(outgoing)
        expect(nextIn).toBeLessThan(incoming)
        outgoing = nextOut
        incoming = nextIn
      }
      expect(outgoing).toBeCloseTo(-1)
      expect(incoming).toBeCloseTo(0)
    }
  }
})

it('主卡压住两侧，只显示主卡文字，交接时先分开再交换层级', () => {
  const front = slidePose(0, 0, 3)
  expect(front.opacity).toBe(1)
  expect(front['--orbit-caption']).toBe(1)
  for (const index of [1, 2]) {
    const side = slidePose(index, 0, 3)
    expect(side.zIndex).toBeLessThan(front.zIndex)
    expect(side['--orbit-caption']).toBe(0)
  }
  const outgoing = slidePose(0, 0.5, 3)
  const incoming = slidePose(1, 0.5, 3)
  expect(incoming.zIndex).toBe(outgoing.zIndex)
  expect(incoming['--orbit-x'] - outgoing['--orbit-x']).toBeGreaterThan(1.25)
  expect(slidePose(1, 0.6, 3).zIndex).toBeGreaterThan(slidePose(0, 0.6, 3).zIndex)
})

it('多圈以后保持同一轨迹，转到背面时隐藏交接点', () => {
  for (const step of [-3000, 0, 3000]) {
    expect(slideOffset(2, step, 3)).toBe(-1)
    expect(slidePose(1, step, 3)['--orbit-x']).toBe(1)
    expect(slidePose(0, step + 1.5, 3).opacity).toBe(0)
    expect(slidePose(0, step, 3).opacity).toBe(1)
  }
})

it('两张卡对转时分别经过前后方，任意时刻只有一个方向的位移', () => {
  expect(slidePose(0, 0, 2)).toEqual(slidePose(1, 1, 2))
  expect(slidePose(1, 0, 2)).toEqual(slidePose(0, 1, 2))
  expect(slidePose(0, 0.5, 2)['--orbit-x']).toBeLessThan(0)
  expect(slidePose(1, 0.5, 2)['--orbit-x']).toBeGreaterThan(0)
  expect(cyclicIndex(-101, 2)).toBe(1)
})
