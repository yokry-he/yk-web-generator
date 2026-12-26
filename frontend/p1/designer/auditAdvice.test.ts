import { expect, it } from 'vitest'
import { adviceRequest, readAdvice } from './auditAdvice'

it('只接纳当前摘要列出的图层，每个编号一个建议，不接纳图层写入或链接', () => {
  const { keys, prompt } = adviceRequest('文字对比度：L2（3:1）、L10。流程：L2。')
  expect(keys).toEqual(['L2', 'L10'])
  expect(prompt).toContain('"key":"L2"')
  const good = { key: 'L2', advice: '提高文字与背景的对比度' }
  const read = (...reviews: unknown[]) => readAdvice(JSON.stringify({ reviews }), keys)
  expect(read(good)).toEqual([good])
  expect(() => read(good, good)).toThrow()
  expect(() => read({ ...good, key: 'L1' })).toThrow()
  expect(() => read({ ...good, style: {} })).toThrow()
  for (const advice of ['<script>', 'https://example.org', '', ' '.repeat(9), '字'.repeat(181)])
    expect(() => read({ ...good, advice })).toThrow()
})
