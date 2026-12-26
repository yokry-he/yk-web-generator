import { blockNames, draftPlan, readPlan, type BlockSpec, type BlockType, type PageSpec, type Reference } from './creationPlan'
import type { DesignNode, DesignPage } from './model'
import { selectionStructure } from './selectionQuickAi'

// 只统计范围内的可见、可编辑内容，不记录父层、原文、链接、令牌值或业务数据。
export function siteContext(scope: Reference, pages: DesignPage[], page: DesignPage, selection: readonly string[]) {
  const wanted = new Set(selection)
  const sources = scope === 'project' ? pages : [page]
  const stats = { 标题: 0, 按钮: 0, 图表: 0, 表格: 0, 表单: 0, 预约: 0, 令牌绑定层: 0 }
  const layouts = new Map<string, number>()
  for (const source of sources) {
    const structure = selectionStructure(source, 'desktop')
    function visit(nodes: DesignNode[], inside: boolean) {
      nodes.forEach((node, index) => {
        if (node.locked || node.hidden || node.reusable) return
        const include = inside || wanted.has(node.id)
        if (include) {
          if (node.kind === 'heading') stats.标题++
          if (node.kind === 'button') stats.按钮++
          if (node.kind === 'form') stats.表单++
          if (node.kind === 'booking') stats.预约++
          if (node.widget?.kind === 'chart') stats.图表++
          if (node.widget?.kind === 'table') stats.表格++
          if (node.tokenRefs?.length) stats.令牌绑定层++
          const layout = node.kind === 'section' && structure(node, index).layout
          if (layout) layouts.set(layout, (layouts.get(layout) ?? 0) + 1)
        }
        if (node.kind === 'section') visit(node.children, include)
      })
    }
    visit(source.nodes, scope !== 'selection')
  }
  return { ...stats, 布局: Object.fromEntries(layouts) }
}

export const siteGoals = {
  auto: '按场景推荐',
  story: '初次到访 · 了解背景',
  browse: '比较选择 · 快速浏览',
  act: '目标明确 · 直接办理',
}
export type SiteGoal = keyof typeof siteGoals
export type SitePath = Exclude<SiteGoal, 'auto'>
export const sitePaths = {
  story: '首屏按钮逐页引导',
  browse: '首页分栏导航',
  act: '优先直达办理页',
}

export function describePlan(pages: PageSpec[]) {
  return {
    json: JSON.stringify({ pages }),
    lines: pages.flatMap((page, i) => page.blocks.map((block, j) => ({
      key: i + ':' + j,
      label: page.name + ' · ' + blockNames[block.kind],
      after: [block.title, block.description, ...(block.items ?? []).map((item) => item.label + '：' + item.value)]
        .filter(Boolean).join('\n'),
    }))),
  }
}

type Scene = 'portfolio' | 'service' | 'brand' | 'dashboard'

function sceneFor(text: string, context: ReturnType<typeof siteContext>): Scene {
  if (/看板|指标|图表|报表|明细|营收|分析|趋势|数据概览|设备清单/.test(text)) return 'dashboard'
  if (/预约|订座|服务|报价|预订|报名|申请/.test(text)) return 'service'
  if (/作品|案例|建筑|设计师|摄影/.test(text)) return 'portfolio'
  if (/产品|品牌|商城|商品/.test(text)) return 'brand'
  if (context.图表 || context.表格) return 'dashboard'
  if (context.预约) return 'service'
  return 'brand'
}

const guides = {
  portfolio: [
    ['如何筛选作品？', '先看项目的使用场景，再比较不同作品在材料、尺度和细节上的处理。'],
    ['如何讨论类似项目？', '记下喜欢的作品与具体细节，准备项目地点、使用需求和预期时间。'],
  ],
  service: [
    ['如何选择服务？', '先确认服务范围和交付内容，再核对所需时间与预算。'],
    ['咨询前需要准备什么？', '列出希望解决的问题、可选时间和需要提前说明的限制。'],
  ],
  brand: [
    ['如何挑选系列？', '从日常使用场景出发，比较系列之间的材质、规格与搭配方式。'],
    ['怎样确认细节？', '记下感兴趣的系列、具体用途与数量，便于进一步咨询。'],
  ],
  dashboard: [
    ['如何阅读趋势？', '先看指标单位和统计周期，再比较同一口径下相邻月份的变化。'],
    ['如何核对数据？', '按渠道查看明细，确认汇总范围与时间区间一致。页面数据仅为示例。'],
  ],
}

// 保留原提案的每个内容块。同类已有内容优先移到目标位置，满额时不挤掉用户内容。
function arrange(content: BlockSpec[], leading: BlockSpec[], limit: number) {
  const rest = [...content]
  const result: BlockSpec[] = []
  for (const block of leading) {
    const index = rest.findIndex((item) => item.kind === block.kind)
    if (index >= 0) result.push(...rest.splice(index, 1))
    else if (result.length + rest.length < limit) result.push(block)
  }
  return [...result, ...rest]
}

export function siteAlternatives(raw: string, instruction: string, goal: SiteGoal, context: ReturnType<typeof siteContext>,
  fromProposal = false) {
  const pages = readPlan(raw, 'pages')
  const blocks = pages.flatMap((page) => page.blocks)
  const find = (kind: BlockType) => blocks.find((block) => block.kind === kind)
  const scene = sceneFor([instruction, ...pages.map((page) => page.name),
    ...blocks.filter((b) => ['chart', 'table', 'booking'].includes(b.kind)).map((b) => blockNames[b.kind]),
  ].join(' '), context)
  const data = scene === 'dashboard'
  const fallback = (text: string) => readPlan(draftPlan('blocks', text, '站点'), 'blocks')[0].blocks[0]
  const nav: BlockSpec = find('nav') ?? { kind: 'nav', title: pages[0].name, description: '' }
  const intro: BlockSpec = {
    kind: 'hero', title: nav.title,
    description: data ? '从整体趋势到渠道表现，逐项核对经营指标。' : guides[scene][0][1],
  }
  const questions: BlockSpec = {
    kind: 'faq', title: data ? '指标口径' : '常见问题', description: '',
    items: guides[scene].map(([label, value]) => ({ label, value })),
  }
  const highlights: BlockSpec = data ? find('chart') ?? fallback('趋势图表')
    : find('features') ?? find('pricing') ?? {
      kind: 'features', title: scene === 'service' ? '服务流程' : '浏览指南', description: '',
      items: [
        { label: '明确需求', value: '从使用场景出发，列出必须满足的条件。' },
        { label: '比较选择', value: '对照服务范围、预算与时间，缩小候选范围。' },
        { label: '确认细节', value: '带上优先事项与尚未解决的问题，交流下一步安排。' },
      ],
    }
  const action = data ? find('table') ?? fallback('渠道明细')
    : find('booking') ?? find('contact') ?? fallback('联系表单')
  const preferred = goal !== 'auto' ? goal : data ? 'browse' : scene === 'service' ? 'act'
    : scene === 'portfolio' ? 'browse' : 'story'
  const separateAction = !data && pages.slice(1).some((page) => page.blocks.includes(action))
  const preview = highlights.kind === 'features' && highlights.items && pages.slice(1).some((page) => page.blocks.includes(highlights))
    ? { ...highlights, title: scene === 'portfolio' ? '作品选读' : '系列速览', items: highlights.items.slice(0, 2) }
    : highlights
  const paths: { key: SitePath; title: string; lead: BlockSpec[] }[] = [
    { key: 'story', title: data ? '概览解读' : '品牌叙事', lead: [intro, preview] },
    { key: 'browse', title: data ? '趋势优先' : '精选目录', lead: [preview, data ? action : questions] },
    { key: 'act', title: data ? '明细优先' : action.kind === 'booking' ? '预约直达' : '咨询直达',
      lead: [separateAction ? intro : action, questions] },
  ]
  const seen = new Set<string>()
  return paths.sort((a, b) => Number(b.key === preferred) - Number(a.key === preferred)).flatMap((path) => {
    const result = pages.map(({ name, blocks }, index) => {
      const navigation = blocks.filter((block) => block.kind === 'nav')
      const content = blocks.filter((block) => block.kind !== 'nav')
      if (!content.length) throw Error('每页至少需要一个非导航区块')
      if (!navigation.length && pages.length > 1 && content.length < 8) navigation.push(nav)
      let lead = index === 0 ? path.lead : []
      // 仅替换初次规则生成的通用封面，衍生已审阅的文案时不能丢弃原块。
      if (!index && !fromProposal && !lead.some((b) => b.kind === 'hero') && content[0].kind === 'hero')
        content.shift()
      if (index > 0 && path.key === 'story' && !content.some((b) => b.kind === 'hero' || b.kind === 'faq')) {
        const primary = content[0]
        const decision = ['contact', 'booking', 'table'].includes(primary.kind)
        const [title, description] = guides[scene][decision ? 1 : 0]
        lead = [{ kind: 'hero', title: primary.kind === 'booking' ? '选一个合适的时段' : title,
          description: primary.kind === 'booking' ? '先核对到访日期和时间，再填写预约信息。' : description }]
      }
      if (index > 0 && path.key === 'act' && content.some((b) => b.kind === action.kind)) {
        lead = [action, questions]
      }
      return { name, blocks: [...navigation, ...arrange(content, lead, 8 - navigation.length)] }
    })
    const signature = JSON.stringify(result.map((page) => page.blocks.map((block) => block.kind)))
    if (seen.has(signature)) return []
    seen.add(signature)
    const checked = readPlan(JSON.stringify({ pages: result }), 'pages')
    return [{ path: path.key, title: path.title, first: checked[0].blocks.map((b) => blockNames[b.kind]).join(' → '),
      ...describePlan(checked) }]
  })
}
