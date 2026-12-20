import { describe, expect, it } from 'vitest'
import { variantFields, type ComponentVariant } from './model'
import { variantNameError, variantStyleError } from './variant'

const items: ComponentVariant[] = [{ id: 'primary', name: '主要', style: { background: '#335cec' } }]

describe('外观变体草稿', () => {
  it('名称去掉首尾空白后按码点计数，重命名只排除自身', () => {
    expect(variantNameError('　 ', items)).toContain('名称')
    expect(variantNameError(' 主要 ', items)).toContain('已存在')
    expect(variantNameError(' 主要 ', items, 'primary')).toBe('')
    expect(variantNameError(' 𠮷 ', items)).toBe('')
    expect(variantNameError(' ' + '𠮷'.repeat(32) + ' ', items)).toBe('')
    expect(variantNameError('𠮷'.repeat(32) + '字', items)).toContain('32')
  })

  it('覆盖项必须是非空白名单子集，保留显式零值、无阴影和合法小数', () => {
    const all = {
      background: '#00AF74',
      color: '#112233',
      borderColor: '#000000',
      borderWidth: 12,
      radius: 200,
      opacity: 100,
      shadow: 'md',
      fontSize: 128,
    } as const
    expect(Object.keys(all).sort()).toEqual([...variantFields].sort())
    expect(variantStyleError(all)).toBe('')
    expect(variantStyleError({ radius: 0, opacity: 0, borderWidth: 0, fontSize: 10, shadow: 'none' })).toBe('')
    expect(variantStyleError({ radius: 0.5, fontSize: 12.5, opacity: 75.5 })).toBe('')
    expect(variantStyleError({})).toContain('至少')
    expect(variantStyleError({ ...all, ...{ width: 80 } })).toBeTruthy()
  })

  it.each([
    ['background', '#123'],
    ['color', '#123456ff'],
    ['borderColor', 'red'],
    ['shadow', 'lg'],
    ['borderWidth', -1],
    ['borderWidth', 1.5],
    ['borderWidth', 13],
    ['radius', 201],
    ['fontSize', 9],
    ['fontSize', 129],
    ['opacity', 101],
    ['opacity', -0.1],
    ['opacity', NaN],
    ['radius', Infinity],
    ['radius', '2'],
    ['shadow', undefined],
    ['buttonMode', 'normal'],
  ])('拒绝不合法的 %s：%s', (key, value) => {
    expect(variantStyleError({ [key]: value })).toBeTruthy()
  })
})
