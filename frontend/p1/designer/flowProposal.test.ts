import { describe, expect, it } from 'vitest'
import { applyCommand, createHistory, makeNode } from './engine'
import {
  draftFlow,
  prepareFlow,
  flowRequest,
  flowSchema,
  flowTargets,
  readFlow,
  validFlowInstruction,
} from './flowProposal'
import { runFlow } from './flowRuntime'
import type { DesignDoc, DesignNode, FlowStep } from './model'

function fixture() {
  const button = { ...makeNode('button'), text: '查看详情', href: 'https://private.example.org' }
  const form = makeNode('form')
  form.form!.records = { name: '内部名单', access: 'owner', workflow: 'review' }
  form.steps = [{ action: 'navigate', target: 'private-page' }]
  const group = { ...makeNode('section'), text: '入口区', children: [button, form] }
  const hidden = {
    ...makeNode('section'),
    text: '详情区',
    hidden: true,
    children: [makeNode('button'), makeNode('section')],
  }
  const page = { id: 'current-page', name: '内部首页', nodes: [group, hidden, makeNode('button')] }
  const doc: DesignDoc = {
    schemaVersion: 2,
    pages: [page, { id: 'private-page', name: '完成页', nodes: [makeNode('section')] }],
  }
  const targets = flowTargets(doc, page, [group.id, button.id])
  return { doc, page, group, button, form, hidden, targets }
}

const json = (...steps: unknown[]) => JSON.stringify({ flows: [{ key: 'T1', steps }] })
const notice: FlowStep = { action: 'notice', target: '已完成' }
const condition = { section: 'S2', state: 'hidden' }

describe('交互提案范围与隐私', () => {
  it('应用前与手动编排共用诊断，指出被跳转截断的步骤', () => {
    const { targets } = fixture()
    const [row] = readFlow(json({ action: 'navigate', target: 'P2' }, notice), targets)
    expect(row.warnings).toHaveLength(1)
    expect(row.warnings[0]).toContain('第 2 步：跳转后不执行')
  })
  it('仅按画布顺序列出所选触发器，初始隐藏容器可被显示，但不可穿透祖先或组件', () => {
    const { doc, page, group, button, hidden, targets } = fixture()
    expect(targets.triggers.map((t) => t.key)).toEqual(['T1', 'T2'])
    expect(targets.sections.map((s) => s.key)).toEqual(['S1', 'S2'])
    expect(targets.pages.map((p) => p.key)).toEqual(['P1', 'P2'])
    expect(flowTargets(doc, page, [button.id]).triggers).toHaveLength(1)
    expect(flowTargets(doc, page, [hidden.id, hidden.children[0].id]).triggers).toEqual([])
    expect(flowTargets(doc, page, []).triggers).toEqual([])
    expect(() => readFlow(json(notice), flowTargets(doc, page, []))).toThrow()
    const instance: DesignNode = { ...makeNode('text'), kind: 'instance', sourceId: group.id }
    const other = makeNode('button')
    page.nodes.push(instance, other)
    for (const prop of ['locked', 'hidden', 'reusable'] as const) {
      page.nodes[0] = { ...group, [prop]: true }
      const scoped = flowTargets(doc, page, [button.id, group.id, instance.id, other.id])
      expect(scoped.triggers.map((t) => t.id)).toEqual([other.id])
      expect(scoped.sections.map((s) => s.id)).toEqual(prop === 'hidden' ? [group.id, hidden.id] : [hidden.id])
    }
  })

  it('模型请求仅列匿名编号和必要状态，不带原文、表单、链接、内部 ID 或联系方式', () => {
    const { doc, page, button, form, hidden } = fixture()
    hidden.name = '联系 13812345678'
    button.text = '顾客邮箱 sales@example.com'
    form.steps!.unshift({ action: 'notice', target: '私人提示' })
    const targets = flowTargets(doc, page, [button.id, form.id])
    const prompt = flowRequest(targets, 'T1 显示 S2，T2 跳转 P2')
    expect(prompt).toContain('T1 显示 S2，T2 跳转 P2')
    for (const value of [
      page.id,
      page.name,
      button.id,
      button.href,
      hidden.id,
      form.id,
      'private-page',
      '完成页',
      '顾客邮箱',
      'sales@example.com',
      '13812345678',
      '内部名单',
      '私人提示',
      form.form!.success,
    ])
      expect(prompt).not.toContain(value)
    const unsafe = flowRequest(targets, '发到 a@test.com 或 13812345678 https://a.com/' + button.id)
    expect(unsafe).not.toMatch(/test\.com|13812345678|https:/)
    expect(unsafe).not.toContain(button.id)
  })

  it('有效要求最多 600 个码点，空白、联系方式、链接、密钥与内部编号不会进入请求', () => {
    const { targets, button } = fixture()
    for (const text of ['T1 点击后\n显示 S2', '𠀀'.repeat(600)]) {
      expect(validFlowInstruction(targets, text)).toBe(true)
      expect(flowRequest(targets, text)).toContain(text)
    }
    for (const text of [
      ' ',
      '字'.repeat(601),
      '𠀀'.repeat(601),
      '微信：abc123',
      '138 1234 5678',
      '联系 a@test.com',
      '打开 https://example.org',
      'API Key: 123',
      '显示 ' + button.id,
      '跳转 private-page',
      '跳转完成页',
      '点击查看详情后显示详情区',
      '提示内部名单',
      '微信号 abc',
      '尝试 127.0.0.1',
    ]) {
      expect(validFlowInstruction(targets, text)).toBe(false)
      expect(flowRequest(targets, text)).toBe(flowRequest(targets, ''))
    }
  })

  it('仅超出上限才标记截断，不扩展到未选择的图层', () => {
    const { doc, page, group } = fixture()
    group.children = Array.from({ length: 16 }, () => makeNode('button'))
    const { triggers, truncated } = flowTargets(doc, page, [group.id])
    expect(truncated).toBe(true)
    expect(
      flowTargets(
        doc,
        page,
        group.children.slice(0, 12).map((n) => n.id),
      ).truncated,
    ).toBe(false)
    expect(triggers).toHaveLength(flowSchema.properties.flows.maxItems)
    expect(triggers.map((t) => t.id)).toEqual(group.children.slice(0, 12).map((n) => n.id))
  })
})

describe('原生编排与审阅', () => {
  it('离线生成四种预设，显示后滚动到用户指定的容器，单独采纳不会影响其他触发器', () => {
    const { doc, page, button, form, hidden, targets } = fixture()
    for (const [preset, key, expected] of [
      [
        'reveal',
        'S2',
        [
          { action: 'show', target: 'S2', condition },
          { action: 'scroll', target: 'S2' },
        ],
      ],
      ['toggle', 'S1', [{ action: 'toggle', target: 'S1' }]],
      ['navigate', 'P2', [{ action: 'navigate', target: 'P2' }]],
      ['notice', '', [notice]],
    ] as const) {
      const raw = draftFlow(targets, preset, key, notice.target)
      expect(JSON.parse(raw)).toEqual({ flows: ['T1', 'T2'].map((key) => ({ key, steps: expected })) })
      // 表单已配置同一成功跳转，不应再次要求用户确认覆盖。
      expect(readFlow(raw, targets)).toHaveLength(preset === 'navigate' ? 1 : 2)
    }
    const [row] = readFlow(draftFlow(targets, 'reveal', 'S2', ''), targets)
    expect(row).toMatchObject({ key: 'T1', replaces: true, label: targets.triggers[0].label })
    expect(row.before).toContain('链接')
    expect(row.after).toMatch(/隐藏.*显示.*详情区.*滚动/)
    const { command } = prepareFlow(doc, page, targets, [row])
    const steps: FlowStep[] = [
      { action: 'show', target: hidden.id, condition: { sectionId: hidden.id, state: 'hidden' } },
      { action: 'scroll', target: hidden.id },
    ]
    expect(command).toEqual({
      type: 'batch',
      commands: [{ type: 'patch', id: button.id, patch: { steps, href: '' } }],
    })
    const [changed, untouched] = applyCommand(doc, page.id, command).pages[0].nodes[0].children
    expect(untouched).toBe(form)
    expect(changed).toEqual({ ...button, href: '', steps })
    expect(button.steps).toBeUndefined()
  })

  it('六种动作与条件依次生效，显式替换成功跳转，保留表单配置，整批一步撤销', () => {
    const { doc, page, group, hidden, button, form } = fixture()
    button.href = '#'
    button.toggleTarget = hidden.id
    const targets = flowTargets(doc, page, [group.id])
    const steps = [
      { action: 'show', target: 'S2', condition },
      { action: 'scroll', target: 'S2', condition: { section: 'S2', state: 'visible' } },
      { action: 'hide', target: 'S2' },
      { action: 'toggle', target: 'S2' },
      notice,
      { action: 'navigate', target: 'P1' },
    ]
    const rows = readFlow(
      JSON.stringify({
        flows: [
          { key: 'T1', steps },
          { key: 'T2', steps },
        ],
      }),
      targets,
    )
    expect(rows.map((row) => row.replaces)).toEqual([true, true])
    expect(rows[0].before).toContain('切换')
    expect(rows[1].before).toMatch(/成功.*跳转.*完成页/)
    const history = createHistory(doc)
    history.dispatch(page.id, prepareFlow(doc, page, targets, rows).command)
    const [updated, submitted] = history.doc.pages[0].nodes[0].children
    expect(updated.toggleTarget).toBe('')
    expect(submitted.form).toEqual(form.form)
    expect(submitted.steps).toEqual(updated.steps)
    const log: string[] = []
    let visible = false
    runFlow(submitted.steps!, {
      section: (id) => (id === hidden.id ? { visible, expanded: visible } : undefined),
      setExpanded: (_, state) => {
        visible = state
        log.push(state ? '显示' : '隐藏')
      },
      scroll: (id) => log.push(id),
      notice: (text) => log.push(text),
      navigate: (id) => log.push(id),
    })
    expect(log).toEqual(['显示', hidden.id, '隐藏', '显示', notice.target, page.id])
    history.undo()
    expect(history.doc).toBe(doc)
    expect(history.canUndo).toBe(false)
  })
})

describe('提案拒绝路径', () => {
  it('拒绝额外字段、重复、错误类型、越权引用、无效条件与超限回复', () => {
    const { targets, hidden } = fixture()
    const row = { key: 'T1', steps: [notice] }
    for (const raw of [
      'bad',
      ' '.repeat(48001),
      'null',
      '[]',
      '{}',
      '{"flows":{},"more":[]}',
      JSON.stringify({ flows: [row], extra: true }),
      ...[[row, row], [{ ...row, key: 'T3' }], [{ ...row, id: 'x' }], [{ ...row, steps: {} }]].map((flows) =>
        JSON.stringify({ flows }),
      ),
      json(),
      json(...Array(9).fill(notice)),
      json(null),
      json({ ...notice, extra: false }),
      json({ action: 'constructor', target: 'S2' }),
      json({ action: 'open', target: 'S2' }),
      json({ action: 'navigate', target: 'S1' }),
      json({ action: 'navigate', target: 'private-page' }),
      json({ action: 'toggle', target: hidden.id }),
      json({ action: 'scroll', target: 'P2' }),
      json({ action: 'show', target: 'S3' }),
      json({ action: 'hide', target: ['S1'] }),
      ...[
        null,
        {},
        { ...condition, state: 'other' },
        { ...condition, section: 'P1' },
        { ...condition, section: hidden.id },
        { ...condition, extra: 1 },
      ].map((condition) => json({ ...notice, condition })),
    ])
      expect(() => readFlow(raw, targets), raw.slice(0, 160)).toThrow()
    expect(readFlow(json(...Array(8).fill(notice)), targets)).toHaveLength(1)
  })

  it('仅允许 1 至 120 个码点的提示，拒绝代码、标记、变量、控制字符和链接', () => {
    const { targets } = fixture()
    for (const target of [
      null,
      1,
      ' ',
      '\u0000',
      '\ud800',
      '𠀀'.repeat(121),
      '<img>',
      '{{name}}',
      'javascript:alert(1)',
      'data:text/html,1',
      'https://example.com',
      '//example.com',
      'mailto:test@example.com',
    ])
      expect(() => readFlow(json({ ...notice, target }), targets)).toThrow()
    expect(readFlow(json({ ...notice, target: '𠀀'.repeat(120) }), targets)).toHaveLength(1)
  })

  it('同名触发器的审阅行不可跨会话套用，已返回的补丁无法改写后续命令', () => {
    const { doc, page, targets } = fixture()
    const rows = readFlow(json(notice), targets)
    const another = flowTargets(
      doc,
      page,
      targets.triggers.map((t) => t.id),
    )
    expect(() => prepareFlow(doc, page, another, rows)).toThrow()
    expect(() => prepareFlow({ ...doc }, page, targets, rows)).toThrow()
    const { command } = prepareFlow(doc, page, targets, rows)
    if (command.type === 'batch') {
      const first = command.commands[0]
      if (first.type === 'patch') first.patch.steps![0].target = '未审阅的文字'
    }
    expect(JSON.stringify(prepareFlow(doc, page, targets, rows).command)).not.toContain('未审阅的文字')
  })

  it('命令必须经过原生引擎试跑，失败不写入原文档', () => {
    const { doc, page, button } = fixture()
    doc.pages[1].name = ''
    const targets = flowTargets(doc, page, [button.id])
    const rows = readFlow(json(notice), targets)
    expect(() => prepareFlow(doc, page, targets, rows)).toThrow('页面名称不能为空')
    expect(button.steps).toBeUndefined()
  })

  it('不接受空采纳、原样编排、重复、被改写的覆盖提示和过期映射', () => {
    const { doc, page, targets, button, group, hidden } = fixture()
    const raw = json(notice)
    const [row] = readFlow(raw, targets)
    for (const rows of [[], [row, row], [{ ...row, replaces: false }]])
      expect(() => prepareFlow(doc, page, targets, rows)).toThrow()
    const apply = () => prepareFlow(doc, page, targets, [row])
    hidden.locked = true
    expect(apply).toThrow()
    delete hidden.locked
    group.locked = true
    expect(apply).toThrow()
    delete group.locked
    button.href = '#private-page'
    expect(apply).toThrow()
    button.href = '#'
    const fresh = flowTargets(doc, page, [button.id])
    const rows = readFlow(raw, fresh)
    expect(rows[0].replaces).toBe(false)
    doc.pages[1].name = '修改后'
    expect(() => prepareFlow(doc, page, fresh, rows)).toThrow()
    doc.pages[1].name = '完成页'
    button.steps = [notice]
    expect(readFlow(raw, flowTargets(doc, page, [button.id]))).toEqual([])
    expect(() => prepareFlow(doc, page, fresh, rows)).toThrow()
  })
})
