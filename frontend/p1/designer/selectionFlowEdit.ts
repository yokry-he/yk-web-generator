import { readFlow, reviewValidation, type FlowRow, type FlowTargets } from './flowProposal'
import type { FlowStep, FormField } from './model'
import { invalidSelectionRef } from './selectionQuickAi'

type Step = Pick<FlowStep, 'action' | 'target'> & {
  condition?: { section: string; state: 'hidden' | 'visible' }
}
export interface SelectionFlow {
  key: string
  steps: Step[]
}

export function flowParts(row: FlowRow, items: SelectionFlow[], targets: FlowTargets) {
  if (row.validation) return [{ id: row.key, name: '表单校验', detail: row.after }]
  const { key, steps } = items.find((item) => item.key === row.key)!
  return steps.map((step, index) => {
    // 单步恰好等于旧交互时，校验器会过滤该行，直接显示原稿即可。
    const [part] = readFlow(JSON.stringify({ flows: [{ key, steps: [step] }] }), targets)
    return { id: key + ':' + index, name: '第 ' + (index + 1) + ' 步', detail: part?.after ?? row.before }
  })
}

export function selectedFlows(items: SelectionFlow[], targets: FlowTargets, omitted: ReadonlySet<string>) {
  const flows = items.flatMap(({ key, steps }) => {
    const keep = steps.filter((_, i) => !omitted.has(key + ':' + i))
    return keep.length ? [{ key, steps: keep }] : []
  })
  // 移除步骤可能改变显隐前提或跳转顺序，必须重新诊断，不复用旧命令。
  return readFlow(JSON.stringify({ flows }), targets)
}

const verbs: Record<string, Step['action']> = {
  刷新: 'refresh', 刷新数据: 'refresh',
  显示: 'show', 展开: 'show', 隐藏: 'hide', 收起: 'hide', 切换显隐: 'toggle', 切换: 'toggle',
  滚动到: 'scroll', 滚到: 'scroll', 定位到: 'scroll', 跳转到: 'navigate', 跳转: 'navigate', 前往: 'navigate',
}

// 引号里的标点属于提示正文，不是分步指令。只接受已知的动作及本轮编号，绝不推测 URL 或图层名。
function sequence(input: string): Step[] {
  if (!input.trim()) throw Error('请指定交互动作')
  const steps: Step[] = []
  let rest = input
  let last = ''
  while (rest) {
    if (steps.length === 8) throw Error('每个触发器最多 8 步')
    rest = rest.replace(/^[,\s、]*(?:然后|接着|最后|并且|并|再|先)?\s*/, '')
    const guard = rest.match(/^(?:若|如果|当)\s*(S\d+)\s*(?:为|是|处于)?(可见|显示|隐藏)(?:时)?\s*,?\s*(?:则|就)?\s*/i)
    const condition: Step['condition'] = guard ? {
      section: guard[1].toUpperCase(), state: guard[2] === '隐藏' ? 'hidden' : 'visible',
    } : undefined
    if (guard) rest = rest.slice(guard[0].length)
    const notice = rest.match(/^(?:显示提示|弹出提示|提示)\s*:?\s*(?:「([^」]*)」|“([^”]*)”|"([^"]*)"|([^,、"「“]+?)(?=\s*(?:$|[,、]|(?:并|再|然后)(?=跳转|显示|隐藏|切换|滚动|刷新|提示))))/)
    const move = rest.match(/^(刷新数据|刷新|显示|展开|隐藏|收起|切换显隐|切换|滚动到|滚到|定位到|跳转到|跳转|前往)\s*(?:容器|页面)?\s*([SP]\d+|该区块?|该容器|它)/i)
    if (notice) {
      const target = (notice[1] ?? notice[2] ?? notice[3] ?? notice[4]).trim()
      steps.push({ action: 'notice', target, condition })
      rest = rest.slice(notice[0].length)
    } else if (move) {
      const action = verbs[move[1]]
      const target = /^[sp]/i.test(move[2]) ? move[2].toUpperCase() : condition?.section ?? last
      if (!target) throw Error('请明确指定容器编号')
      if (action !== 'navigate') last = target
      steps.push({ action, target, condition })
      rest = rest.slice(move[0].length)
      if (action === 'refresh') rest = rest.replace(/^\s*的?数据/, '')
    } else throw Error('未识别交互步骤，请指定动作和目标编号，如“显示 S1，再滚动到 S1”')
    rest = rest.trim()
    if (rest && !/^(?:[,、]|并|再|然后|接着|最后)/.test(rest)) throw Error('请用逗号分隔步骤，用分号分隔触发器')
  }
  return steps
}

function clausesOf(instruction: string) {
  if (!instruction.trim() || instruction.length > 600) throw Error('请填写 1 至 600 字的交互要求')
  const parts = ['']
  // 只规范指令本身的全角编号和分隔符，不改写提示原文。
  for (const [i, part] of instruction.split(/(「[^」]*」|“[^”]*”|"[^"]*")/).entries()) {
    if (i % 2) parts[parts.length - 1] += part
    else {
      const [first, ...next] = part.normalize('NFKC').split(/[;\n。]+/)
      parts[parts.length - 1] += first
      parts.push(...next)
    }
  }
  const clauses = parts.map((part) => part.trim()).filter(Boolean)
  if (!clauses.length) throw Error('请指定触发器和步骤')
  return clauses
}

// 校验规则与交互步骤共用输入框，但不进入提案 JSON 或远端请求。
export function splitValidation(input: string) {
  const rules: string[] = []
  const actions: string[] = []
  for (const clause of clausesOf(input)) {
    const prefix = clause.match(/^(?:表单\s*)?(T\d+)?\s*:?\s*(?=(?:第\s*\d+\s*个?字段|字段\s*\d+))/i)
    if (!prefix) {
      actions.push(clause)
      continue
    }
    const key = prefix[1]?.toUpperCase() ?? ''
    let tail = clause.slice(prefix[0].length)
    while (tail) {
      const rule = tail.match(/^(?:第\s*\d+\s*个?字段|字段\s*\d+)[^,]*/)
      if (!rule) break
      rules.push((key + ' ' + rule[0]).trim())
      tail = tail.slice(rule[0].length).replace(/^,\s*/, '')
    }
    if (tail) actions.push((key + ' ' + tail).trim())
  }
  return { rules: rules.join('；'), actions: actions.join('；') }
}

type Rule = Partial<Pick<FormField, 'kind' | 'required'>>
export type ValidationDraft = Map<string, Map<number, Rule>>

export function validationDraft(targets: FlowTargets, input: string, base?: ValidationDraft) {
  const groups: ValidationDraft = new Map()
  if (!input.trim()) return base ?? groups
  for (const clause of clausesOf(input)) {
    const match = clause.replace(/\s/g, '').match(/^(?:表单)?(T\d+)?:?(?:第([1-8])个?字段|字段([1-8]))(?:设为|改为|改成|设置为|校验)?(邮件格式|邮箱格式|邮箱|邮件|单行文本|多行文本)?(?:且|并)?(选填|非必填|取消必填|必填)?$/i)
    if (!match || !(match[4] || match[5])) throw Error('请按“表单 T1 字段 1 必填”指定字段与校验方式')
    const key = match[1]?.toUpperCase() ?? (targets.triggers.length === 1 ? targets.triggers[0].key : '')
    const index = Number(match[2] ?? match[3])
    const fields = groups.get(key) ?? new Map<number, Rule>()
    const rule = fields.get(index) ?? {}
    if ((match[4] && rule.kind) || (match[5] && rule.required !== undefined)) throw Error('同一字段的校验要求重复')
    if (match[4]) rule.kind = match[4] === '单行文本' ? 'text' : match[4] === '多行文本' ? 'textarea' : 'email'
    if (match[5]) rule.required = match[5] === '必填'
    fields.set(index, rule)
    groups.set(key, fields)
  }
  // 同一轮不接受矛盾要求；跨轮只覆盖本次点名的字段和校验属性。
  for (const [key, prior] of base ?? []) {
    const fields = groups.get(key) ?? new Map<number, Rule>()
    for (const [index, rule] of prior) fields.set(index, { ...rule, ...fields.get(index) })
    groups.set(key, fields)
  }
  return groups
}

export function validationRows(targets: FlowTargets, draft: ValidationDraft) {
  return [...draft].flatMap(([key, rules]) => reviewValidation(targets, key, rules))
}

function revise(steps: Step[], text: string) {
  const insert = text.match(/^第\s*(\d+)\s*步(前|后)\s*(?:插入|增加|追加)\s*/)
  if (insert) {
    const index = Number(insert[1]) - 1
    if (!steps[index]) throw Error('步骤编号不在上一版范围内')
    const next = steps.slice()
    next.splice(index + Number(insert[2] === '后'), 0, ...sequence(text.slice(insert[0].length)))
    return next
  }
  const edit = text.match(/^(?:把|将)?第\s*(\d+)\s*步\s*(?:改为|改成|换成|替换为)\s*/)
  const remove = text.match(/^(?:移除|删除|撤销)第\s*(\d+)\s*步$/)
  if (!edit && !remove) {
    if (/^追加/.test(text)) return [...steps, ...sequence(text.slice(2).trim())]
    return sequence(text)
  }
  const index = Number((edit ?? remove)![1]) - 1
  if (!steps[index]) throw Error('步骤编号不在上一版范围内')
  const next = steps.slice()
  const replacement = edit ? sequence(text.slice(edit[0].length)) : []
  next.splice(index, 1, ...replacement)
  if (!next.length) throw Error('每个触发器至少保留一步')
  return next
}

export function preciseFlow(targets: FlowTargets, instruction: string, base?: string) {
  const clauses = clausesOf(instruction)
  if (invalidSelectionRef(instruction, [...targets.triggers, ...targets.sections, ...targets.pages]))
    throw Error('编号不在本次范围内')
  const flows = new Map<string, Step[]>()
  if (base !== undefined) {
    readFlow(base, targets)
    const original: SelectionFlow[] = JSON.parse(base).flows
    for (const item of original) flows.set(item.key, item.steps)
  }
  const mentioned = new Set<string>()
  for (const clause of clauses) {
    const prefix = clause.match(/^(?:(点击|单击|提交)\s*)?(?:按钮|表单)?\s*(T\d+)?\s*(?:校验通过并提交成功|校验通过|提交成功|提交|点击|成功)?(?:后|时)?\s*[:,]?\s*/i)!
    const key = prefix[2]?.toUpperCase() ?? (targets.triggers.length === 1 ? targets.triggers[0].key :
      base && flows.size === 1 ? [...flows.keys()][0] : '')
    const trigger = targets.triggers.find((t) => t.key === key)
    if (!trigger) throw Error('请用 T 编号指定一个触发器')
    if ((trigger.kind === 'button' && /提交|表单|校验|成功/.test(prefix[0])) ||
        (trigger.kind === 'form' && /点击|单击|按钮/.test(prefix[0])))
      throw Error(key + ' 的类型与触发方式不一致')
    if (mentioned.has(key)) throw Error('同一触发器请用逗号连接多步动作')
    mentioned.add(key)
    const text = clause.slice(prefix[0].length).trim()
    const prior = flows.get(key)
    flows.set(key, prior ? revise(prior, text) : sequence(text))
  }
  const raw = JSON.stringify({ flows: Array.from(flows, ([key, steps]) => ({ key, steps })) })
  // 与导入提案复用同一套触发器、目标类型和提示内容校验。
  readFlow(raw, targets)
  return raw
}
