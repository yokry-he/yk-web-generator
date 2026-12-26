import { makeNode } from '../designer/engine'
import type { DesignDoc, NodeStyle } from '../designer/model'
import { blankPage } from '../designer/pages'
import { defaults } from '../designer/presentation'
import { copy, link, section, site, title, widget } from './blocks'

export function admin(): DesignDoc {
  const [ledger, request, guide] = ['设备台账', '借用申请', '领还指南'].map(blankPage)
  const green = '#006853', ink = '#162d35', wash = '#f1f5f6', white = '#ffffff'
  const muted = '#475f6a', amber = '#984005'
  const panel: NodeStyle = { padding: 28, gap: 20, background: wash, color: ink }
  const compact = { padding: 14, gap: 14 }
  const action: NodeStyle = { background: green, color: white, radius: 6, padding: 12, fontSize: 14 }
  const bar = section('器材室开放时间', [
    copy('西岸影棚   /   器材室 02', { weight: 600 }),
    copy('周一至周五   09:00 - 18:00', { fontSize: 14 }),
  ], {
    background: '#113d39', color: white, direction: 'row', justify: 'space-between',
    align: 'center', padding: 20, wrap: true, gap: 6,
  }, { padding: 14, gap: 4 })

  // 这是可编辑的单次盘点，不关联申请记录，也不代表实时库存。
  const items = [
    { label: 'A01   全画幅相机', value: '在库' },
    { label: 'A02   全画幅相机', value: '借出' },
    { label: 'L01   定焦镜头 35mm', value: '在库' },
    { label: 'L02   变焦镜头 24-70mm', value: '检修' },
    { label: 'S01   双通道录音机', value: '借出' },
    { label: 'S02   无线领夹麦', value: '在库' },
    { label: 'T01   碳纤维三脚架', value: '在库' },
    { label: 'T02   手持稳定器', value: '借出' },
    { label: 'F01   柔光灯', value: '在库' },
    { label: 'F02   便携闪光灯', value: '在库' },
  ]
  ledger.nodes = [
    section('资产管理', [
      section('台账操作', [
        title('设备台账', 28, 23),
        link('新建借用申请', request, action),
      ], { direction: 'row', align: 'center', justify: 'space-between', wrap: true, gap: 8 }),
      section('盘点状态', ['在库', '借出', '检修'].map((status, i) => {
        const count = items.filter((item) => item.value === status).length
        return section(status, [
          copy(status, { color: muted, fontSize: 14 }),
          title(String(count).padStart(2, '0'), 32, 24, { fontFamily: 'mono', color: [green, ink, amber][i] }),
        ], { background: white, radius: 6, padding: 18, gap: 6 }, { padding: 12 })
      }), { columns: 3, gap: 14 }, { gap: 8 }),
      widget('设备清单   /   六月盘点快照', {
        kind: 'table', items,
        dataset: { label: '编号与名称', value: '状态', searchable: true, sortable: true, pageSize: 5 },
      }, { background: white, radius: 6, padding: 16, fontSize: 17 }),
      link('查看领还指南', guide, { ...action, background: white, color: green }),
    ], panel, compact),
  ]

  const form = makeNode('form')
  form.text = '借用申请'
  form.style = { background: white, radius: 6, padding: 20 }
  form.mobile = { padding: 8 }
  form.form = {
    fields: [
      { id: crypto.randomUUID(), label: '申请人', kind: 'text', required: true },
      { id: crypto.randomUUID(), label: '联系邮箱', kind: 'email', required: true },
      { id: crypto.randomUUID(), label: '设备编号', kind: 'text', required: true },
      { id: crypto.randomUUID(), label: '借还日期与用途', kind: 'textarea', required: true },
    ],
    records: { name: '器材借用单', access: 'owner', workflow: 'review' },
    submit: '提交借用申请', success: '申请已进入审核，审核通过后请到器材室办理领用。',
  }
  request.nodes = [
    section('借用登记', [
      copy('每单申请一件设备。台账为盘点快照，提交不锁定库存。', { color: muted, fontSize: 15 }),
      form,
      link('返回设备台账', ledger, action),
    ], panel, compact),
  ]
  guide.nodes = [
    section('领还指南', [
      title('领还指南', 28, 24),
      copy('{{brand}}   /   西岸影棚二层，货梯右侧第二间。', { color: muted }),
      widget('办理流程', { kind: 'tabs', items: [
        { label: '申请', value: '核对设备编号，填写借还日期与拍摄用途。多人合用时，由一人负责领还。' },
        { label: '领取', value: '审核通过后，出示申请记录和工作证。与管理员一起核对机身编号、附件与电量。' },
        { label: '归还', value: '请在到期日 17:30 前备份素材、取出个人存储卡，带齐附件到原柜台验收。' },
      ] }, { background: white, padding: 18, radius: 6 }),
      widget('异常处理', { kind: 'accordion', items: [
        { label: '现场发现损坏怎么办？', value: '停止使用并断开电源。请保留现场照片和设备编号，交给值班管理员登记。' },
        { label: '临时需要延期怎么办？', value: '到期前一个工作日向器材室确认排期。未获确认时仍须按原日期归还。' },
      ] }, { background: white, padding: 18, radius: 6 }),
      link('填写借用申请', request, action),
    ], panel, compact),
  ]
  const doc = site('光栈设备管理', [ledger, request, guide], bar, {
    深绿: green, 正文: ink, 工作区: wash, 面板: white, 次要文字: muted, 检修: amber,
  })
  doc.presentation = { ...defaults, layout: 'classic', motion: 'calm' }
  return doc
}
