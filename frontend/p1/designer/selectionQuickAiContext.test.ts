import { describe, expect, it } from 'vitest'
import { makeNode } from './engine'
import { flowRequest, flowTargets, prepareFlow, readFlow, validFlowInstruction } from './flowProposal'
import type { DesignDoc } from './model'
import { prepareStyle, readStyle, styleRequest, styleTargets, validStyleInstruction } from './redesign'

function fixture() {
  const title = { ...makeNode('heading'), text: '特定项目文案' }
  const button = { ...makeNode('button'), href: 'https://private.example', name: '内部按钮名' }
  const form = makeNode('form')
  form.form!.fields[0].label = '内部字段名'
  const group = { ...makeNode('section'), name: '内部父级', children: [title, button] }
  group.style = { columns: 2 }
  group.mobile = { columns: 0, direction: 'column' }
  const other = { ...makeNode('section'), children: [form] }
  const page = { id: 'secret-page', name: '内部首页', nodes: [group, other] }
  const doc: DesignDoc = {
    schemaVersion: 2,
    pages: [page, { id: 'another-page', name: '其他页标题', nodes: [] }],
    variables: [{ key: 'privateKey', value: '内部变量值' }],
  }
  return { doc, page, title, button, form, group, other }
}

describe('选区结构上下文', () => {
  it('同父级复用只读编号，按画布排序；选入父级后使用本轮可编辑编号和当前断点布局', () => {
    const { page, title, button, form, group } = fixture()
    const targets = styleTargets(page, [form.id, button.id, title.id], 'desktop')
    const rows = JSON.parse(styleRequest(targets, 'L1 居中').split('图层：').at(-1)!)
    expect(rows).toMatchObject([
      { key: 'L1', parent: 'G1', parentLayout: '2 列网格', order: 1, siblings: 2 },
      { key: 'L2', parent: 'G1', order: 2, siblings: 2 },
      { key: 'L3', parent: 'G2', order: 1, siblings: 1 },
    ])
    const mobile = styleTargets(page, [group.id, button.id], 'mobile')
    expect(mobile.layers.map((layer) => layer.structure)).toMatchObject([
      { parent: null, layout: '纵排', children: 2 },
      { parent: 'L1', parentLayout: '纵排' },
      { parent: 'L1', parentLayout: '纵排' },
    ])
  })

  it('父级约束和令牌限制与可写字段一致，拒绝回写结构、只读父级和受限字段', () => {
    const { page, title, button, group } = fixture()
    group.style = { freeLayout: true }
    button.tokenRefs = [{ field: 'color', tokenId: 'private-token' }]
    const targets = styleTargets(page, [title.id, button.id], 'desktop')
    const [heading, trigger] = targets.layers
    expect(heading.allowed).toEqual(['color'])
    expect(trigger.allowed).not.toContain('color')
    expect(trigger.structure.constraints).toEqual(['父级约束', '令牌绑定'])
    expect(styleRequest(targets, 'L1 改色')).not.toContain('private-token')
    const color = { color: '#557799' }
    for (const item of [
      { key: 'G1', style: color }, { key: 'L1', parent: 'G1', style: color },
      { key: 'L2', style: color }, { key: 'L1', style: { fontSize: 21 } },
    ]) expect(() => readStyle(JSON.stringify({ styles: [item] }), targets)).toThrow()
  })

  it('只列已选触发器，保留匿名父容器和已有行为标志，两类请求均拦截跨页私有词', () => {
    const { doc, page, title, button, form, group } = fixture()
    const flows = flowTargets(doc, page, [button.id], 'mobile')
    const styles = styleTargets(page, [group.id], 'mobile', doc)
    const flow = flowRequest(flows, 'T1显示S2')
    const style = styleRequest(styles, 'L1 居中')
    expect(JSON.parse(flow.split('触发器：')[1].split('\n')[0])).toMatchObject([
      { key: 'T1', parent: 'S1', parentLayout: '纵排', order: 2, siblings: 2, replaces: true },
    ])
    for (const secret of [
      group.name, group.id, page.id, page.name, title.text, button.name, button.id, button.href,
      form.id, form.form!.fields[0].label, doc.pages[1].name, doc.pages[1].id, '内部变量值',
    ]) {
      expect(flow + style).not.toContain(secret)
      expect(flowRequest(flows, 'T1显示' + secret)).not.toContain(secret)
      expect(styleRequest(styles, 'L1调整' + secret)).not.toContain(secret)
    }
    const steps = [{ action: 'show', target: 'S2' }]
    for (const item of [{ key: 'S1', steps }, { key: 'T1', parent: 'S1', steps }])
      expect(() => readFlow(JSON.stringify({ flows: [item] }), flows)).toThrow()
  })

  it('区分任务编号，拒绝越界、全角越界和只读编号，不误伤颜色与单位', () => {
    const { doc, page, title, button } = fixture()
    const styles = styleTargets(page, [title.id], 'desktop')
    const flows = flowTargets(doc, page, [button.id])
    expect(validStyleInstruction(styles, 'L1字号24px 改成#03A456')).toBe(true)
    expect(validFlowInstruction(flows, 'T1显示S2并跳转P2')).toBe(true)
    for (const ref of ['G1', 'Ｌ２', 'T1', 'L0', 'S1', 'P1', 'L01'])
      expect(validStyleInstruction(styles, ref + '居中')).toBe(false)
    for (const ref of ['G1', 'Ｔ２', 'T01', 'S3', 'P3', 'L1'])
      expect(validFlowInstruction(flows, '点击' + ref)).toBe(false)
  })

  it('审阅后只改变范围外父级布局，也不能沿用原映射写回', () => {
    const { doc, page, title, button, group } = fixture()
    const styles = styleTargets(page, [title.id], 'desktop')
    const flows = flowTargets(doc, page, [button.id])
    const styleRows = readStyle('{"styles":[{"key":"L1","style":{"fontSize":21}}]}', styles)
    const flowRows = readFlow('{"flows":[{"key":"T1","steps":[{"action":"show","target":"S2"}]}]}', flows)
    group.style = { direction: 'row' }
    expect(() => prepareStyle(doc, page, styles, styleRows)).toThrow(/变化/)
    expect(() => prepareFlow(doc, page, flows, flowRows)).toThrow(/变化/)
  })
})
