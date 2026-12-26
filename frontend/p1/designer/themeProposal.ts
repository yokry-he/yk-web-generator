import { checkBlueprintText } from '../blueprintText'
import { validToken } from './designSystem'
import { applyCommand } from './engine'
import type { Command, DesignDoc, StyleToken, TokenRef } from './model'
import { themeGroups, themeTargets, usageGroup, type ThemeGroup, type ThemeTarget } from './themeProposalTargets'
import { displayValue } from './tokenThemes'

export const themePresets = {
  spring: {
    label: '青瓷', ink: '#183c39', paper: '#eef8f4', accent: '#096a59', inverse: '#ffffff', line: '#b3d9cf',
    buttonRadius: 18, buttonPadding: 14, buttonWeight: 600,
    fontFamily: 'sans', fontSize: 17, heading: 34, radius: 12, gap: 16, padding: 22, margin: 14, weight: 600, lineHeight: 1.65,
  },
  print: {
    label: '书卷', ink: '#422b25', paper: '#fff7ee', accent: '#9b3729', inverse: '#fff9f5', line: '#e1c4ae',
    buttonRadius: 4, buttonPadding: 16, buttonWeight: 500,
    fontFamily: 'serif', fontSize: 18, heading: 36, radius: 4, gap: 22, padding: 28, margin: 18, weight: 500, lineHeight: 1.8,
  },
  cobalt: {
    label: '钴蓝', ink: '#182545', paper: '#f1f5ff', accent: '#244ac7', inverse: '#ffffff', line: '#c4cfeb',
    buttonRadius: 6, buttonPadding: 10, buttonWeight: 700,
    fontFamily: 'sans', fontSize: 16, heading: 32, radius: 6, gap: 12, padding: 16, margin: 10, weight: 700, lineHeight: 1.5,
  },
} as const
export type ThemePreset = keyof typeof themePresets
export type ThemeMix = Record<ThemeGroup, ThemePreset | 'project' | 'keep'>

export function themeMix(key: ThemePreset): ThemeMix {
  return { color: key, type: key, space: key, component: key }
}

// 只统计实际使用且通过令牌校验的桌面值。按引用次数取同用途常用值，不猜测继承样式。
function sampleTargets(targets: ThemeTarget[]) {
  const counts = new Map<ThemeTarget['role'], Map<string | number, number>>()
  const entries = targets.map((target) => {
    const { role, existing, uses, kind } = target
    const samples = new Set<string | number>()
    const scores = counts.get(role) ?? new Map<string | number, number>()
    for (const { node, field } of uses) {
      const value = existing ? existing.value : node.style[field]
      if (value === undefined || !validToken(kind, value)) continue
      samples.add(value)
      scores.set(value, (scores.get(value) ?? 0) + 1)
    }
    counts.set(role, scores)
    return { target, group: usageGroup(uses[0]), samples: [...samples].slice(0, 3), distinct: samples.size }
  })
  const typical = new Map([...counts].map(([role, scores]) =>
    [role, [...scores].sort((a, b) => b[1] - a[1])[0]?.[0]] as const))
  return entries.map((item) => ({
    ...item, project: item.target.role === 'mixed' ? undefined : typical.get(item.target.role),
  }))
}

export function themeInstructionError(text: string) {
  if (text.length > 600) return '换肤要求最多 600 字符'
  try {
    checkBlueprintText(text.replace(/\r?\n/g, ''))
    return ''
  } catch {
    return '请只填写设计要求，不要包含链接、代码、联系方式或密钥。'
  }
}

function tokenWithValue(target: ThemeTarget, value: unknown, id: string): StyleToken {
  const { kind, name } = target
  if (validToken(kind, value)) {
    if (kind === 'color' || kind === 'fontFamily') {
      if (typeof value === 'string') return { id, kind, name, value }
    } else if (typeof value === 'number') return { id, kind, name, value }
  }
  throw Error(target.key + ' 的令牌值与类型或范围不符')
}

function readTokens(raw: string, targets: ThemeTarget[]) {
  if (typeof raw !== 'string' || raw.length > 48000) throw Error('主题提案过长或格式有误')
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    throw Error('请提供包含 tokens 列表的 JSON 对象')
  }
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 1 ||
      !('tokens' in input) || !Array.isArray(input.tokens) || input.tokens.length > 64)
    throw Error('提案只接受 tokens 列表，最多 64 项')
  const values = new Map<string, unknown>()
  for (const entry of input.tokens) {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).length !== 2 ||
        typeof entry.key !== 'string' || !Object.hasOwn(entry, 'value'))
      throw Error('每项只能包含 key 和 value')
    if (values.has(entry.key) || !targets.some((item) => item.key === entry.key))
      throw Error('提案包含重复或范围外的令牌')
    values.set(entry.key, entry.value)
  }
  // 白名单里的键和值都不含冒号，额外分隔符表示解析时覆盖了重复字段。
  if (raw.split(':').length !== 2 + values.size * 2) throw Error('提案含重复字段')
  return values
}

function describe(target: ThemeTarget) {
  if (target.existing) return displayValue(target.existing)
  const distinct = new Set(target.uses.map(({ node, field }) => node.style[field]))
  if (distinct.size !== 1) return distinct.size + ' 种原样式'
  const [value] = distinct
  return validToken(target.kind, value) ? displayValue(tokenWithValue(target, value, '')) : '默认或继承'
}

function prepare(doc: DesignDoc, pageId: string, changes: { target: ThemeTarget; token: StyleToken }[]) {
  const tokens = [...(doc.styleTokens ?? [])]
  const patches = new Map<string, TokenRef[]>()
  const pages = new Map<string, Set<string>>()
  let count = 0
  for (const { target, token } of changes) {
    if (target.existing) tokens[tokens.indexOf(target.existing)] = token
    else tokens.push(token)
    for (const { pageId, node, field } of target.uses) {
      const layers = pages.get(pageId) ?? new Set<string>()
      layers.add(node.id)
      pages.set(pageId, layers)
      count++
      if (target.existing) continue
      // 同一层的多项新增绑定合为一个 patch；解绑后仍能恢复原桌面值。
      const refs = patches.get(node.id) ?? [...(node.tokenRefs ?? [])]
      refs.push({ field, tokenId: token.id })
      patches.set(node.id, refs)
    }
  }
  if (tokens.length > 64) throw Error('项目最多 64 个令牌，请减少新增项')
  if (patches.size >= 1000) throw Error('单次最多绑定 999 个图层，请减少选择')
  const update: Command = { type: 'styleTokens', styleTokens: tokens }
  const commands: Command[] = [update]
  for (const [id, tokenRefs] of patches) commands.push({ type: 'patch', id, patch: { tokenRefs } })
  const command: Command = patches.size ? { type: 'batch', commands } : update
  const draft = applyCommand(doc, pageId, command)
  return { command, draft, count, pages, added: changes.filter(({ target }) => !target.existing).length }
}

// 每次打开独立采集；外部只获得匿名候选表和勾选键，不接收图层 ID、绑定字段或写入命令。
export function themeSession(doc: DesignDoc, bindingPageId?: string) {
  const snapshot = JSON.stringify(doc)
  const { targets, skipped, protectedCount, capacity } = themeTargets(doc, bindingPageId)
  const samples = sampleTargets(targets)
  // 真实名称仅用于本机核对，不并入发送给模型的候选表。
  const inventory = samples.map(({ target, samples, distinct }) => ({
    key: target.key, name: target.name, bound: !!target.existing, count: target.uses.length,
    colors: target.kind === 'color' ? samples.map(String) : [],
    values: samples.map((value) => displayValue(tokenWithValue(target, value, ''))).join('、') || '默认或继承',
    total: distinct > samples.length ? distinct : undefined,
  }))
  const groups = themeGroups.map(({ key, label }) => {
    const items = samples.filter((item) => item.group === key)
    return {
      key, label, count: items.length, bound: items.filter((item) => item.target.existing).length,
      sampled: items.filter((item) => item.project !== undefined).length,
    }
  })
  function compose(mix: ThemeMix) {
    const candidates = samples.flatMap(({ target, group, samples, distinct, project }) => {
      const source = mix[group]
      if (source === 'keep' || (source === 'project' && project === undefined)) return []
      const { key, role, kind, existing, uses } = target
      const suggested = source === 'project' ? project
        : role === 'mixed' || role === 'spacing' || role === 'color' ? undefined : themePresets[source][role]
      return [{
        key, group, role, kind, count: uses.length, current: existing?.value, suggested,
        samples: existing ? undefined : samples, distinct: existing ? undefined : distinct,
      }]
    })
    const keys = candidates.map(({ key }) => key)
    const enabled = targets.filter((target) => keys.includes(target.key))
    const constraint = {
      type: 'object', required: ['tokens'], additionalProperties: false,
      properties: {
        tokens: {
          type: 'array', maxItems: Math.min(64, keys.length),
          items: {
            type: 'object', required: ['key', 'value'], additionalProperties: false,
            properties: {
              key: { type: 'string', enum: keys },
              value: { anyOf: [{ type: 'string' }, { type: 'number' }] },
            },
          },
        },
      },
    }
    const sources = groups.filter(({ count }) => count).map(({ label, key }) => {
      const choice = mix[key]
      return label + '：' + (choice === 'project' ? '项目常用值' : choice === 'keep' ? '保留' : themePresets[choice].label)
    }).join('，')
    function request(instruction: string) {
      if (!keys.length || themeInstructionError(instruction)) return ''
      return [
        '为全站设计协调、清晰的主题。仅返回 JSON 对象 {"tokens":[{"key":"候选编号","value":"#146752"}]}。',
        '只用下表的 key，每项一次，最多 64 项。没有 current 的为新增项，最多新增 ' + capacity + ' 项。禁止代码、链接和额外字段。',
        'ink 与 paper、inverse 与 accent 要有足够对比度。保留标题层次。color 用 #RRGGBB，fontFamily 用 sans/serif/mono/kai/fangsong。',
        '数值不带单位：fontSize 10–128，radius 和 spacing 0–200，margin 整数 0–320，weight 400/500/600/700，lineHeight 1–3。',
        '视觉设计系统：' + sources + '。仅调整候选字段，保留未列出的规范。组件包括按钮和卡片的可用样式。',
        'current 是已绑定令牌值，samples 是未绑定桌面样式样本，distinct 是有效值种数。以 suggested 为基准，按要求调整；混合用途谨慎修改。',
        '设计要求：' + (instruction.trim() || '简洁易读，协调配色、文字、间距与圆角'),
        '候选表：' + JSON.stringify(candidates),
      ].join('\n')
    }
    function draft() {
      const tokens = []
      let remaining = capacity
      for (const { key, current, suggested } of candidates) {
        if (suggested === undefined || suggested === current) continue
        if (current === undefined && remaining === 0) continue
        if (current === undefined) remaining--
        tokens.push({ key, value: suggested })
      }
      return JSON.stringify({ tokens })
    }
    return { request, constraint, draft, size: keys.length, review: (raw: string) => review(raw, enabled) }
  }
  function review(raw: string, enabled: ThemeTarget[]) {
    const values = readTokens(raw, enabled)
    const changes = targets.flatMap((target) => {
      if (!values.has(target.key)) return []
      const { existing, key } = target
      let id = existing?.id ?? 'theme-' + key
      for (let i = 2; !existing && doc.styleTokens?.some((item) => item.id === id); i++)
        id = 'theme-' + key + '-' + i
      const token = tokenWithValue(target, values.get(key), id)
      if (existing && String(existing.value).toLowerCase() === String(token.value).toLowerCase()) return []
      return [{ target, token }]
    })
    if (!changes.length) throw Error('没有可应用的令牌变化，请调整方案')
    const rows = changes.map(({ target, token }) => ({
      group: usageGroup(target.uses[0]),
      key: target.key, name: token.name, added: !target.existing, count: target.uses.length,
      before: describe(target), after: displayValue(token), color: token.kind === 'color' ? token.value : undefined,
      pageCount: new Set(target.uses.map((use) => use.pageId)).size, mixed: target.role === 'mixed',
    }))
    function plan(current: DesignDoc, keys: readonly string[]) {
      if (current !== doc || JSON.stringify(current) !== snapshot) throw Error('设计已变化，请重新生成换肤提案')
      const selected = changes.filter(({ target }) => keys.includes(target.key))
      if (!keys.length || keys.length !== selected.length) throw Error('请选择本次提案中不重复的改动')
      return prepare(doc, bindingPageId ?? doc.pages[0].id, selected)
    }
    // 续改只使用编号和值，排除图层信息、项目自定义名称以及未校验的原始回复。
    const json = JSON.stringify({ tokens: changes.map(({ target, token }) => ({ key: target.key, value: token.value })) })
    return { rows, plan, json }
  }
  const preset = (key: ThemePreset) => compose(themeMix(key)).draft()
  return { ...compose(themeMix('spring')), compose, groups, inventory, preset, skipped, protectedCount, capacity }
}
