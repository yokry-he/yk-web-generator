import { diagnoseFlow, flowSections } from './flowDiagnostics'
import { applyCommand } from './engine'
import type { Command, DesignDoc, DesignNode, DesignPage, FlowStep, NodePatch } from './model'

const limit = 12
const actions: Record<FlowStep['action'], string> = {
  show: '显示',
  hide: '隐藏',
  toggle: '切换显隐',
  scroll: '滚动到',
  navigate: '跳转到',
  notice: '提示',
}
const sectionKey = { type: 'string', pattern: '^S[1-9][0-9]{0,2}$' }
const conditionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['section', 'state'],
  properties: { section: sectionKey, state: { type: 'string', enum: ['visible', 'hidden'] } },
}

export const flowSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['flows'],
  properties: {
    flows: {
      type: 'array',
      maxItems: limit,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'steps'],
        properties: {
          key: { type: 'string', enum: Array.from({ length: limit }, (_, i) => 'T' + (i + 1)) },
          steps: {
            type: 'array',
            minItems: 1,
            maxItems: 8,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['action', 'target'],
              properties: {
                action: { type: 'string', enum: Object.keys(actions) },
                target: { type: 'string', minLength: 1, maxLength: 120 },
                condition: conditionSchema,
              },
            },
          },
        },
      },
    },
  },
}

type Target = { key: string; label: string; id: string }
type Trigger = Target & { kind: 'button' | 'form' }
export interface FlowTargets {
  triggers: Trigger[]
  sections: (Target & { hidden: boolean })[]
  pages: (Target & { current: boolean })[]
  truncated: boolean
}
type DraftStep = Pick<FlowStep, 'action' | 'target'> & {
  condition?: { section: string; state: 'visible' | 'hidden' }
}
export interface FlowRow {
  key: string
  label: string
  before: string
  after: string
  replaces: boolean
  warnings: readonly string[]
}
export type FlowPreset = 'reveal' | 'toggle' | 'navigate' | 'notice'

// 原链接、表单和补丁仅在本次审阅有效。冻结展示行使 Vue 不会代理行身份，也不能改掉替换标记。
interface Scope {
  doc: DesignDoc
  page: DesignPage
  selection: string[]
  nodes: Map<string, DesignNode>
  snapshot: string
  reviewed: WeakMap<FlowRow, Command>
  privateTerms?: Set<string>
}
const scopes = new WeakMap<FlowTargets, Scope>()

export function flowTargets(doc: DesignDoc, page: DesignPage, selection: readonly string[]): FlowTargets {
  const result: FlowTargets = { triggers: [], sections: [], pages: [], truncated: false }
  if (!selection.length || !doc.pages.includes(page)) return result
  const wanted = new Set(selection)
  const { triggers, sections } = result
  const selectedNodes = new Map<string, DesignNode>()
  function visit(nodes: DesignNode[], inside: boolean) {
    for (const node of nodes) {
      const { id, kind, hidden } = node
      if (node.locked || node.reusable || node.sourceId || kind === 'instance') continue
      const selected = inside || wanted.has(id)
      const name = node.name?.trim() || node.text.trim()
      if (kind === 'section') {
        // 允许显示初始隐藏的容器自身，但不能把其后代当成可操作的入口或独立目标。
        const key = 'S' + (sections.length + 1)
        const label = key + ' · ' + (name || '容器') + (hidden ? '（初始隐藏）' : '')
        sections.push({ key, id, label, hidden: !!hidden })
        if (!hidden) visit(node.children, selected)
      } else if (selected && !hidden && (kind === 'button' || kind === 'form')) {
        if (triggers.length === limit) {
          result.truncated = true
          continue
        }
        const key = 'T' + (triggers.length + 1)
        const label = key + ' · ' + (kind === 'button' ? '按钮' : '表单') + (name ? ' · ' + name : '')
        triggers.push({ key, id, kind, label })
        selectedNodes.set(key, node)
      }
    }
  }
  visit(page.nodes, false)
  if (!triggers.length) return { ...result, sections: [] }
  result.pages = doc.pages.map(({ id, name }, i) => {
    const key = 'P' + (i + 1)
    const current = id === page.id
    return { key, id, label: key + ' · ' + name + (current ? '（当前页）' : ''), current }
  })
  for (const list of [triggers, sections, result.pages]) {
    list.forEach(Object.freeze)
    Object.freeze(list)
  }
  const snapshot = JSON.stringify([
    result,
    [...selectedNodes.values()].map((n) => [n.href, n.toggleTarget, n.steps, n.form, n.text]),
  ])
  scopes.set(result, {
    doc,
    page,
    selection: [...wanted],
    nodes: selectedNodes,
    snapshot,
    reviewed: new WeakMap(),
  })
  return Object.freeze(result)
}

const unsafeText =
  /[<>{}\\\p{Cc}\p{Cf}\uD800-\uDFFF]|(?:https?|ftp|javascript|vbscript|data|file|mailto|tel|blob):|\/\/|www\.|@|[a-z0-9-]+\.[a-z]{2,}\b|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:alert|eval|fetch|prompt|confirm)\s*\(/iu
const contact =
  /(?:\d[ ()+.-]*){7,}|(?:微信|电话|手机|邮箱|地址|密码|密钥|口令|令牌|QQ|token|password|api[_ -]?key)\s*[:=]|(?:sk|ghp)[_-][a-z0-9_-]{8,}/iu

function sensitive(text: string) {
  const normalized = text.normalize('NFKC')
  return unsafeText.test(normalized) || contact.test(normalized)
}

// 仅在首次检查自由输入时收集，避免为离线预设或每次勾选扫描数据集。不要复制素材的二进制内容。
function privateTerms(doc: DesignDoc) {
  const terms = new Set<string>()
  function add(...values: (string | undefined)[]) {
    for (const value of values) {
      if (!value || value.length > 1200 || value === '#') continue
      const term = value.normalize('NFKC').trim().toLowerCase()
      if (term) terms.add(term)
    }
  }
  function visit(node: DesignNode) {
    add(
      node.id,
      node.name,
      node.text,
      node.href,
      node.asset,
      node.sourceId,
      node.customText,
      node.form?.records?.name,
      node.form?.submit,
      node.form?.success,
      node.style.backgroundImage,
      node.tablet?.backgroundImage,
      node.mobile?.backgroundImage,
    )
    node.form?.fields.forEach((field) => add(field.id, field.label))
    node.steps?.forEach((step) => add(step.target, step.condition?.sectionId))
    node.widget?.items.forEach((item) => add(item.label, item.value, item.asset))
    node.textOverrides?.forEach((item) => add(item.id, item.text))
    node.children.forEach(visit)
  }
  for (const page of doc.pages) {
    add(page.id, page.name)
    page.nodes.forEach(visit)
  }
  doc.media?.forEach((item) => add(item.id, item.name))
  doc.variables?.forEach((item) => add(item.key, item.value))
  doc.styleTokens?.forEach((item) => add(item.id, item.name))
  return terms
}

export function validFlowInstruction(targets: FlowTargets, instruction: string): boolean {
  const scope = scopes.get(targets)
  if (
    !scope ||
    typeof instruction !== 'string' ||
    instruction.length > 1200 ||
    !instruction.trim() ||
    [...instruction].length > 600
  )
    return false
  const text = instruction.normalize('NFKC').replace(/\r?\n/g, ' ').toLowerCase()
  if (
    sensitive(text) ||
    /电话|微信|手机号|邮箱|联系方式|身份证|密码|密钥|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/u.test(text)
  )
    return false
  scope.privateTerms ??= privateTerms(scope.doc)
  const words = new Set(text.match(/[a-z0-9_]+/g))
  for (const term of scope.privateTerms) {
    // 短标识按完整单词匹配，避免将匿名编号中的字母或数字误判为内部 ID。
    if (/^[a-z0-9_]+$/.test(term) ? words.has(term) : text.includes(term)) return false
  }
  return true
}

export function flowRequest(targets: FlowTargets, instruction: string): string {
  // 不序列化图层、名称、表单或旧编排。匿名编号供用户在要求中指定，提示词中也不回传敏感输入。
  const { triggers, sections, pages } = targets
  const text = validFlowInstruction(targets, instruction) ? instruction.trim() : ''
  return [
    '为所选按钮点击或表单提交成功编排交互。只返回 JSON，例如 {"flows":[{"key":"T1","steps":[{"action":"show","target":"S1","condition":{"section":"S1","state":"hidden"}}]}]}。',
    '只使用下列编号，每个触发器最多出现一次，每条 1 至 8 步，按顺序执行。show、hide、toggle、scroll 的 target 是容器编号，navigate 是页面编号，跳转即结束。notice 是 1 至 120 字的纯文字，禁止链接、代码、标签、变量和联系方式。',
    '每步可选 condition，仅含 section 容器编号和 state（visible 或 hidden），按当时状态判断。禁止其他字段。',
    '触发器：' + JSON.stringify(triggers.map(({ key, kind }) => ({ key, kind }))),
    '容器：' + JSON.stringify(sections.map(({ key }) => key)),
    '初始隐藏：' + JSON.stringify(sections.filter((s) => s.hidden).map((s) => s.key)),
    '页面：' +
      JSON.stringify(pages.map(({ key }) => key)) +
      '，当前页：' +
      (pages.find((p) => p.current)?.key ?? ''),
    '编排要求：' + text,
  ].join('\n')
}

// 离线草稿与手动导入走同一 readFlow 校验，错误由审阅入口统一反馈。
export function draftFlow(targets: FlowTargets, preset: FlowPreset, targetKey: string, message: string): string {
  const steps: DraftStep[] =
    preset === 'reveal'
      ? [
          { action: 'show', target: targetKey, condition: { section: targetKey, state: 'hidden' } },
          { action: 'scroll', target: targetKey },
        ]
      : [{ action: preset, target: preset === 'notice' ? message.trim() : targetKey }]
  return JSON.stringify({ flows: targets.triggers.map(({ key }) => ({ key, steps })) })
}

function fields(value: unknown, allowed: string[]): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !allowed.includes(k))
  )
    throw Error('交互提案格式不正确或含有未知字段')
}

function resolve(targets: Target[], key: unknown) {
  const target = targets.find((item) => item.key === key)
  if (!target) throw Error('请使用本次提案中的容器或页面编号')
  return target.id
}

function parseStep(value: unknown, targets: FlowTargets): FlowStep {
  fields(value, ['action', 'target', 'condition'])
  const { action, target, condition } = value
  if (typeof action !== 'string' || !Object.hasOwn(actions, action) || typeof target !== 'string')
    throw Error('交互动作或目标无效')
  const step: FlowStep = { action: action as FlowStep['action'], target }
  if (action === 'notice') {
    if (!target.trim() || [...target].length > 120 || sensitive(target))
      throw Error('提示应为 1 至 120 字的纯文字，不能包含链接、代码或联系方式')
  } else step.target = resolve(action === 'navigate' ? targets.pages : targets.sections, target)
  if (condition !== undefined) {
    fields(condition, ['section', 'state'])
    const { section, state } = condition
    if (state !== 'visible' && state !== 'hidden') throw Error('条件仅支持可见或隐藏')
    step.condition = { sectionId: resolve(targets.sections, section), state }
  }
  return step
}

function describe(steps: FlowStep[], targets: FlowTargets) {
  const section = (id: string) => targets.sections.find((s) => s.id === id)?.label ?? '原容器'
  const page = (id: string) => targets.pages.find((p) => p.id === id)?.label ?? '原页面'
  return steps
    .map(({ action, target, condition }) => {
      const when = condition
        ? '若' + section(condition.sectionId) + (condition.state === 'hidden' ? '隐藏，' : '可见，')
        : ''
      const label =
        action === 'notice' ? '「' + target + '」' : action === 'navigate' ? page(target) : section(target)
      return when + actions[action] + ' ' + label
    })
    .join(' → ')
}

function original(trigger: DesignNode, targets: FlowTargets) {
  const { steps, href, toggleTarget, kind } = trigger
  if (steps?.length) return (kind === 'form' ? '提交成功后：' : '') + describe(steps, targets)
  const prior: string[] = []
  if (toggleTarget) prior.push(describe([{ action: 'toggle', target: toggleTarget }], targets))
  if (href && href !== '#') {
    const page = targets.pages.find((p) => '#' + p.id === href)
    prior.push(page ? '页面链接：' + page.label : '原有链接')
  }
  return prior.join('、')
}

export function readFlow(raw: string, targets: FlowTargets): FlowRow[] {
  const scope = scopes.get(targets)
  if (!scope) throw Error('请先选择可编排的按钮、表单或其容器')
  if (typeof raw !== 'string' || raw.length > 48000) throw Error('交互提案内容过长或格式有误')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw Error('请提供包含 flows 列表的 JSON 对象')
  }
  fields(parsed, ['flows'])
  const { flows } = parsed
  if (!Array.isArray(flows) || flows.length > Math.min(limit, targets.triggers.length))
    throw Error('交互提案的触发器数量有误')
  const seen = new Set<string>()
  const sections = flowSections(scope.page.nodes)
  return flows.flatMap((flow) => {
    fields(flow, ['key', 'steps'])
    const { key, steps } = flow
    const target = targets.triggers.find((t) => t.key === key)
    if (!target || typeof key !== 'string' || seen.has(key)) throw Error('触发器编号重复或超出选区')
    const trigger = scope.nodes.get(key)!
    seen.add(key)
    if (!Array.isArray(steps) || !steps.length || steps.length > 8) throw Error('每个交互应包含 1 至 8 步')
    const native = steps.map((step) => parseStep(step, targets))
    if (
      trigger.steps?.length === native.length &&
      trigger.steps.every((step, i) => {
        const other = native[i]
        return (
          step.action === other.action &&
          step.target === other.target &&
          step.condition?.sectionId === other.condition?.sectionId &&
          step.condition?.state === other.condition?.state
        )
      })
    )
      return []

    const prior = original(trigger, targets)
    const warnings = diagnoseFlow(native, sections).flatMap((issue, i) =>
      issue ? ['第 ' + (i + 1) + ' 步：' + issue.title + '。' + issue.reason] : [],
    )
    const row = Object.freeze({
      warnings: Object.freeze(warnings),
      key,
      label: target.label,
      replaces: !!prior,
      before: prior || '未编排',
      after: describe(native, targets),
    })
    // 表单成功跳转也属于 steps。只覆盖冲突字段，不复制或改写表单及收件配置。
    const patch: NodePatch = { steps: native }
    if (trigger.href && trigger.href !== '#') patch.href = ''
    if (trigger.toggleTarget) patch.toggleTarget = ''
    scope.reviewed.set(row, { type: 'patch', id: target.id, patch })
    return [row]
  })
}

export function prepareFlow(doc: DesignDoc, page: DesignPage, targets: FlowTargets, rows: readonly FlowRow[]) {
  if (!rows.length || rows.length > limit) throw Error('请先选择需要应用的交互')
  const scope = scopes.get(targets)
  if (
    !scope ||
    doc !== scope.doc ||
    page !== scope.page ||
    scopes.get(flowTargets(doc, page, scope.selection))?.snapshot !== scope.snapshot
  )
    throw Error('图层或交互已变化，请重新生成提案')
  const seen = new Set<string>()
  const commands = rows.map((row) => {
    const patch = scope.reviewed.get(row)
    if (!patch || seen.has(row.key)) throw Error('交互提案重复或已变化，请重新审阅')
    seen.add(row.key)
    return structuredClone(patch)
  })
  const command: Command = { type: 'batch', commands }
  const draft = applyCommand(doc, page.id, command)
  if (draft === doc) throw Error('提案未改变原有交互')
  return { command, draft }
}
