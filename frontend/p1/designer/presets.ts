import type { Project } from '../studio'
import type { DesignDoc, DesignNode, DesignPage, NodeKind, NodeStyle } from './model'
import { makeNode, validateDesign } from './engine'
import { blankPage } from './pages'
import { makeWidget } from './widgets'

function element(kind: NodeKind, text: string, style: NodeStyle = {}, mobile?: NodeStyle): DesignNode {
  const node = makeNode(kind)
  node.text = text
  node.style = style
  if (mobile) node.mobile = mobile
  return node
}
function group(label: string, children: DesignNode[], style: NodeStyle = {}, mobile?: NodeStyle): DesignNode {
  return { ...element('section', label, style, mobile), children }
}
function link(label: string, page: DesignPage, style: NodeStyle) {
  return { ...element('button', label, style), href: '#' + page.id }
}

function navigation(pages: DesignPage[], current: DesignPage) {
  const items = pages.slice(0, 4).map((page) =>
    link(page.name, page, {
      fontSize: 13,
      weight: 500,
      padding: 6,
      background: '#ffffff',
      color: page === current ? '#17241f' : '#526259',
    }),
  )
  return group(
    '页面导航',
    [
      element('text', '{{brand}}', { fontSize: 18, weight: 700, color: '#17241f' }),
      group('页面链接', items, { direction: 'row', align: 'center', gap: 12 }, { gap: 2 }),
    ],
    { direction: 'row', align: 'center', justify: 'space-between', padding: 20, gap: 16, background: '#ffffff' },
    { direction: 'column', gap: 6, padding: 12 },
  )
}

function website(project: Project, pages: DesignPage[], page: DesignPage) {
  const { cover } = project
  const cafe = cover === 'cafe'
  const interiors = cover === 'form'
  const first = pages[0] === page
  const title = cafe ? '把清晨，留给一杯咖啡。' : interiors ? '日常里的好设计' : project.name
  const copy = cafe
    ? '手冲单品、当季甜点与靠窗的位置。'
    : interiors
      ? '用自然材质和简洁线条，重新理解家的尺度。'
      : cover === 'mountain'
        ? '在山林与城市之间，探索建筑与自然的关系。'
        : project.goal
  const action = first ? (cafe ? pages.find((p) => p.name === '预约日历') : pages[1]) : pages[0]
  const content = [
    element(
      'heading',
      first ? title : page.name,
      { weight: 600, fontSize: first ? 44 : 34, color: '#ffffff' },
      { fontSize: 28 },
    ),
    element('text', first ? copy : project.name, { fontSize: 16, color: '#ffffff' }, { fontSize: 14 }),
  ]
  if (action && action !== page)
    content.push(
      link(first ? (cafe ? '预约到店' : action.name) : '返回' + action.name, action, {
        padding: 14,
        radius: 5,
        fontSize: 14,
        background: '#ffffff',
        color: '#1e2924',
      }),
    )
  const hero = group(
    first ? '首屏封面' : '页面横幅',
    content,
    {
      minHeight: first ? 408 : 240,
      padding: 44,
      align: 'start',
      justify: 'center',
      gap: 18,
      backgroundImage: cafe || interiors ? cover : 'hero',
    },
    { padding: 22, minHeight: first ? 332 : 200 },
  )
  if (cafe && page.name === '预约须知' && !first) {
    const calendar = pages.find((item) => item.name === '预约日历')
    const notes: [string, string][] = [
      ['开放时段', '每天开放次日到店预约，所有时段以北京时间为准。'],
      ['确认与到店', '每次预约保留一位。提交后请等待门店确认，到店时出示预约记录。'],
      ['变更安排', '使用预约时的浏览器打开预约日历，查看或取消预约。改期请先取消再选新时段。'],
    ]
    const items = notes.map(([title, text]) =>
      group(
        title,
        [
          element('heading', title, { fontSize: 20, weight: 600 }),
          element('text', text, { fontSize: 16, color: '#41534a' }),
        ],
        { gap: 12, padding: 20, background: '#f2f6f4', radius: 8 },
      ),
    )
    const guide = group(
      '到店安排',
      items,
      { columns: 3, padding: 32, gap: 18 },
      { columns: 1, padding: 18, gap: 12 },
    )
    if (calendar)
      return [
        hero,
        guide,
        group(
          '预约入口',
          [
            link('查看时段与预约记录', calendar, {
              padding: 14,
              radius: 6,
              background: '#285844',
              color: '#ffffff',
            }),
          ],
          { align: 'center', padding: 20 },
        ),
      ]
    return [hero, guide]
  }
  if (!first) return [hero]
  const gallery = group(
    '内容展示',
    [
      element('heading', cafe ? '店内时光' : interiors ? '空间灵感' : '精选作品', { fontSize: 24, weight: 600 }),
      group(
        '图片组合',
        ['cabin', 'museum'].map((asset, index) => ({
          ...element('image', index ? '庭院与光线' : '木色室内', { width: 50, radius: 4 }, { width: 100 }),
          asset,
        })),
        { direction: 'row', gap: 16 },
        { direction: 'column' },
      ),
    ],
    { padding: 32, gap: 20 },
    { padding: 20 },
  )
  return [hero, gallery]
}

function workspace(project: Project, page: DesignPage, first: boolean) {
  const stats =
    project.cover === 'pulse'
      ? [
          ['营业收入', '¥ 84,620'],
          ['访问次数', '12,806'],
          ['新增客户', '326'],
        ]
      : project.data.slice(0, 3).map((label, i) => [label, ['12', '48', '6'][i]])
  const rows = stats.map(([name, value], i) =>
    group(
      name,
      [
        element('text', name, { color: '#4e5568', fontSize: 14 }),
        element('heading', value, { fontSize: 28, weight: 600, color: '#24273b' }),
      ],
      { background: ['#eeeaff', '#ddf4eb', '#ffeedc'][i], width: 100, gap: 12, padding: 24, radius: 8 },
    ),
  )
  const items = [
    element('heading', page.name, { fontSize: 30, weight: 600 }, { fontSize: 24 }),
    element('text', project.goal, { color: '#5b6477', fontSize: 15 }),
  ]
  if (first && rows.length)
    items.push(group('示例指标', rows, { direction: 'row', gap: 14 }, { direction: 'column' }))
  return [
    group('页面概览', items, { padding: 32, gap: 20, minHeight: 340, background: '#f7f9fc' }, { padding: 18 }),
  ]
}

export const blockOptions = [
  { kind: 'hero', title: '首屏封面', category: '常用' },
  { kind: 'features', title: '三栏优势', category: '常用' },
  { kind: 'contact', title: '联系表单', category: '常用' },
  { kind: 'gallery', title: '作品展廊', category: '展示' },
  { kind: 'event', title: '活动日程', category: '展示' },
  { kind: 'report', title: '运营简报', category: '展示' },
  { kind: 'pricing', title: '方案对比', category: '服务' },
  { kind: 'booking', title: '到店预约', category: '服务' },
  { kind: 'help', title: '参观指南', category: '服务' },
] as const
export type BlockKind = (typeof blockOptions)[number]['kind']
export const blockCategories = [...new Set(blockOptions.map((item) => item.category))]

function scene(kind: Exclude<BlockKind, 'hero' | 'features' | 'contact'>) {
  const title = blockOptions.find((item) => item.kind === kind)!.title
  const heading = (text: string) =>
    element('heading', text, { fontSize: 30, color: '#182d29', weight: 600 }, { fontSize: 24 })
  const note = (text: string) => element('text', text, { fontSize: 15, color: '#496058', lineHeight: 1.65 })
  const split = (children: DesignNode[], background = '#f1f6f4') =>
    group(title, children, { columns: 2, padding: 32, gap: 24, align: 'start', background },
      { columns: 1, padding: 16, gap: 16 })

  switch (kind) {
    case 'gallery':
      return split([
        group('展览前言', [
          element('text', '空间摄影 / 夏季特辑', { color: '#95542f', fontSize: 14, weight: 600 }),
          heading('在林间，寻找光的形状'),
          note('沿山谷向北，记录木构、玻璃与自然交界的三个瞬间。'),
        ], { gap: 16, self: 'center' }),
        makeWidget('carousel'),
      ], '#fbf7f2')
    case 'event': {
      const form = makeNode('form')
      form.text = '报名参加开放日'
      form.form = {
        fields: form.form!.fields.slice(0, 2), submit: '提交报名', success: '已收到报名，感谢参与！',
      }
      form.style = { padding: 20, gap: 16, background: '#ffffff', radius: 8 }
      return split([
        group('开放日', [heading('周末开放日'), note('周六 10:00 开馆 · 一层大厅集合'), makeWidget('table')], { gap: 14 }),
        form,
      ], '#eef3fb')
    }
    case 'report':
      return split([
        group('本月摘要', [
          note('四月 · 场馆到访'), heading('1,560 人次'),
          element('divider', '分隔线'),
          note('本月举办六场工作坊，周末下午为到访高峰。'),
        ], { gap: 14, padding: 20, radius: 8, background: '#dff2e9', self: 'stretch', justify: 'center' }),
        makeWidget('chart'),
      ], '#ffffff')
    case 'pricing':
      return split(['体验计划', '团队计划'].map((name, index) => {
        const detail = group('权益明细', [
          note(index ? '含 5 个成员席位、每月两次专属辅导。' : '含个人席位、基础课程和每月公开答疑。'),
        ])
        detail.hidden = true
        const button = element('button', '查看或收起权益', {
          color: '#ffffff', background: index ? '#3059ae' : '#28614d', radius: 6, padding: 12,
        })
        button.toggleTarget = detail.id
        return group(name, [note(name), heading(index ? '¥ 299 / 月' : '¥ 69 / 月'), button, detail], {
          padding: 22, gap: 16, radius: 8, background: index ? '#edf3ff' : '#edf7ee',
        })
      }), '#ffffff')
    case 'booking':
      return split([
        group('到店信息', [
          { ...element('image', '木屋工作室入口', { radius: 6, width: 100 }), asset: 'cabin' },
          heading('预约到店体验'), note('林荫路 18 号 · 每个时段限一人，请提前十分钟到店。'),
        ], { gap: 14 }),
        makeNode('booking'),
      ])
    case 'help':
      return split([makeWidget('tabs'), makeWidget('accordion')])
  }
}

// 预设只负责构造普通图层；插入后不依赖模板，也不限制用户重排或拆分。
export function makeBlock(
  kind: BlockKind,
  project: Pick<Project, 'name' | 'goal'>,
  doc: DesignDoc,
  page: DesignPage,
): DesignNode {
  if (kind === 'hero') {
    const brand = doc.variables?.some((v) => v.key === 'brand') ? '{{brand}}' : project.name
    const target = doc.pages.find((p) => p.id !== page.id)
    const items = [
      element('text', brand, { fontSize: 15, weight: 600, color: '#ffffff' }),
      element(
        'heading',
        '让好想法，落在实处。',
        { fontSize: 48, weight: 600, color: '#ffffff' },
        { fontSize: 28 },
      ),
      element(
        'text',
        project.goal || '从第一张草图到最终交付，和你一起把想法变成作品。',
        { fontSize: 17, color: '#ffffff' },
        { fontSize: 15 },
      ),
    ]
    if (target)
      items.push(
        link(target.name, target, {
          background: '#ffffff',
          color: '#17241f',
          weight: 600,
          fontSize: 14,
          radius: 6,
          padding: 14,
        }),
      )
    return group(
      '首屏封面',
      items,
      { minHeight: 420, justify: 'center', align: 'start', gap: 20, padding: 48, backgroundImage: 'hero' },
      { padding: 22, gap: 14, minHeight: 340 },
    )
  }
  if (kind === 'features') {
    const features = [
      ['理解需求', '从用户的真实场景出发，找到最值得解决的问题。', '#326650', '#ebf6ee'],
      ['打磨方案', '通过原型验证关键流程，让每一步都自然顺畅。', '#845023', '#fcf2e5'],
      ['持续交付', '关注上线后的每一次反馈，和产品一起成长。', '#345994', '#edf3fc'],
    ]
    return group(
      '三栏优势',
      features.map(([name, copy, ink, background], i) =>
        group(
          name,
          [
            element('text', '0' + (i + 1), { color: ink, fontSize: 14, weight: 600 }),
            element('heading', name, { fontSize: 23, weight: 600, color: '#1b2826' }),
            element('text', copy, { fontSize: 15, color: '#485851' }),
          ],
          { padding: 24, gap: 12, radius: 8, background },
          { padding: 18 },
        ),
      ),
      { columns: 3, padding: 32, gap: 18 },
      { columns: 1, padding: 18, gap: 12 },
    )
  }
  if (kind !== 'contact') return scene(kind)
  return group(
    '联系表单',
    [
      group(
        '联系信息',
        [
          element('heading', '聊聊你的项目', { fontSize: 32, weight: 600 }, { fontSize: 24 }),
          element('text', '留下联系方式和初步想法，我们会尽快回复。', { fontSize: 16, color: '#53655f' }),
        ],
        { gap: 14 },
      ),
      {
        ...makeNode('form'),
        text: '联系信息',
        style: { background: '#ffffff', radius: 8, padding: 24, shadow: 'sm' },
        mobile: { padding: 16 },
      },
    ],
    { columns: 2, align: 'start', padding: 40, gap: 28, background: '#f2f6f4' },
    { columns: 1, padding: 18, gap: 20 },
  )
}

function withBooking(page: DesignPage): DesignPage {
  return { ...page, nodes: [...page.nodes, makeNode('booking')] }
}

export function startDesign(project: Project): DesignDoc {
  if (project.design) {
    const doc = project.design
    if (doc.schemaVersion !== 1) return doc
    // v1 在预览时额外渲染预约日历；仅迁移一次，v2 删除后不能自动复活。
    validateDesign(doc)
    const legacy = project.cover === 'cafe' && doc.pages.find((p) => p.name === '预约日历')
    if (!legacy) return { ...doc, schemaVersion: 2 }
    let count = 0,
      exists = false
    function scan(node: DesignNode) {
      count++
      if (node.kind === 'booking') exists = true
      node.children.forEach(scan)
    }
    doc.pages.forEach((page) => page.nodes.forEach(scan))
    if (!exists && count >= 1000) return doc
    return {
      ...doc,
      schemaVersion: 2,
      pages: doc.pages.map((p) => (p === legacy && !exists ? withBooking(p) : p)),
    }
  }
  const pages = project.pages.map(blankPage)
  if (project.cover !== 'custom' || project.goal) {
    const site = project.kind === '品牌官网' || project.cover === 'cafe'
    for (const page of pages)
      page.nodes = [
        navigation(pages, page),
        ...(site ? website(project, pages, page) : workspace(project, page, page === pages[0])),
      ]
  }
  return {
    schemaVersion: 2,
    variables: [{ key: 'brand', value: project.name }],
    pages: pages.map((p) => (project.cover === 'cafe' && p.name === '预约日历' ? withBooking(p) : p)),
  }
}
