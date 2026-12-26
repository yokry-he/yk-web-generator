import { describe, expect, it } from 'vitest'
import { arrange, boardSize, frame, maxZoom, minZoom, visibleBoards, zoomAt } from './boardCamera'

describe('多画板坐标', () => {
  it('以指针为锚点缩放，极限倍率依旧保持锚点', () => {
    const c = { x: -314, y: 80, scale: 0.5 }
    const point = { x: 223, y: 411 }
    for (const factor of [0, 1.3, 9999]) {
      const next = zoomAt(c, point, factor)
      expect(next.scale).toBeGreaterThanOrEqual(minZoom)
      expect(next.scale).toBeLessThanOrEqual(maxZoom)
      for (const key of ['x', 'y'] as const)
        expect((point[key] - c[key]) / c.scale).toBeCloseTo((point[key] - next[key]) / next.scale)
    }
  })
  it.each([[320, 500], [1280, 640], [2560, 900]])('适配 %d × %d，不同时挂载所有页面', (w, h) => {
    const points = arrange(40, w, h)
    const c = frame(points, w, h)
    for (const p of points) {
      expect(c.x + (p.x + boardSize.width) * c.scale).toBeLessThan(w)
      expect(c.y + (p.y + boardSize.height) * c.scale).toBeLessThan(h)
    }
    const visible = visibleBoards(points, c, w, h, 39)
    expect(visible.size).toBe(6)
    expect(visible.has(39)).toBe(true)
    expect(visibleBoards(points, { ...c, x: -100000 }, w, h, 39).size).toBe(0)
  })
})
