import { describe, expect, it } from 'vitest'
import { createHistory, makeNode } from './engine'
import { flowTargets, prepareFlow, readFlow } from './flowProposal'
import type { DesignDoc, Device } from './model'
import { blankPage } from './pages'
import { preciseStyle, prepareStyle, readStyle, selectedStyles, styleParts, styleTargets } from './redesign'
import { flowParts, preciseFlow, selectedFlows } from './selectionFlowEdit'
import { styleAlternatives } from './styleAlternatives'

function scene(device: Device = 'desktop') {
  const page = blankPage('首页')
  const root = makeNode('section')
  root.style = { background: '#ffffff', gap: 10, padding: 14 }
  const title = makeNode('heading')
  title.style = { fontSize: 24 }
  const other = makeNode('heading')
  other.style = { fontSize: 30 }
  const button = makeNode('button')
  button.href = '#'
  const form = makeNode('form')
  const hidden = makeNode('section')
  hidden.hidden = true
  root.children = [title, other, button, form]
  page.nodes = [root, hidden]
  const doc: DesignDoc = { schemaVersion: 2, pages: [page, blankPage('作品')] }
  const styles = () => styleTargets(page, [root.id], device, doc)
  const flows = () => flowTargets(doc, page, [root.id], device)
  return { page, doc, root, title, button, styles, flows }
}

describe('按要求局部改版', () => {
  it('按序号、多编号、原断点及上一版值计算增减，不隐式覆盖其他方向和字号', () => {
    const { page, doc, root, styles } = scene('tablet')
    root.tablet = { rowGap: 12 }
    const targets = styles()
    const raw = preciseStyle(targets,
      '容器行间距增加 4px，左右内边距减少 2；把第二个标题的字号调大 4 像素；Ｌ２、Ｌ３ 右对齐')
    const rows = readStyle(preciseStyle(targets, 'L3 字号减小 1', raw), targets)
    expect(rows.map((row) => row.style)).toEqual([
      { rowGap: 16, paddingLeft: 12, paddingRight: 12 }, { textAlign: 'right' }, { fontSize: 33, textAlign: 'right' },
    ])
    const picked = selectedStyles(rows, targets, new Set(['L1:paddingRight', 'L3:fontSize']))
    const { draft, command } = prepareStyle(doc, page, targets, picked)
    expect(draft.pages[0].nodes[0].tablet).toEqual({ rowGap: 16, paddingLeft: 12 })
    expect(draft.pages[0].nodes[0].style).toEqual(root.style)
    const history = createHistory(doc)
    history.dispatch(page.id, command)
    expect(history.doc).toEqual(draft)
    history.undo()
    expect(history.doc).toBe(doc)
  })

  it('仅在可确认底色时修改字色，按钮配色不可拆分，衍生方案不扩大字段', () => {
    const { styles, root } = scene()
    const targets = styles()
    const raw = preciseStyle(targets, '标题字色改成 #105447；按钮底色改成白色，圆角 21')
    const rows = readStyle(raw, targets)
    expect(rows[0].style).toEqual({ color: '#105447' })
    expect(styleParts(rows[2], targets)).toHaveLength(2)
    expect(selectedStyles(rows, targets, new Set(['L4:palette']))[2].style).toEqual({ radius: 21 })
    expect(styleAlternatives(targets, 'clean', '', raw)).toHaveLength(1)
    expect(() => preciseStyle(targets, '标题改成白色')).toThrow(/对比度/)
    root.style.backgroundImage = 'image'
    expect(() => preciseStyle(styles(), '标题字色墨绿')).toThrow(/底色/)
  })

  it('口语微调只改变对应属性，整组排版不接受精确数值', () => {
    const targets = scene().styles()
    const raw = preciseStyle(targets, '容器间距大一点；第一个标题放大 3px；第二个标题改成 26px')
    expect(readStyle(raw, targets).map((row) => row.style)).toEqual([
      { gap: 14 }, { fontSize: 27 }, { fontSize: 26 },
    ])
    expect(() => styleAlternatives(targets, 'warm', '标题字号改为 28')).toThrow(/按要求改版/)
  })

  it('混用整体与分向、越界、误指目标、未知要求都整轮拒绝', () => {
    const { styles, root } = scene('mobile')
    const targets = styles()
    for (const text of ['标题字号 22，改掉链接', '第3个标题居中', 'L1 和 L2 右对齐', 'L1 左内边距 25',
      'L1 行间距增大 16', 'L1 间距 14，列间距 16', 'L1 内边距 18，左内边距 19', 'L2 字号 20 加粗且字重 500',
      'L2 字号增加 13', 'L2 字号 20，L3 透明度 60%', 'L1 间距 12；L2 字号 40'])
      expect(() => preciseStyle(targets, text), text).toThrow()
    root.tokenRefs = [{ field: 'gap', tokenId: 'spacing' }, { field: 'padding', tokenId: 'inset' }]
    expect(() => preciseStyle(styles(), 'L1 行间距 16')).toThrow(/保护/)
    expect(() => preciseStyle(styles(), 'L1 上内边距 16')).toThrow(/保护/)
  })
})

describe('按要求局部编排', () => {
  it('表单提交后按条件刷新指定容器，不能把地址或页面当数据目标', () => {
    const targets = scene().flows()
    const raw = preciseFlow(targets, '提交 T2 后若 S1 可见则刷新 S1 的数据，并提示「已提交」')
    expect(JSON.parse(raw).flows[0].steps).toEqual([
      { action: 'refresh', target: 'S1', condition: { section: 'S1', state: 'visible' } },
      { action: 'notice', target: '已提交' },
    ])
    expect(readFlow(raw, targets)[0].after).toContain('刷新容器数据')
    expect(() => preciseFlow(targets, 'T1 刷新 P2')).toThrow()
    expect(() => preciseFlow(targets, 'T1 刷新 https://example.org')).toThrow()
  })

  it('分触发器识别条件、指代、提示与跳转，局部撤销后重新诊断', () => {
    const { flows, doc, page } = scene()
    const targets = flows()
    const raw = preciseFlow(targets,
      '点击 T1 后若 S2 隐藏则显示 S2，滚动到该区并提示已展开；提交 T2 后跳转到 P2')
    const rows = readFlow(raw, targets)
    expect(rows).toHaveLength(2)
    expect(rows[0].warnings).toEqual([])
    const items = JSON.parse(raw).flows
    expect(flowParts(rows[0], items, targets)[0].detail).toContain('若')
    const partial = selectedFlows(items, targets, new Set(['T1:0']))
    expect(partial[0].warnings[0]).toContain('初始隐藏')
    const picked = selectedFlows(items, targets, new Set(['T1:2', 'T2:0']))
    const { draft } = prepareFlow(doc, page, targets, picked)
    const section = page.nodes[1].id
    expect(draft.pages[0].nodes[0].children[2].steps).toEqual([
      { action: 'show', target: section, condition: { sectionId: section, state: 'hidden' } },
      { action: 'scroll', target: section },
    ])
    expect(draft.pages[0].nodes[0].children[3]).toEqual(page.nodes[0].children[3])
  })

  it('续改只替换指定步骤，保留其他触发器及提示中的原始标点', () => {
    const targets = scene().flows()
    const raw = preciseFlow(targets, 'Ｔ１ 提示「已完成，继续；下一步。」并显示 S2；T2 跳转到 P2')
    const next = preciseFlow(targets, 'T1 第2步改为隐藏 S1', raw)
    expect(JSON.parse(next).flows).toEqual([
      { key: 'T1', steps: [{ action: 'notice', target: '已完成，继续；下一步。' }, { action: 'hide', target: 'S1' }] },
      { key: 'T2', steps: [{ action: 'navigate', target: 'P2' }] },
    ])
    expect(JSON.parse(preciseFlow(targets, 'T1 删除第1步', next)).flows[0].steps).toHaveLength(1)
    expect(() => preciseFlow(targets, 'T1 第3步改成显示 S2', next)).toThrow(/范围/)
    expect(() => preciseFlow(targets, 'T1 第1步改成', next)).toThrow(/动作/)
    expect(() => preciseFlow(targets, 'T2 删除第1步', next)).toThrow(/至少保留/)
  })

  it('不推测触发器、外部链接、失效目标或错误类型', () => {
    const targets = scene().flows()
    for (const text of ['提示成功', 'T1 显示 S3', 'T1 提示 a@example.org', 'T1 跳转到 S1', '点击 T2 后显示 S1',
      'T1 滚动到该区', 'T1 提示已完成；T1 显示 S1', 'T1 隐藏 S1 然后播放动画', 'T1 ' + '提示完成，'.repeat(9)])
      expect(() => preciseFlow(targets, text), text).toThrow()
  })
})
