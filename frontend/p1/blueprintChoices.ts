import type { Blueprint } from './blueprintProposal'

export const blueprintLabels = {
  goal: '项目目标',
  pages: '页面',
  roles: '使用角色',
  data: '数据对象',
  rules: '业务规则',
}

export type BlueprintChoice = {
  field: keyof Blueprint
  value: string
  previous?: string
}

// 模型不能删除或重排已有项目的页面，也不将其没有返回的字段解释为清空。
export function blueprintChoices(before: Blueprint, proposal: Blueprint) {
  const choices: BlueprintChoice[] = []
  for (const field of ['goal', 'pages', 'roles', 'data', 'rules'] as const) {
    if (field === 'goal' || field === 'rules') {
      const value = proposal[field]
      const previous = before[field].trim()
      if (value && value !== previous) choices.push({ field, value, previous })
    } else {
      const seen = new Set(before[field].map((item) => item.trim()))
      for (const value of proposal[field]) {
        if (!seen.has(value)) choices.push({ field, value })
      }
    }
  }
  return choices
}

export function mergeBlueprint(before: Blueprint, choices: BlueprintChoice[]): Blueprint {
  const { goal, rules, pages, roles, data } = before
  const next = { goal, rules, pages: [...pages], roles: [...roles], data: [...data] }
  for (const { field, value } of choices) {
    if (field === 'goal' || field === 'rules') next[field] = value
    else next[field].push(value)
  }
  return next
}
