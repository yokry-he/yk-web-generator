import { describe, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import type { DesignDoc, DesignNode, DesignPage, Device } from './model'
import {
  draftStyle,
  refineStyle,
  readStyle,
  prepareStyle,
  stylePalettes,
  styleRequest,
  styleSchema,
  styleTargets,
  validStyleInstruction,
} from './redesign'

function fixture(device: Device = 'desktop') {
  const title = makeNode('heading')
  const body = makeNode('text')
  const button = makeNode('button')
  const group = { ...makeNode('section'), children: [title, body, button] }
  const page: DesignPage = { id: 'private-page', name: '内部页面', nodes: [group, makeNode('image')] }
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  const collect = (...ids: string[]) => styleTargets(page, ids, device)
  return { page, doc, group, title, body, button, collect }
}

const change = (key: string, style: unknown) => ({ key, style })
const json = (...styles: unknown[]) => JSON.stringify({ styles })

describe('局部改版边界', () => {
  it('本机多轮续改沿用上个方案，按编号调整，拒绝未知或越界要求', () => {
    const { group, title, collect } = fixture('mobile')
    const scope = collect(group.id)
    const initial = json(change('L2', { fontSize: 30, weight: 500 }))
    const aligned = refineStyle(scope, initial, '标题居中')
    const final = refineStyle(scope, aligned, 'L2 字号改为 26px')
    expect(readStyle(final, scope).map((row) => row.key)).toEqual(['L2'])
    expect(JSON.parse(final).styles[0].style).toEqual({ fontSize: 26, weight: 500, textAlign: 'center' })
    expect(() => refineStyle(scope, initial, 'L50 加粗')).toThrow(/编号/)
    expect(() => refineStyle(scope, initial, '字号 90')).toThrow(/范围/)
    expect(() => refineStyle(scope, initial, '圆角 50%')).toThrow(/px/)
    expect(() => refineStyle(scope, initial, '字号 2rem')).toThrow(/px/)
    expect(() => refineStyle(scope, initial, '标题字号 24，正文字号 16')).toThrow(/分轮/)
    expect(() => refineStyle(scope, initial, '不要改标题，其他加粗')).toThrow(/排除条件/)
    const bodyOnly = refineStyle(scope, initial, '正文居中')
    expect(JSON.parse(bodyOnly).styles).toEqual([
      change('L2', { fontSize: 30, weight: 500 }),
      change('L3', { textAlign: 'center' }),
    ])
    expect(() => refineStyle(scope, initial, '替换图片')).toThrow(/未识别/)
    expect(() => refineStyle(collect(title.id), initial, '标题居中')).toThrow()
  })

  it('拒绝空选区，按画布顺序展开多选及容器，不重复或越过受保护子树', () => {
    const { group, page, title, collect } = fixture()
    const blocked = ['locked', 'hidden', 'reusable'].map((field) => ({
      ...makeNode('section'),
      [field]: true,
      children: [makeNode('text')],
    }))
    const instance: DesignNode = { ...makeNode('text'), kind: 'instance', sourceId: blocked[2].id }
    group.children.push(...blocked, instance)
    const empty = collect()
    expect(empty.layers).toEqual([])
    expect(() => readStyle(json(change('L1', { gap: 10 })), empty)).toThrow()
    expect(collect('unknown', instance.id, ...blocked.map((n) => n.children[0].id)).layers).toEqual([])
    const targets = collect(page.nodes[1].id, title.id, group.id, title.id)
    expect(targets.layers.map(({ key, kind }) => [key, kind])).toEqual([
      ['L1', 'section'],
      ['L2', 'heading'],
      ['L3', 'text'],
      ['L4', 'button'],
      ['L5', 'image'],
    ])
    expect(targets.skipped).toBe(7)
    expect(targets.truncated).toBe(false)
  })

  it('限额与 schema、截断提示一致，恰好满额不提示截断', () => {
    const { group, collect } = fixture()
    const max = styleSchema.properties.styles.maxItems
    group.children = Array.from({ length: max - 1 }, () => makeNode('text'))
    expect(collect(group.id).truncated).toBe(false)
    group.children.push(makeNode('heading'), makeNode('text'))
    const targets = collect(group.id)
    expect(targets.layers).toHaveLength(max)
    expect(targets.truncated).toBe(true)
    expect(targets.skipped).toBe(2)
    expect(targets.notice).toContain(String(max))
    expect(() => readStyle(json(change('L' + (max + 1), { weight: 600 })), targets)).toThrow()
  })

  it('只发送短编号和安全设计信息，不透传文案、原始数据、标识、素材或自由输入', () => {
    const { group, page, button, title, collect } = fixture('mobile')
    group.style.backgroundImage = 'secret-photo'
    title.name = '客户私有名称'
    title.text = '{{private}} 13800138000'
    button.href = 'https://private.example'
    const widget = makeNode('widget')
    widget.widget!.items[0].value = '内部订单'
    group.children.push(widget)
    const targets = collect(group.id, page.nodes[1].id)
    const request = styleRequest(
      targets,
      '更紧凑，联系 abc@example.org 18812345678 https://evil.example ' + title.id,
    )
    for (const value of [
      page.id,
      page.name,
      group.id,
      button.id,
      title.id,
      title.name,
      'private',
      '13800138000',
      '18812345678',
      'secret-photo',
      'example',
      'https:',
      '内部订单',
      page.nodes[1].asset!,
    ])
      expect(request).not.toContain(value)
    expect(request).toContain('紧凑')
    expect(request).toContain('L2')
    expect(request).toContain('mobile')
  })

  it('保留安全指令的逐层要求，拒绝联系方式、地址、原文和真实引用', () => {
    const { title, page, group, collect } = fixture()
    title.name = '内部名称'
    title.tokenRefs = [{ field: 'color', tokenId: 'token-private' }]
    group.style.backgroundImage = 'private-cover'
    const targets = collect(group.id)
    const request = '仅将 L1 背景改成 #123456，L2 单独左对齐，行高 1.35，字号 24px。'
    expect(validStyleInstruction(targets, request)).toBe(true)
    expect(styleRequest(targets, request)).toContain(request)
    expect(validStyleInstruction(collect(), request)).toBe(false)
    expect(validStyleInstruction(targets, '  ')).toBe(false)
    expect(validStyleInstruction(targets, '简'.repeat(600))).toBe(true)
    for (const sensitive of [
      '简'.repeat(601),
      '138 0013 8000',
      '０１０-１２３４５６７８',
      'abc＠example.org',
      'https://example.org',
      'abc.example.com',
      'tel:12345',
      'data:image/png;base64,AA',
      '地址：私人街道',
      'alert(1)',
      'sk-no-real-credential',
      'password=test',
      '手机：12345',
      page.id,
      page.name,
      title.id,
      title.name,
      title.text,
      'token-private',
      'private-cover',
    ]) {
      expect(validStyleInstruction(targets, '调整' + sensitive), sensitive).toBe(false)
      expect(styleRequest(targets, '调整' + sensitive)).not.toContain(sensitive)
    }
  })

  it('跳过富文本，绑定字段不可覆盖，渐变、单边间距和自由布局不被统一值破坏', () => {
    const { title, body, group, collect } = fixture('mobile')
    body.textRuns = [{ start: 0, end: 1, style: { weight: 700 } }]
    title.tokenRefs = [
      { field: 'color', tokenId: 'ink' },
      { field: 'fontSize', tokenId: 'size' },
    ]
    group.style = { freeLayout: true, paddingLeft: 8, gradientEnd: '#212121', radiusTopLeft: 2 }
    expect(collect(body.id).layers).toEqual([])
    const targets = collect(group.id)
    for (const field of ['gap', 'padding', 'background', 'radius'])
      expect(() =>
        readStyle(json(change('L1', { [field]: field === 'background' ? '#121212' : 10 })), targets),
      ).toThrow()
    expect(collect(title.id).layers).toEqual([])
    group.style.freeLayout = false
    const normal = collect(group.id)
    for (const style of [{ color: '#aaaaaa' }, { fontSize: 28 }])
      expect(() => readStyle(json(change('L2', style)), normal)).toThrow()
    const draft = readStyle(draftStyle(normal, 'warm', ''), normal)
    const row = draft.find((row) => row.key === 'L2')!
    expect(row.style).not.toHaveProperty('color')
    expect(row.style).not.toHaveProperty('fontSize')
  })
})

describe('提案校验和原生命令', () => {
  it('拒绝多余字段、重复键、越界、非法值、代码、危险布局和超长输入', () => {
    const { group, collect } = fixture('mobile')
    const targets = collect(group.id)
    const ok = change('L1', { gap: 12 })
    for (const raw of [
      '',
      'null',
      '[]',
      '{"styles":[],"x":1}',
      '{"styles":[{"key":"L1","style":{"gap":2,"gap":3}}]}',
      '{"styles":[{"key":"L1","style":{"__proto__":{}}}]}',
      ' '.repeat(48001) + json(ok),
      json(null),
      json(ok, ok),
      json({ ...ok, id: group.id }),
      json(change(group.id, ok.style)),
      json(change('L2', ok.style)),
      json(change('L1', [])),
      json(change('L2', { fontSize: 64 })),
      ...[
        {},
        { gap: '12' },
        { gap: -1 },
        { gap: 0.5 },
        { padding: 80 },
        { background: '#fff' },
        { background: 'url(https://example.org)' },
        { shadow: 'constructor' },
        { position: 'absolute' },
        { opacity: 0 },
        { text: '<script>' },
        { steps: [] },
        { backgroundImage: 'hero' },
        { radius: null },
      ].map((style) => json(change('L1', style))),
      ...[{ weight: 800 }, { lineHeight: 0 }, { fontFamily: 'url(x)' }, { color: ['#123456'] }].map((style) =>
        json(change('L2', style)),
      ),
    ])
      expect(() => readStyle(raw, targets), raw.slice(0, 100)).toThrow()
  })

  it.each(['desktop', 'tablet', 'mobile'] as const)('只合并 %s 的显式样式，勾选整批一次撤销', (device) => {
    const { group, doc, page, title, button, collect } = fixture(device)
    title.style.rotation = 10
    title.mobile = { fontSize: 23, textAlign: 'center' }
    title.tablet = { width: 68 }
    button.steps = [{ action: 'notice', target: '已收到' }]
    const before = structuredClone(doc)
    const targets = collect(group.id)
    const rows = readStyle(
      json(
        change('L1', { background: '#F5F7FA', gap: 12 }),
        change('L2', { weight: 700, fontSize: 26 }),
        change('L4', { color: '#FFFFFF', radius: 8 }),
      ),
      targets,
    )
    expect(rows).toHaveLength(3)
    expect(rows[1].before).toContain(device === 'mobile' ? '23' : '32')
    expect(rows[1].after).toContain('26')
    expect(rows[1].style).toEqual({ fontSize: 26 })
    const { command, draft } = prepareStyle(doc, page, targets, rows.slice(1))
    const field = device === 'desktop' ? 'style' : device
    expect(command).toEqual({
      type: 'batch',
      commands: [
        { type: 'patch', id: title.id, patch: { [field]: { ...title[field], fontSize: 26 } } },
        { type: 'patch', id: button.id, patch: { [field]: { ...button[field], radius: 8 } } },
      ],
    })
    expect(doc).toEqual(before)
    const h = createHistory(doc)
    h.dispatch(page.id, command)
    expect(h.doc).toEqual(draft)
    const updated = h.doc.pages[0].nodes[0]
    expect(updated.style).toEqual(group.style)
    expect(updated.children[2].steps).toEqual(button.steps)
    expect(updated.children[0][field]?.fontSize).toBe(26)
    h.undo()
    expect(h.doc).toEqual(before)
    expect(h.canUndo).toBe(false)
  })

  it('滤掉有效值相同的提案，拒绝空应用、篡改、跨选区、过期与无法通过预演的文档', () => {
    const { group, doc, page, title, collect } = fixture('tablet')
    const targets = collect(title.id)
    const rows = readStyle(json(change('L1', { weight: 600 })), targets)
    expect(readStyle(json(change('L1', { fontSize: 32, lineHeight: 1.25 })), targets)).toEqual([])
    for (const chosen of [[], [...rows, ...rows], [{ ...rows[0], style: { color: 'red' } }]])
      expect(() => prepareStyle(doc, page, targets, chosen)).toThrow()
    expect(() => prepareStyle(doc, page, collect(group.id), rows)).toThrow()
    expect(() => prepareStyle({ ...doc, pages: [page, page] }, page, targets, rows)).toThrow()
    const updated = prepareStyle(doc, page, targets, rows).draft
    expect(() => prepareStyle(updated, page, targets, rows)).toThrow()
    expect(() => prepareStyle(updated, updated.pages[0], targets, rows)).toThrow()
    title.style.weight = 500
    expect(() => prepareStyle(doc, page, targets, rows)).toThrow()
    title.style.weight = 700
    const text = title.text
    title.text = '刚刚编辑过'
    expect(() => prepareStyle(doc, page, targets, rows)).toThrow()
    title.text = text
    group.locked = true
    expect(() => prepareStyle(doc, page, targets, rows)).toThrow()
  })
})

describe('离线设计方案', () => {
  it('深色底的正文、按钮保持可读；重复套用相同方案没有新增覆盖', () => {
    const { group, doc, page, collect } = fixture()
    group.style.background = '#171e2d'
    const targets = collect(group.id)
    const rows = readStyle(draftStyle(targets, 'bold'), targets)
    const updated = prepareStyle(doc, page, targets, rows).draft.pages[0]
    const [heading, body, button] = updated.nodes[0].children
    expect(heading.style.color).toBe('#ffffff')
    expect(body.style.color).toBe('#e3e9ee')
    expect(button.style).toMatchObject({ background: '#c4f575', color: '#151d42' })
    const next = styleTargets(updated, [group.id], 'desktop')
    expect(readStyle(draftStyle(next, 'bold'), next)).toEqual([])
  })

  it.each(stylePalettes)('$label 色板对应真实样式，窄屏与紧凑要求调整字号和留白', ({ key, colors }) => {
    const { group, page, doc, collect } = fixture()
    const targets = collect(group.id)
    const raw = draftStyle(targets, key, '')
    for (const color of colors) expect(raw).toContain(color)
    const rows = readStyle(raw, targets)
    expect(rows).toHaveLength(4)
    expect(prepareStyle(doc, page, targets, rows).command.type).toBe('batch')
    const mobile = styleTargets(page, [group.id], 'mobile')
    const narrow = readStyle(draftStyle(mobile, key, '更紧凑'), mobile)
    const after = prepareStyle(doc, page, mobile, narrow).draft.pages[0].nodes[0]
    expect(after.mobile!.padding).toBeLessThan(24)
    expect(after.children[0].mobile!.fontSize).toBeLessThan(32)
    expect(after.children[2].mobile!.padding ?? group.children[2].style.padding).toBeGreaterThanOrEqual(12)
    expect(draftStyle(targets, key, '更紧凑')).not.toBe(raw)
  })
})
