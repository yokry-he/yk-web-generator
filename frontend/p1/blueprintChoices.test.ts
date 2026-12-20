import { describe, expect, it } from 'vitest'
import { blueprintChoices, mergeBlueprint } from './blueprintChoices'

const before = {
  goal: ' 营业信息 ',
  pages: ['首页', '预约日历', '预约须知'],
  roles: ['顾客', '店员'],
  data: ['时段'],
  rules: '预约满额后关闭',
}

describe('蓝图选择性采纳', () => {
  it('相同原文、空规则、缺失列表项和顺序变化都不产生删除或重排', () => {
    expect(blueprintChoices(before, {
      goal: '营业信息', pages: ['预约须知', '首页'], roles: [], data: [], rules: '',
    })).toEqual([])
  })

  it('有原文的替换项必须单独勾选，空字段和新增项默认可采用', () => {
    const proposal = {
      goal: '到店预约', pages: ['联系', '首页'], roles: ['顾客', '访客'], data: ['订单'], rules: '每人限约一次',
    }
    const choices = blueprintChoices(before, proposal)
    expect(choices.filter((item) => item.previous).map((c) => c.field)).toEqual(['goal', 'rules'])
    expect(mergeBlueprint(before, choices.filter((c) => !c.previous && c.field !== 'roles'))).toEqual({
      ...before, pages: [...before.pages, '联系'], data: ['时段', '订单'],
    })
    expect(mergeBlueprint(before, choices.filter((c) => c.previous))).toEqual({
      ...before, goal: proposal.goal, rules: proposal.rules,
    })
    expect(blueprintChoices({ ...before, goal: '' }, before)[0].previous).toBe('')
  })

  it('草稿与原项目分离，不复制项目身份或设计文档', () => {
    const project = { ...before, id: 'existing', design: {} }
    const draft = mergeBlueprint(project, [])
    expect(draft).toEqual(before)
    for (const field of ['pages', 'roles', 'data'] as const)
      expect(draft[field]).not.toBe(project[field])
  })
})
