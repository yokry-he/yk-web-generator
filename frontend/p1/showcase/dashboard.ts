import { makeNode } from '../designer/engine'
import { makeInstance } from '../designer/instances'
import type { DesignDoc, DesignNode, DesignPage, NodeStyle, StyleToken, TokenField, WidgetKind } from '../designer/model'
import { blankPage } from '../designer/pages'

const ink = '#10283F'
const muted = '#536A7E'
const teal = '#007469'
const mint = '#86F1D1'
const white = '#FFFFFF'
const line = '#D9E3EB'
const fog = '#F1F5F8'
const amber = '#A04B0C'

const tokens: StyleToken[] = [
  { id: 'ink', name: '深海蓝', kind: 'color', value: ink },
  { id: 'muted', name: '辅助文字', kind: 'color', value: muted },
  { id: 'teal', name: '向量绿', kind: 'color', value: teal },
  { id: 'mint', name: '深色底强调', kind: 'color', value: mint },
  { id: 'paper', name: '面板底色', kind: 'color', value: white },
  { id: 'line', name: '细边线', kind: 'color', value: line },
  { id: 'fog', name: '工作区背景', kind: 'color', value: fog },
  { id: 'risk', name: '风险提示', kind: 'color', value: amber },
  { id: 'panel', name: '面板圆角', kind: 'radius', value: 8 },
  { id: 'space', name: '模块间距', kind: 'spacing', value: 16 },
]

function layer(kind: 'section' | 'text' | 'heading' | 'widget' | 'button' | 'divider', text: string, style: NodeStyle) {
  const node = makeNode(kind)
  node.text = text
  node.style = style
  const fields: TokenField[] = ['color', 'background', 'borderColor', 'gap', 'radius']
  const refs = fields.flatMap((field) => {
    const type = field === 'gap' ? 'spacing' : field === 'radius' ? 'radius' : 'color'
    const token = tokens.find((item) => item.kind === type && item.value === style[field])
    return token ? [{ field, tokenId: token.id }] : []
  })
  if (refs.length) node.tokenRefs = refs
  return node
}

function group(name: string, children: DesignNode[], style: NodeStyle = {}, mobile?: NodeStyle, tablet?: NodeStyle) {
  const node = layer('section', name, { direction: 'column', gap: 16, ...style })
  node.name = name
  node.children = children
  if (mobile) node.mobile = mobile
  if (tablet) node.tablet = tablet
  return node
}

function copy(text: string, color = muted, fontSize = 14, style: NodeStyle = {}) {
  return layer('text', text, { color, fontSize, lineHeight: 1.5, ...style })
}

function title(text: string, fontSize = 18) {
  return layer('heading', text, { color: ink, fontSize, weight: 700, lineHeight: 1.35 })
}

function panel(name: string, children: DesignNode[]) {
  return group(name, children, {
    background: white, borderColor: line, borderWidth: 1, padding: 22, radius: 8,
  }, { padding: 15, gap: 12 }, { padding: 18 })
}

function pair(name: string, left: DesignNode, right: DesignNode) {
  return group(name, [left, right], { columns: 2 }, { columns: 1, gap: 12 }, { columns: 1 })
}

function widget(kind: WidgetKind, label: string, rows: [string, string | number][], color = ink) {
  const node = layer('widget', label, { fontSize: 17, color, weight: 600 })
  node.widget = { kind, items: rows.map(([key, value]) => ({ label: key, value: String(value) })) }
  return node
}

function button(label: string, active = false) {
  return layer('button', label, {
    background: active ? teal : '#E8F4F2', color: active ? white : teal,
    hoverBackground: '#075B55', hoverColor: white, fontSize: 14, padding: 10,
    minHeight: 44, radius: 8, weight: 600, width: 100,
  })
}

function link(page: DesignPage, label: string, active = false) {
  const node = button(label, active)
  node.href = '#' + page.id
  return node
}

function disclosure(label: string, detail: DesignNode) {
  detail.hidden = true
  const trigger = button(label)
  trigger.style.buttonMode = 'toggle'
  trigger.style.selectedBackground = ink
  trigger.style.selectedColor = white
  trigger.steps = [
    { action: 'toggle', target: detail.id },
    { action: 'scroll', target: detail.id, condition: { sectionId: detail.id, state: 'visible' } },
  ]
  return group(label, [trigger, detail], { gap: 12 })
}

type Metric = [label: string, value: string, note: string, tone?: string]

function metrics(...items: Metric[]) {
  const cards = items.map(([label, value, note, tone], index) => {
    const primary = index === 0
    const amount = copy(value, primary ? white : ink, 30, { weight: 700, lineHeight: 1.25 })
    amount.mobile = { fontSize: 21 }
    amount.tablet = { fontSize: 27 }
    return group(label, [
      copy(label, primary ? '#C2D7E5' : muted, 13, { weight: 500 }),
      amount,
      copy(note, primary ? mint : tone ?? teal, 13, { weight: 600 }),
    ], {
      padding: 20, gap: 8, background: primary ? ink : white, radius: 8,
      borderWidth: 1, borderColor: primary ? ink : line,
    }, { padding: 12, gap: 6 })
  })
  return group('关键指标', cards, { columns: cards.length }, { columns: 2, gap: 10 }, { columns: 2 })
}

const plans = [
  { name: '基础版', price: 250, accounts: 480, due: 40, color: '#3667AC' },
  { name: '团队版', price: 750, accounts: 240, due: 20, color: teal },
  { name: '企业版', price: 3000, accounts: 60, due: 5, color: ink },
]
const mrr = plans.reduce((total, p) => total + p.price * p.accounts, 0)
const due = plans.reduce((total, p) => total + p.price * p.due, 0)
const money = (amount: number) => '¥' + amount.toLocaleString('zh-CN')

// 月末柱高从零起算。金额和月份各自保留为可编辑文字，窄屏仍能直接读数。
function trend() {
  const series = [32, 35, 38, 37, 44, mrr / 10000]
  const peak = Math.max(...series)
  const bars = series.map((value, index) => {
    const color = index === series.length - 1 ? teal : '#A7D7D1'
    const bar = layer('divider', '月末收入', {
      background: color, color, width: 72, maxWidth: 54, minHeight: Math.round(148 * value / peak), radius: 5,
    })
    return group((index + 1) + ' 月', [
      copy(String(value), ink, 14, { weight: 600, fontFamily: 'mono' }),
      bar,
      copy(index + 1 + '月', muted, 12),
    ], { align: 'center', justify: 'end', gap: 7 })
  })
  return panel('上半年收入走势', [
    title('月度经常性收入 · 万元'),
    group('月末收入柱状图', bars, { columns: 6, gap: 8, align: 'end' }, { gap: 3 }),
    copy('上半年累计增长 50%  ·  4 月短暂回落后连续两个月增长。'),
  ])
}

function planMix() {
  const segments = plans.map(({ name, price, accounts, color }) =>
    layer('divider', name, { width: price * accounts / mrr * 100, background: color, color, minHeight: 20 }),
  )
  const labels = plans.map(({ name, price, accounts, color }) =>
    copy('■  ' + name + '   ' + (price * accounts / mrr * 100) + '%', color, 14, { weight: 600 }),
  )
  return panel('套餐收入构成', [
    title('各套餐收入占比'),
    group('收入占比条', segments, { direction: 'row', gap: 3 }),
    group('套餐图例', labels, { columns: 3 }, { columns: 1, gap: 6 }),
  ])
}

export function dashboard(): DesignDoc {
  const overview = blankPage('收入总览')
  const pricing = blankPage('套餐分析')
  const retention = blankPage('续费跟进')
  const pages = [overview, pricing, retention]
  const masthead = group('向量云 · 报表页眉', [
    copy('◢  {{brand}}', mint, 22, { weight: 700 }),
    copy('订阅收入  /  2026 年 6 月  ·  样例数据', white, 13, { weight: 500 }),
  ], {
    direction: 'row', align: 'center', justify: 'space-between', padding: 20,
    background: ink, radius: 8, gradientEnd: '#15495A', gradientAngle: 110,
  }, { direction: 'column', align: 'start', gap: 4, padding: 15 })
  masthead.reusable = true

  function compose(page: DesignPage, summary: string, ...blocks: DesignNode[]) {
    const navigation = pages.map((target) => {
      if (target !== page) return link(target, target.name)
      return copy(page.name, white, 14, {
        background: teal, textAlign: 'center', padding: 11, radius: 8, weight: 600, minHeight: 44,
      })
    })
    const heading = title(page.name, 28)
    heading.mobile = { fontSize: 24 }
    const report = group(page.name, [
      page === overview ? masthead : makeInstance(masthead),
      group('报表导航', navigation, { columns: 3, gap: 8 }, { gap: 4 }),
      group('报表摘要', [heading, copy(summary)], { gap: 4, paddingTop: 8 }),
      ...blocks,
      copy('截至 2026-06-30  ·  人民币  ·  样例数据，仅供演示', muted, 12, { textAlign: 'center' }),
    ], { width: 100, maxWidth: 1240, gap: 20 }, { gap: 12 }, { gap: 16 })
    page.nodes = [group('报表画布', [report], {
      background: fog, padding: 32, align: 'center',
    }, { padding: 12 }, { padding: 22 })]
  }

  compose(overview, '6 月净增 4 万元，其中新签客户贡献 3 万元。',
    metrics(
      ['月收入 MRR', money(mrr), '环比 +9.1%'],
      ['年化收入 ARR', money(mrr * 12), '按月末 × 12', muted],
      ['付费客户', '780 家', '净增 42 家'],
      ['净收入留存率', '102.3%', '存量净增 1 万'],
    ),
    pair('收入与变动', trend(), panel('6 月变动', [
      widget('chart', '6 月收入变动幅度 · 元', [
        ['新签增加', 30000], ['扩容增加', 18000], ['降级减少', 2000], ['流失减少', 6000],
      ], teal),
      copy('流失与降级按减少额展示，两项合计抵减 ¥8,000。'),
      link(pricing, '查看套餐贡献 →'),
    ])),
    pair('月结核对', panel('收入对账', [
      widget('table', '6 月收入对账', [
        ['期初', '¥440,000  ·  738 家'],
        ['新签', '+¥30,000  ·  54 家'],
        ['存量调整', '+¥16,000  ·  扩容减降级'],
        ['流失', '−¥6,000  ·  12 家'],
        ['期末', '¥480,000  ·  780 家'],
      ]),
    ]), panel('指标说明', [
      widget('tabs', '指标口径', [
        ['月收入', '按月末有效订阅的月费汇总，年付合同按 12 个月分摊，排除一次性服务费。'],
        ['年化', '6 月末月收入 48 万元乘以 12，得到年化收入 576 万元，实际回款按账期确认。'],
        ['留存', '期初客户月底仍贡献 45 万元，除以期初的 44 万元，净收入留存率为 102.3%。'],
      ]),
      link(retention, '查看未来 30 天续费 →', true),
    ])),
  )

  compose(pricing, '团队版与企业版各贡献 18 万元，合计占月收入的四分之三。',
    planMix(),
    metrics(
      ['月均客单价', '¥615.38', '按 780 家计算'],
      ...plans.map((p): Metric => [p.name, money(p.price * p.accounts), p.accounts + ' 家付费客户']),
    ),
    pair('套餐对比', panel('付费分布', [
      widget('chart', '付费客户分布 · 家', plans.map((p) => [p.name, p.accounts]), teal),
      copy('基础版客户占 61.5%，收入占 25%。'),
    ]), panel('套餐单价', [
      widget('table', '月费 × 客户数', plans.map((p) => [p.name, money(p.price) + ' × ' + p.accounts + ' 家'])),
    ])),
    disclosure('查看升级测算', panel('升级情景', [
      widget('tabs', '假设 10 家客户升级 · 其他订阅不变', [
        ['基础转团队', '每家月费增加 ¥500，月收入增加 ¥5,000，合计 ¥485,000。'],
        ['团队转企业', '每家月费增加 ¥2,250，月收入增加 ¥22,500，合计 ¥502,500。'],
      ]),
      copy('以上为样例测算，未计入当月报表。'),
    ])),
  )

  compose(retention, '7 月 1 日至 30 日有 65 家客户到期，优先跟进 3 家高风险客户。',
    metrics(
      ['待续月费', money(due), '共 65 家'],
      ['已确认意向', '¥26,000', '金额占比 65%'],
      ['洽谈中', '¥10,000', '金额占比 25%', muted],
      ['高风险月费', '¥4,000', '金额占比 10%', amber],
    ),
    pair('续费分层', panel('高风险客户', [
      widget('table', '高风险清单 · 按到期日', [
        ['棱镜科技', '07/03  ·  企业版  ·  ¥3,000'],
        ['白鹭设计', '07/08  ·  团队版  ·  ¥750'],
        ['拾木社', '07/12  ·  基础版  ·  ¥250'],
      ]),
      copy('棱镜科技占风险月费的 75%，建议最先联系。', amber),
    ]), panel('到期分布', [
      widget('chart', '各套餐待续月费 · 元', plans.map((p) => [p.name, p.due * p.price]), ink),
      copy('基础版 40 家、团队版 20 家、企业版 5 家。确认意向的合同仍计入待续金额。'),
    ])),
    panel('客户跟进', [
      widget('accordion', '跟进记录与下一步', [
        ['棱镜科技  /  采购审批', '6 月 27 日采购要求补充合同附件。林溪负责在 7 月 1 日前核对签署版本，确认审批时间。'],
        ['白鹭设计  /  席位闲置', '近 30 天仅 3 个席位活跃。陈屿将在 7 月 4 日复盘使用情况，提供基础版降级方案。'],
        ['拾木社  /  付款失败', '6 月 29 日预扣失败。周宁将在 7 月 6 日联系账单管理员核实付款方式。'],
      ]),
      disclosure('查看风险敞口', group('全部流失情景', [
        title('若 3 家均未续费'),
        copy('其余客户月费不变时，月收入将降至 ¥476,000，年化收入减少 ¥48,000。'),
        link(overview, '返回收入总览 →', true),
      ], { background: fog, padding: 16, radius: 10 })),
    ]),
  )

  return {
    schemaVersion: 2,
    variables: [{ key: 'brand', value: '向量云' }],
    styleTokens: tokens.map((token) => ({ ...token })),
    pages,
  }
}
