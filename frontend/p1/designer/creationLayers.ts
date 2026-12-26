import type { DesignDoc, DesignNode, DesignPage, Command, NodeStyle } from './model'
import { applyCommand, makeNode, locate } from './engine'
import { blankPage } from './pages'
import { makeWidget } from './widgets'
import { makeBlock } from './presets'
import type { BlockSpec, BlockType, CreationMode, PageSpec } from './creationPlan'
import { creationLooks, styleCreationBlock, type CreationLook } from './creationLooks'
import { linkCreationStyles } from './creationLayersTokens'
import type { SitePath } from './creationSite'

function section(text: string, children: DesignNode[], style: NodeStyle = {}, mobile: NodeStyle = {}): DesignNode {
  return {
    ...makeNode('section'),
    text,
    children,
    style: { gap: 16, padding: 32, ...style },
    mobile: { padding: 18, gap: 12, ...mobile },
  }
}
function label(text: string, style: NodeStyle = {}, heading = false): DesignNode {
  return {
    ...makeNode(heading ? 'heading' : 'text'),
    text,
    style: { fontSize: heading ? 28 : 15, weight: heading ? 600 : 400, ...style },
  }
}
const tiers = [
  { label: '入门版', value: '免费 · 个人探索' },
  { label: '专业版', value: '¥ 69 / 月 · 独立创作' },
  { label: '团队版', value: '按需报价 · 团队协作' },
]
const features = [
  { label: '设计', value: '从草图到可交互原型。' },
  { label: '协作', value: '共享资源，统一设计标准。' },
  { label: '交付', value: '发布后仍可持续更新。' },
]

function build(spec: BlockSpec, pages: DesignPage[], page: DesignPage, doc: DesignDoc, brand: string): DesignNode {
  const { kind, title, description, items } = spec
  if (kind === 'nav') {
    const links = pages.map(
      (target): DesignNode => ({
        ...makeNode('button'),
        text: target.name,
        href: '#' + target.id,
        style: {
          fontSize: 14,
          padding: 6,
          weight: 500,
          color: target.id === page.id ? '#1d4ed8' : '#394962',
          background: '#ffffff',
        },
      }),
    )
    return section(
      '页面导航',
      [
        label(title, { fontSize: 18, weight: 700, color: '#162439' }),
        section(
          '页面链接',
          links,
          { direction: 'row', align: 'center', gap: 8, padding: 0, wrap: true },
          { padding: 0, gap: 4 },
        ),
      ],
      {
        direction: 'row',
        justify: 'space-between',
        align: 'center',
        wrap: true,
        padding: 20,
        background: '#ffffff',
      },
      { direction: 'column', align: 'start' },
    )
  }
  if (kind === 'hero') {
    const node = makeBlock('hero', { name: brand, goal: description }, { ...doc, pages }, page)
    node.children[1].text = title
    if (!description) node.children.splice(2, 1)
    if (brand === title || !brand) node.children.shift()
    // 内页保留标题与路径，避免每一页重复首页大封面。
    if (page !== pages[0]) {
      delete node.style.backgroundImage
      node.style = { ...node.style, background: '#193e38', minHeight: 220, padding: 32 }
      node.mobile = { padding: 18, minHeight: 160 }
    }
    return node
  }
  if (kind === 'contact') {
    const form = makeBlock('contact', { name: brand, goal: '' }, doc, page)
    form.children[0].children[0].text = title
    if (description) form.children[0].children[1].text = description
    const config = form.children[1].form!
    if (/申请|报名/.test(title)) {
      const action = title.includes('报名') ? '报名' : '申请'
      form.children[1].text = title
      config.submit = '提交' + action
      config.success = '已收到你的' + action
      if (/借用/.test(title)) config.fields.splice(2, 0,
        ...['设备名称', '数量', '归还日期'].map((label) =>
          ({ id: crypto.randomUUID(), label, kind: 'text' as const, required: true })))
    }
    return form
  }
  const content = [label(title, { color: '#192638' }, true)]
  if (description) content.push(label(description, { color: '#475569' }))
  if (kind === 'features' || kind === 'pricing') {
    const cards = (items ?? (kind === 'pricing' ? tiers : features)).map(({ label: name, value }, i) => {
      const primary = kind === 'pricing' && i === 1
      return section(
        name,
        [
          label('0' + (i + 1), { fontSize: 13, color: primary ? '#a7f3d0' : '#166555', weight: 600 }),
          label(name, { fontSize: 21, color: primary ? '#ffffff' : '#182a39' }, true),
          label(value, { color: primary ? '#f1fffa' : '#415361' }),
        ],
        {
          background: primary ? '#193e38' : ['#edf6f2', '#edf3fd', '#fff4e9'][i % 3],
          padding: 22,
          gap: 12,
          radius: 8,
        },
      )
    })
    content.push(
      section('方案列表', cards, { columns: Math.min(cards.length, 3), padding: 0 }, { columns: 1, padding: 0 }),
    )
  } else if (kind === 'booking') content.push(makeNode('booking'))
  else {
    const widget = makeWidget(kind === 'faq' ? 'accordion' : kind)
    widget.text = title
    if (items) widget.widget!.items = items.map((i) => ({ ...i }))
    content.shift()
    content.push(widget)
  }
  return section(title, content, { background: '#ffffff', gap: 20 })
}

export type EntryMode = 'none' | 'home' | 'link'

// 只在分配页面 ID、完成勾选和视觉处理之后调整新页的原生导航。不接受提案里的目标 ID。
function connectSite(pages: DesignPage[], specs: PageSpec[], path: SitePath, look: CreationLook) {
  const targetFor = (kind: BlockType) =>
    pages.find((_, i) => specs[i].blocks.some((block) => block.kind === kind))
  const action = targetFor('booking') ?? targetFor('contact') ?? targetFor('table')
  pages.forEach((page, i) => {
    const target = path === 'act' && action && action !== page ? action
      : path === 'browse' ? pages[0] : pages[(i + 1) % pages.length]
    let linked = false
    page.nodes.forEach((node, j) => {
      const kind = specs[i].blocks[j].kind
      if (path === 'browse' && !i && kind === 'nav') {
        const links = node.children[1]
        node.style = { ...node.style, direction: 'column', align: 'stretch' }
        node.mobile = { ...node.mobile, align: 'stretch' }
        links.style = { columns: pages.length === 4 ? 2 : Math.min(3, pages.length), gap: 10, padding: 0 }
        links.mobile = { columns: 1, padding: 0, gap: 6 }
        for (const link of links.children) {
          link.style = { ...link.style, widthMode: 'fill', padding: 16, fontSize: 18, borderWidth: 1,
            borderColor: link.style.color, textAlign: 'center' }
          link.mobile = { padding: 10, fontSize: 15 }
        }
      }
      if (kind !== 'hero') return
      const button = node.children.find((child) => child.kind === 'button')
      if (!button || target === page) return
      button.text = target.name
      button.href = '#' + target.id
      linked = true
    })
    // 目录、问答等没有首屏的页面也应能继续访问。独立按钮不干扰表单及网格结构。
    if (!linked && path !== 'browse' && (path === 'story' || (action && action !== page))) {
      const { ink, paper } = creationLooks[look]
      page.nodes.push({ ...makeNode('button'), text: target.name, href: '#' + target.id,
        style: { background: ink, color: paper, padding: 16, weight: 600, widthMode: 'fill' } })
    }
  })
}

// 先分配全部页面 ID，用户取消某一页后重新解析导航，不能留下指向未采纳页面的链接。
export function buildCreationPages(specs: PageSpec[], doc: DesignDoc, brand: string): DesignPage[] {
  const names = new Set(doc.pages.map((p) => p.name.trim()))
  const pages = specs.map(({ name }) => {
    let unique = name
    for (let i = 2; names.has(unique); i++) unique = name + ' ' + i
    names.add(unique)
    return blankPage(unique)
  })
  for (const [i, page] of pages.entries())
    page.nodes = specs[i].blocks.map((spec) => build(spec, pages, page, doc, brand))
  return pages
}

export function buildCreation(
  specs: PageSpec[],
  mode: CreationMode,
  doc: DesignDoc,
  current: DesignPage,
  brand: string,
  selection: readonly string[],
  entry: EntryMode = 'none',
  look: CreationLook = 'original',
  linkStyles = false,
  path?: SitePath,
) {
  if (!specs.length || specs.some((p) => !p.blocks.length)) throw Error('请至少选择一个区块')
  if (mode === 'pages' && specs.some((p) => p.blocks.every((block) => block.kind === 'nav')))
    throw Error('每页至少选择一个非导航区块，或排除整页')
  const pages = mode === 'pages' ? buildCreationPages(specs, doc, brand) : [blankPage(current.name)]
  const commands: Command[] = []
  if (mode === 'pages') {
    for (const page of pages) commands.push({ type: 'addPage', page })
    if (entry === 'home') commands.push({ type: 'movePage', id: pages[0].id, index: 0 })
    if (entry === 'link')
      commands.push({
        type: 'insert',
        node: { ...makeNode('button'), text: pages[0].name, href: '#' + pages[0].id },
        to: { parentId: null, index: current.nodes.length },
      })
  } else {
    let root = selection.length === 1 ? locate(current.nodes, selection[0]) : undefined
    while (root?.parent) root = root.parent
    const at = root ? root.index + 1 : current.nodes.length
    const targets = [current, ...doc.pages.filter((p) => p.id !== current.id)].slice(0, 5)
    pages[0].nodes = specs[0].blocks.map((spec) => build(spec, targets, current, doc, brand))
    pages[0].nodes.forEach((node, i) =>
      commands.push({ type: 'insert', node, to: { parentId: null, index: at + i } }),
    )
  }
  // 批量命令与预览共用本次新建的区块。追加时预览页只是临时容器，导航仍以当前页为准。
  if (look !== 'original') {
    for (const [i, page] of pages.entries()) {
      const activeId = mode === 'pages' ? page.id : current.id
      page.nodes.forEach((node, j) => styleCreationBlock(node, specs[i].blocks[j].kind, activeId, look))
    }
  }
  if (mode === 'pages' && path && pages.length > 1) connectSite(pages, specs, path, look)
  // 视觉方向决定最终字段值。useDocument 依据首条 addPage 跳页，
  // 令牌放在批次末尾，由引擎在整批完成后统一校验新页引用。
  const styles = linkStyles && mode === 'pages' && pages.length > 1
    ? linkCreationStyles(pages, doc.styleTokens ?? []) : undefined
  if (styles?.tokens.length) {
    commands.push({ type: 'styleTokens', styleTokens: [
      ...(doc.styleTokens ?? []), ...styles.tokens.map(({ token }) => token),
    ] })
  }
  const command: Command = { type: 'batch', commands }
  // 预演与正式写入走同一个引擎：校验上限、引用和页面名，不改变历史或文档。
  applyCommand(doc, current.id, command)
  return styles ? { pages, command, styles } : { pages, command }
}
