import type { BlockSpec, BlockType, PageSpec } from './creationPlan'
import type { DesignPage } from './model'

type MakeBlock = (kind: BlockType) => BlockSpec

export function equipmentBlock(name: string): BlockSpec | undefined {
  if (!/设备|资产/.test(name)) return
  if (/概览|看板|统计/.test(name))
    return { kind: 'chart', title: name, description: '按当前状态统计台数（示例数据）',
      items: [{ label: '可借', value: '18' }, { label: '借出', value: '6' }, { label: '维护', value: '2' }] }
  if (/清单|列表|明细|台账/.test(name))
    return { kind: 'table', title: name, description: '设备与可用数量（示例数据）',
      items: [{ label: '投影仪', value: '3 台' }, { label: '显示器', value: '15 台' }] }
}

// 只在没有指定页名时推断信息架构；显式清单仍由 creationPlan 校验。
export function inferSite(text: string, make: MakeBlock, count?: number): PageSpec[] {
  const booking = /预约|订座|预订/.test(text)
  const cafe = /咖啡|餐厅|餐饮|菜品/.test(text)
  const portfolio = /作品|摄影|案例|建筑|设计师/.test(text)
  const equipment = /(?:设备|资产)(?:管理|清单|借用|台账|概览)|借用设备/.test(text)
  const metrics = /看板|指标|趋势|营收|报表|分析|图表/.test(text)
  const pricing = /套餐|价[格目]|定价|报价/.test(text)
  const contact = /咨询|联系|表单|留言|申请|报名/.test(text)
  const nav = make('nav')
  const pages: PageSpec[] = []
  function add(name: string, ...blocks: BlockSpec[]) {
    pages.push({ name, blocks: [nav, ...blocks] })
  }
  if (equipment) {
    for (const name of ['设备概览', '设备清单']) add(name, equipmentBlock(name)!)
    add('借用申请', { kind: 'contact', title: '申请借用', description: '请填写设备、数量和归还日期，在留言中说明用途。' })
  } else if (metrics) {
    add('数据概览', make('hero'))
    add('指标趋势', make('chart'))
    add('渠道明细', make('table'))
  } else {
    add('首页', make('hero'))
    const title = cafe ? '到店菜单' : portfolio ? '精选作品' : booking || /服务/.test(text) ? '服务项目' : '产品系列'
    const catalogue = { ...make('features'), title }
    if (cafe) catalogue.items = [
      { label: '当日特选', value: '随季节更新，适合尝试不同口味。' },
      { label: '经典饮品', value: '按喜好的浓度和温度选择饮品。' },
      { label: '轻食搭配', value: '到店确认当天供应与过敏原信息。' },
    ]
    else if (portfolio) catalogue.items = [
      { label: '空间', value: '跟随自然光线，观察不同尺度下的材料与色彩。' },
      { label: '街区', value: '以街道和行人为线索，记录城市生活的节奏。' },
      { label: '静物', value: '从局部细节看形态和质地的变化。' },
    ]
    else if (booking || /服务/.test(text)) catalogue.items = [
      { label: '初次体验', value: '了解流程，沟通需求与可选时段。' },
      { label: '定制服务', value: '根据时间和预算，商定服务范围与交付方式。' },
    ]
    add(title, catalogue)
    if (pricing) add('价格方案', make('pricing'))
    if (portfolio && !booking && !pricing && (!count || count >= 4))
      add('关于我们', { kind: 'hero', title: '创作理念', description: '从现场观察出发，通过细节呈现每个项目独特的背景。' })
  }
  if (booking) add('在线预约', make('booking'))
  if (!equipment && (contact || (!metrics && !booking))) {
    const name = /报名/.test(text) ? '在线报名' : /申请/.test(text) ? '在线申请' : '联系咨询'
    add(name, { ...make('contact'), title: name })
  }
  if (/问答|须知|常见问题/.test(text) || booking) {
    const faq = make('faq')
    if (booking) faq.items = [
      { label: '如何选择时段？', value: '先核对日期与到访人数，再选择仍有名额的时段。' },
      { label: '如何更改预约？', value: '在原浏览器中取消已有预约，再选择新的时段。' },
    ]
    add('常见问题', faq)
  }

  const limit = count ?? 5
  // 页面预算不足时把其余业务区块并入最后一页，不能截掉预约、申请等终点。
  if (pages.length > limit) {
    const overflow = pages.splice(limit)
    pages[limit - 1].blocks.push(...overflow.flatMap((page) => page.blocks.slice(1)))
  }
  if (count && pages.length < count) {
    for (const kind of ['faq', 'contact', 'features', 'pricing'] as const) {
      if (pages.length === count) break
      if (!pages.some((page) => page.blocks.some((block) => block.kind === kind))) {
        const block = make(kind)
        add(block.title, block)
      }
    }
  }
  return pages
}

const purposes: Record<BlockType, string> = {
  nav: '站内导航', hero: '了解背景', features: '浏览与比较', pricing: '核对费用',
  faq: '确认规则', booking: '选择时段并预约', contact: '填写并提交表单',
  chart: '阅读指标', table: '核对明细',
}

// 规划摘要只含页名、枚举和本机规则。不可把项目名称、目标或真实记录随区块正文带入请求。
export function siteOutline(pages: PageSpec[], instruction = '') {
  const sitemap = pages.map(({ name, blocks }) => {
    const kinds = blocks.map((block) => block.kind)
    const tasks = new Set(kinds.filter((kind) => kind !== 'nav').map((kind) => purposes[kind]))
    return { name, kinds, task: [...tasks].join('、') }
  })
  const kinds = new Set(sitemap.flatMap((page) => page.kinds))
  const requirements: string[] = []
  if (kinds.has('booking')) requirements.push('顾客预约：时段、剩余名额与取消规则')
  if (kinds.has('contact')) {
    const loan = pages.some(page => page.blocks.some(b => b.kind === 'contact' && /借用/.test(b.title)))
    requirements.push(loan ? '借用申请：申请人、设备、数量、归还日期与审批人'
      : '访客表单：收集字段、接收人及回复流程')
  }
  if (kinds.has('table') || kinds.has('chart')) requirements.push('运营数据：来源、统计口径与查看权限')
  if (kinds.has('pricing')) requirements.push('定价：确认计费单位与方案权益')
  if (!requirements.length) requirements.push('内容：确认展示范围与素材授权')
  const integrations = ['登录', '支付', '审批', '库存', '退款', '短信'].filter(item => instruction.includes(item))
  if (integrations.length) requirements.push('需另行接入：' + integrations.join('、'))
  return { sitemap, requirements }
}

export function checkSiteOutline(plan: PageSpec[], reply: PageSpec[]) {
  if (reply.length !== plan.length || plan.some((page, i) => page.name !== reply[i].name))
    throw Error('回复的页名或顺序与站点地图不一致，请核对后重新生成')
  for (const [i, page] of plan.entries()) {
    if (page.blocks.map((block) => block.kind).join() !== reply[i].blocks.map((block) => block.kind).join())
      throw Error('「' + page.name + '」的区块与规划不一致，请核对后重新生成')
  }
}

// 从预演结果解析访问路径，兼顾名称避让、取消导航和页面排除后的重定向。
export function siteJourney(pages: DesignPage[], specs: PageSpec[]) {
  const names = new Map(pages.map((page) => ['#' + page.id, page.name]))
  return pages.map((page, i) => {
    const targets = new Set<string>()
    let navigation = false
    page.nodes.forEach((node, j) => {
      if (specs[i].blocks[j]?.kind === 'nav') {
        navigation = true
        return
      }
      for (const child of [node, ...node.children]) {
        const target = names.get(child.href ?? '')
        if (target && target !== page.name) targets.add(target)
      }
    })
    return { name: page.name, navigation, targets: [...targets] }
  })
}
