import { describe, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import { blankPage } from './pages'
import { preciseStyle, readStyle, refineStyle, styleTargets } from './redesign'
import { flowRequest, flowTargets, prepareFlow, readFlow } from './flowProposal'
import { preciseFlow, splitValidation, validationDraft, validationRows } from './selectionFlowEdit'
import type { DesignDoc } from './model'

function scene() {
  const page = blankPage('首页')
  const root = makeNode('section')
  const form = makeNode('form')
  form.form!.records = { name: '内部记录', access: 'owner', workflow: 'review' }
  form.steps = [{ action: 'notice', target: '原始确认' }]
  root.children = [makeNode('heading'), makeNode('heading'), form, makeNode('button')]
  page.nodes = [root, makeNode('heading')]
  const doc: DesignDoc = { schemaVersion: 2, pages: [page] }
  const styles = styleTargets(page, page.nodes.map((n) => n.id), 'desktop', doc)
  const flows = flowTargets(doc, page, [root.id])
  return { doc, page, styles, flows, form }
}

describe('P13 局部续改与表单编排', () => {
  it('连续修改只命中上轮范围，显式指定容器、连续编号及单项还原', () => {
    const { styles } = scene()
    const one = preciseStyle(styles, 'L1 内的标题字号 27')
    const two = refineStyle(styles, one, '再大一点')
    const three = refineStyle(styles, two, 'Ｌ２ 至 Ｌ３ 右对齐，其他不变')
    const four = refineStyle(styles, three, 'L2 恢复对齐；L3 字号再加 1')
    expect(JSON.parse(four).styles).toEqual([
      { key: 'L2', style: { fontSize: 29 } },
      { key: 'L3', style: { fontSize: 30, textAlign: 'right' } },
    ])
    expect(readStyle(refineStyle(styles, four, 'L3 恢复原稿'), styles)).toHaveLength(1)
    for (const bad of ['L3-L2 加粗', 'L2-L9 加粗', 'L2 内的标题居中', 'L2 恢复链接'])
      expect(() => refineStyle(styles, four, bad)).toThrow()
  })

  it('成功后按条件显隐、提示及刷新，和本机校验一次提交、撤销，不外发字段', () => {
    const { flows, doc, page, form } = scene()
    const { rules, actions } = splitValidation('表单 T1 字段 1 选填，字段 3 邮件格式必填，提交成功后若 S1 隐藏则显示它，再提示「已提交；请稍候」')
    const validation = validationRows(flows, validationDraft(flows, rules))
    const first = preciseFlow(flows, actions)
    const second = preciseFlow(flows, '第1步后插入刷新 S1 数据', first)
    const final = preciseFlow(flows, '第3步改为提示「已收到」', second)
    const steps = readFlow(final, flows)
    expect(steps[0].replaces).toBe(true)
    expect(steps[0].warnings.join()).toContain('没有可刷新的数据')
    expect(flowRequest(flows, actions) + final).not.toMatch(/内部记录|原始确认|姓名|邮箱|字段 1/)
    const only = prepareFlow(doc, page, flows, validation)
    expect(only.draft.pages[0].nodes[0].children[2].steps).toEqual(form.steps)
    const { command, draft } = prepareFlow(doc, page, flows, [...validation, ...steps])
    const edited = draft.pages[0].nodes[0].children[2]
    expect(edited.form!.fields[0]).toEqual({ ...form.form!.fields[0], required: false })
    expect(edited.form!.fields[2].kind).toBe('email')
    expect(edited.form!.records).toEqual(form.form!.records)
    expect(edited.steps?.map((step) => step.action)).toEqual(['show', 'refresh', 'notice'])
    expect(command.commands).toHaveLength(1)
    const history = createHistory(doc)
    history.dispatch(page.id, command)
    expect(history.doc).toEqual(draft)
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('分支续改只覆盖点名属性，不污染父版本', () => {
    const { flows } = scene()
    const one = validationDraft(flows, 'T1 字段1选填')
    const two = validationDraft(flows, 'T1 字段1邮箱格式；T1 字段2选填', one)
    expect(two.get('T1')?.get(1)).toEqual({ kind: 'email', required: false })
    expect(two.get('T1')?.get(2)).toEqual({ required: false })
    expect(one.get('T1')?.get(1)).toEqual({ required: false })
    expect(one.get('T1')?.size).toBe(1)
  })

  it('拒绝越界、错类型、歧义、失效快照及伪造的模型校验字段', () => {
    const { flows, doc, page, form } = scene()
    for (const text of ['T1 字段 4 必填', 'T2 字段 1 选填', '字段 1 选填', 'T1 字段 1 删除', 'T1 字段 1 必填；T1 字段 1 选填'])
      expect(() => validationRows(flows, validationDraft(flows, text))).toThrow()
    expect(() => readFlow('{"flows":[{"key":"T1","form":{},"steps":[]}]}', flows)).toThrow()
    expect(() => preciseFlow(flows, 'T2 校验通过后显示 S1')).toThrow()
    const rows = validationRows(flows, validationDraft(flows, 'T1 第1个字段选填'))
    form.form!.fields.reverse()
    expect(() => prepareFlow(doc, page, flows, rows)).toThrow(/变化/)
  })
})
