import { expect, it } from 'vitest'
import { applyType, captureType, readShelf } from './typeShelf'

it('样式仅复制排版，保留令牌和非当前字段', () => {
  const sample = captureType({ weight: 700, fontFamily: 'serif', fontSize: 28, color: '#888888' })
  const [saved] = readShelf(JSON.stringify([{ name: '标题', style: { ...sample, width: 0 } }]))
  expect(saved.style).toEqual(sample)
  const next = applyType({ fontSize: 28 }, { radius: 4 }, saved.style, [{ field: 'weight', tokenId: 't' }])
  expect(next).toMatchObject({ fontFamily: 'serif', radius: 4 })
  for (const key of ['width', 'weight', 'color', 'fontSize']) expect(next).not.toHaveProperty(key)
  expect(applyType(sample, {}, sample, [])).toBeUndefined()
})
it('越界的本机样式不能写入文档', () => {
  const style = captureType({ fontSize: 999 })
  expect(() => readShelf(JSON.stringify([{ name: '错误', style }]))).toThrow()
})
