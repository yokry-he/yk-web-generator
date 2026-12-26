import type { Project } from '../studio'
import { checkBlueprintText } from '../blueprintText'
import { buildCreationPages } from './creationLayers'
import { equipmentBlock } from './sitePlanning'
import { planRequest, readPlan, type BlockSpec, type PageSpec } from './creationPlan'
import { validateDesign } from './engine'
import type { DesignDoc } from './model'

function prose(text: string) {
  if (typeof text !== 'string' || [...text].length > 600) throw Error('目标、规则和创作要求各限 600 字')
  const line = text.replace(/\r?\n/g, ' ').trim()
  checkBlueprintText(line)
  return line
}

function tag(text: string, limit: number) {
  if (typeof text !== 'string' || !text.trim() || text !== text.trim() || [...text].length > limit)
    throw Error('蓝图名称须为 1 至 ' + limit + ' 字且不能含首尾空格')
  if (/[\u2028\u2029]|^(?:__proto__|constructor|prototype)$/iu.test(text)) throw Error('请使用有效的单行名称')
  checkBlueprintText(text)
  return text
}

// 创建步骤由调用方控制。摘要也可能没有 design，不能将它当作待创建的蓝图。
function blueprint(plan: Project) {
  if (plan.design !== undefined) throw Error('项目已有设计，不能覆盖原稿')
  if (plan.summaryOnly || plan.revision !== undefined || plan.archived)
    throw Error('只能为新建项目生成页面')
  if (!Array.isArray(plan.pages) || !plan.pages.length || plan.pages.length > 5)
    throw Error('每次只能为 1 至 5 个蓝图页面生成设计')
  const pages = Array.from(plan.pages, (name) => tag(name, 32))
  if (new Set(pages).size !== pages.length) throw Error('蓝图页面名称不能重复')
  function tags(values: string[]) {
    if (!Array.isArray(values) || values.length > 40) throw Error('角色和数据对象各限 40 个名称')
    return Array.from(values, (text) => tag(text, 60))
  }
  // 避免展开整个 Project；数据对象只取名称，不读取记录、身份或其他项目配置。
  const reference = {
    name: tag(plan.name, 100),
    kind: tag(plan.kind, 60),
    goal: prose(plan.goal),
    pages,
    roles: tags(plan.roles),
    data: tags(plan.data),
    rules: prose(plan.rules),
  }
  const brandTitle = [...reference.name].slice(0, 60).join('').trimEnd()
  return { reference, brandTitle, cover: plan.cover, booking: bookingPage(pages, plan.cover) }
}

type Blueprint = ReturnType<typeof blueprint>

// 描述和手动配置同样能产生预约日历；空白项目虽也叫业务应用，却没有预约流程。
function bookingPage(pages: string[], cover: Project['cover']) {
  const calendar = pages.findIndex((name) => /预约日历|预约时段|订座日历/.test(name))
  if (calendar >= 0) return calendar
  const action = pages.findIndex((name) => /预约|订座/.test(name) && !/须知|说明|记录|管理/.test(name))
  if (action >= 0) return action
  return cover === 'cafe' ? 0 : -1
}

export function blueprintPageRequest(plan: Project, instruction: string): string {
  const { reference, booking } = blueprint(plan)
  const requirements = [
    prose(instruction),
    '严格按参考资料 pages 的原名和原顺序逐页生成，不增删、改名、合并或重复页面。每页至少一个非导航区块。',
    '不同页面围绕各自用途创作。列表类区块必须提供相关 items，图表和表格仅用注明为示例的数据，不编造真实业务记录或联系方式。',
    booking < 0 ? '不要加入 booking 区块。' : '仅在第 ' + (booking + 1) + ' 页放置一个 booking 预约区块。',
  ]
  return planRequest('pages', requirements.join('\n'), reference)
}

function dashboard(name: string): BlockSpec {
  if (/渠道|来源/.test(name))
    return {
      kind: 'table', title: name, description: '三月各渠道访问量（示例数据）',
      items: [
        { label: '直接访问', value: '1130' },
        { label: '搜索引擎', value: '680' },
        { label: '社交分享', value: '320' },
      ],
    }
  if (/报表|明细|清单/.test(name))
    return {
      kind: 'table', title: name, description: '三月经营汇总（示例数据）',
      items: [
        { label: '营业收入', value: '84,620 元' },
        { label: '访问次数', value: '2130' },
        { label: '新增客户', value: '326' },
      ],
    }
  return {
    kind: 'chart', title: name, description: '第一季度每月访问次数（示例数据）',
    items: [
      { label: '一月', value: '1280' },
      { label: '二月', value: '1860' },
      { label: '三月', value: '2130' },
    ],
  }
}

function catalogue(cover: Project['cover']) {
  if (cover === 'mountain')
    return [
      { label: '林间小屋', value: '沿山势架起木平台，让起居空间与林间步道相接。' },
      { label: '庭院美术馆', value: '展厅围绕内院展开，借天井为作品引入漫射光。' },
      { label: '溪畔书屋', value: '临水的长窗把溪谷景色带到阅读桌前。' },
    ]
  if (cover === 'form')
    return [
      { label: '栖木座椅', value: '弧形靠背与编织坐面，为餐桌留一把轻巧的椅子。' },
      { label: '折光灯具', value: '层叠灯罩过滤直射光，适合床头和阅读角。' },
      { label: '留白收纳', value: '高低柜体自由组合，适应玄关与客厅的不同尺度。' },
    ]
  return [
    { label: '当季新品', value: '收录本季首次亮相的新品。' },
    { label: '经典系列', value: '从历年系列中挑选的代表作。' },
    { label: '限定合作', value: '与独立创作者共同推出的特别系列。' },
  ]
}

function pageContent({ reference, cover, booking, brandTitle }: Blueprint, name: string, index: number): BlockSpec {
  if (index === booking)
    return { kind: 'booking', title: name, description: '选择到店时段，提交后可在这里查看或取消预约。' }
  if (booking >= 0 && /须知|指南|问答|说明/.test(name))
    return {
      kind: 'faq', title: name, description: '',
      items: [
        { label: '如何选择到店时间？', value: '在「' + reference.pages[booking] + '」选择仍有名额的时段。' },
        { label: '如何更改时间？', value: '使用原浏览器取消预约，再选择新时段。' },
      ],
    }
  const equipment = equipmentBlock(name)
  if (equipment) return equipment
  if (/申请|报名/.test(name))
    return { kind: 'contact', title: name, description: '填写联系方式与具体需求，提交前请核对信息。' }
  if (/联系|留言|咨询/.test(name))
    return { kind: 'contact', title: name, description: '留下邮箱和想了解的内容，我们将通过邮件回复。' }
  if (reference.kind === '数据看板' || /看板|报表|渠道分析|数据概览/.test(name)) return dashboard(name)
  if (/产品|系列|作品|案例/.test(name))
    return { kind: 'features', title: name, description: '', items: catalogue(cover) }
  const home = /^(首页|主页)$/.test(name)
  const title = home ? brandTitle : name
  let description = index === 0 || home ? reference.goal : ''
  if (/关于|品牌故事/.test(name)) {
    if (cover === 'mountain') description = '我们从场地的坡度、光线与风向出发，设计与山林相伴的建筑。'
    else if (cover === 'form') description = '从木材的触感到室内的光线，我们为日常起居设计耐用的家具。'
    else description = reference.goal
  }
  return { kind: 'hero', title, description: [...description].slice(0, 240).join('') }
}

export function draftBlueprintPages(plan: Project): string {
  const context = blueprint(plan)
  const { reference } = context
  const pages = reference.pages.map((name, i) => {
    const blocks = [pageContent(context, name, i)]
    if (reference.pages.length > 1)
      blocks.unshift({ kind: 'nav', title: context.brandTitle, description: '' })
    return { name, blocks }
  })
  const raw = JSON.stringify({ pages })
  readBlueprintPages(context, raw)
  return raw
}

function readBlueprintPages({ reference, booking, brandTitle }: Blueprint, raw: string): PageSpec[] {
  if (typeof raw !== 'string') throw Error('请提供完整的页面提案 JSON')
  const pages = readPlan(raw, 'pages')
  if (pages.length !== reference.pages.length || pages.some((page, i) => page.name !== reference.pages[i]))
    throw Error('提案的页面数量、页名和顺序必须与蓝图完全一致')

  // readPlan 会去掉首尾空格，JSON.parse 会覆盖重名字段。仅对已通过结构和大小校验的
  // 提案核对原始页名与字段数；字符串内的冒号不是字段分隔符。
  let fields = raw.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1
  JSON.parse(raw, (key, value) => {
    if (typeof value === 'string') {
      if (key === 'name' && value !== value.trim()) throw Error('页名必须与蓝图原名一致')
      checkBlueprintText(value)
    } else if (!Array.isArray(value)) fields -= Object.keys(value).length
    return value
  })
  if (fields !== 0) throw Error('页面提案包含重复字段')

  return pages.map(({ name, blocks }, index) => {
    const count = blocks.filter((block) => block.kind === 'booking').length
    if (booking < 0 && count) throw Error('非预约项目不能添加预约组件')
    if (count !== (booking === index ? 1 : 0))
      throw Error('请只在「' + reference.pages[booking] + '」放置一个预约组件')
    const nav = blocks.find((block) => block.kind === 'nav')
    const content = blocks.filter((block) => block.kind !== 'nav')
    if (!content.length) throw Error('每页至少需要一个非导航区块')
    // 空列表会触发设计器的通用示例，例如展馆问答中的预约说明，不适合直接写入新项目。
    if (content.some((b) => ['features', 'pricing', 'faq', 'chart', 'table'].includes(b.kind) && !b.items))
      throw Error('请为产品展示、价格方案、问答、图表和表格提供对应的列表内容（items）')
    // 模板变量只能由本机插入，外部提案既不能传变量，也不能指定链接或页面 ID。
    if (nav || pages.length > 1)
      content.unshift(nav && nav.title !== brandTitle ? nav : { kind: 'nav', title: '{{brand}}', description: '' })
    return { name, blocks: content }
  })
}

export function buildBlueprintDesign(plan: Project, raw: string): DesignDoc {
  const context = blueprint(plan)
  const { name } = context.reference
  const specs = readBlueprintPages(context, raw)
  const doc: DesignDoc = { schemaVersion: 2, variables: [{ key: 'brand', value: name }], pages: [] }
  doc.pages = buildCreationPages(specs, doc, name)
  validateDesign(doc)
  return doc
}
