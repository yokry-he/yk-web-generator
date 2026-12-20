import { expect, it } from 'vitest'
import { createMeter, meterFor } from './generationMeter'

it('累计已知用量，跨阈值的当次有效，拦截下一次而非中断当次', () => {
  const meter = createMeter()
  meter.state.limit = 5000
  const done = meter.begin()!
  expect(meter.begin()).toBeUndefined()
  done('done', { input: 4999, output: 8 })
  expect(meter.state.tokens).toBe(5007)
  expect(meter.begin()).toBeUndefined()
  meter.state.limit = null
  meter.begin()!('done')
  expect(meter.state.unknown).toBe(1)
  expect(meter.state.calls).toBe(2)
})

it('跨任务共享，失败或取消不采纳迟到用量，切换账号隔离', () => {
  const a = meterFor('a')
  const stop = a.begin()!
  stop('stopped')
  const fail = meterFor('a').begin()!
  stop('done', { input: 10, output: 8 })
  expect(a.state.running).toBe(true)
  fail('failed')
  expect(a.state).toMatchObject({ tokens: 0, stopped: 1, failed: 1, calls: 2, unknown: 2 })
  expect(meterFor('b').state.calls).toBe(0)
})
