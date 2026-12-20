import { expect, it } from 'vitest'
import { overlaps, type LayerBox } from './layoutAuditGeometry'

const box = (x: number, y: number, size = 50, absolute = true): LayerBox => ({
  left: x,
  top: y,
  width: size,
  height: size,
  absolute,
})

it('网格边缘及相邻尺寸等级不漏检，每个绝对定位项只报一个冲突', () => {
  const flow = box(30, 30, 64, false)
  const first = box(36, 36, 65)
  const second = box(36, 36, 65)
  const far = box(160, 10, 60)
  const result = overlaps([first, second, far, flow])
  expect(result.get(first)).toBe(flow)
  expect(result.has(second)).toBe(true)
  expect(result.size).toBe(2)
})

it.each(['分散', '密集', '同一长条区域'])('1000 个同级绝对定位图层：%s，限制几何读取次数和结果量', (mode) => {
  let reads = 0
  const items = Array.from({ length: 1000 }, (_, i) => {
    const rect = box(0, mode === '密集' ? 0 : i * 64)
    if (mode === '同一长条区域') rect.width = 10000
    return new Proxy(rect, {
      get(target, key, receiver) {
        reads++
        return Reflect.get(target, key, receiver)
      },
    })
  })
  const result = overlaps(items)
  expect(result.size).toBe(mode === '密集' ? 999 : 0)
  expect(reads).toBeLessThan(items.length * 500)
})
