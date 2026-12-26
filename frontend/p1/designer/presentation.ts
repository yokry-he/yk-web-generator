import { computed, inject, type InjectionKey, type Ref } from 'vue'
import type { DesignNode, DesignPage } from './model'
import { sameRecords } from './designSystem'

export const layouts = ['original', 'classic', 'top', 'mixed', 'double', 'floating', 'focus'] as const
export const motions = ['inherit', 'off', 'calm', 'flow', 'lively'] as const
export const easings = ['standard', 'out', 'spring'] as const
export const locales = ['zh-CN', 'zh-TW', 'en'] as const
export type SiteLocale = typeof locales[number]
export interface Translation {
  id: string
  source: string
  locale: Exclude<SiteLocale, 'zh-CN'>
  text: string
}
export interface MenuGroup { id: string; label: string }
export interface Presentation {
  layout: typeof layouts[number]
  motion: typeof motions[number]
  speed: number
  easing: typeof easings[number]
  locale: SiteLocale
  languageSwitch: boolean
  brandText?: string
  footerText?: string
  groups?: MenuGroup[]
  translations?: Translation[]
}
export const defaults: Readonly<Presentation> = {
  layout: 'original', motion: 'inherit', speed: 100, easing: 'standard', locale: 'zh-CN', languageSwitch: false,
}

export function samePresentation(a = defaults, b = defaults) {
  return a === b || ((Object.keys(defaults) as (keyof Presentation)[]).every((key) => a[key] === b[key]) &&
    a.brandText === b.brandText && a.footerText === b.footerText &&
    sameRecords(a.groups, b.groups) && sameRecords(a.translations, b.translations))
}

export const languageNames = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English' }
export const layoutNames = {
  original: '原有布局', classic: '经典侧栏', top: '顶部导航', mixed: '混合导航',
  double: '双栏导航', floating: '悬浮侧栏', focus: '沉浸式',
}
export const motionNames = { inherit: '原有动效', off: '关闭', calm: '克制', flow: '流畅', lively: '灵动' }
export const easingNames = { standard: '标准', out: '减速', spring: '回弹' }
const pageNames = new Map<string, [string, string]>([
  ['首页', ['首頁', 'Home']], ['预约日历', ['預約日曆', 'Calendar']], ['预约须知', ['預約須知', 'Booking guide']],
  ['数据概览', ['資料概覽', 'Overview']], ['渠道分析', ['通路分析', 'Channels']], ['报表', ['報表', 'Reports']],
  ['产品系列', ['產品系列', 'Products']], ['关于我们', ['關於我們', 'About us']], ['联系', ['聯絡', 'Contact']],
  ['概览', ['概覽', 'Overview']], ['项目清单', ['專案清單', 'Projects']], ['任务详情', ['任務詳情', 'Task details']],
  ['成员', ['成員', 'Members']], ['文章', ['文章', 'Articles']], ['分类', ['分類', 'Categories']],
  ['文章详情', ['文章詳情', 'Article details']], ['对话', ['對話', 'Chat']], ['知识库', ['知識庫', 'Knowledge base']],
  ['历史记录', ['歷史紀錄', 'History']],
])

export function pageLabel(name: string, locale: SiteLocale) {
  const labels = pageNames.get(name)
  return !labels || locale === 'zh-CN' ? name : labels[locale === 'en' ? 1 : 0]
}

export function localizedTitle(page: DesignPage, locale: SiteLocale, presentation?: Presentation) {
  return presentation?.translations?.find((r) => r.id === page.id && r.locale === locale && r.source === page.name)?.text
    ?? pageLabel(page.name, locale)
}

// 分组仅用于展示，同组保留页面顺序；不允许配置任意 URL 或循环引用。
export function menuItems(pages: DesignPage[], settings: Presentation, locale: SiteLocale) {
  const membership = new Map(settings.groups?.map((g) => [g.id, g.label]))
  const groups = new Map<string, { key: string; label: string }[]>()
  const items: { key: string; label: string; children?: { key: string; label: string }[] }[] = []
  for (const page of pages) {
    const child = { key: page.id, label: localizedTitle(page, locale, settings) }
    const name = membership.get(page.id)
    if (!name) {
      items.push(child)
      continue
    }
    if (!groups.has(name)) {
      const children: typeof child[] = []
      groups.set(name, children)
      items.push({ key: page.id, label: name, children })
    }
    groups.get(name)!.push(child)
  }
  return items
}

export interface CopyEntry { id: string; source: string; kind: string }
export function copyEntries(page: DesignPage) {
  const entries: CopyEntry[] = [{ id: page.id, source: page.name, kind: '页面名称' }]
  function walk(node: DesignNode) {
    // 组件实例、富文本范围和变量需要各自的映射，不能把译文当成原始节点数据写回。
    if (node.reusable || node.kind === 'instance' || node.locked) return
    if (node.kind === 'section') return node.children.forEach(walk)
    if (!node.text.trim() || node.text.includes('{{') || node.textRuns?.length || node.text.length > 4000) return
    const kind = copyKinds[node.kind]
    if (kind) entries.push({ id: node.id, source: node.text, kind })
  }
  for (const node of page.nodes) {
    if (node === page.nodes[0] && node.kind === 'section' && node.text === '页面导航' && node.children[0]?.text === '{{brand}}') continue
    walk(node)
  }
  return entries
}

const copyKinds: Partial<Record<DesignNode['kind'], string>> =
  { heading: '标题', button: '按钮', text: '正文', image: '图片说明' }

export function translatedPage(page: DesignPage, pages: DesignPage[], settings: Presentation, locale: SiteLocale) {
  const original = presentedPage(page, pages, settings.layout, locale)
  if (locale === 'zh-CN' || !settings.translations?.length) return original
  const source = new Map(copyEntries(page).map((e) => [e.id, e.source]))
  const values = new Map(settings.translations.filter((e) => e.locale === locale && source.get(e.id) === e.source)
    .map((e) => [e.id, e.text]))
  function localize(node: DesignNode): DesignNode {
    const text = values.get(node.id)
    if (text) return { ...node, text }
    if (!node.children.length) return node
    const children = node.children.map(localize)
    return children.some((n, i) => n !== node.children[i]) ? { ...node, children } : node
  }
  return { ...original, name: localizedTitle(page, locale, settings), nodes: original.nodes.map(localize) }
}

function customized(n: DesignNode) {
  return n.name || n.locked || n.hidden || n.reusable || n.motion || n.steps?.length ||
    n.textRuns?.length || n.toggleTarget || n.style.buttonMode
}

// 仅替换 startDesign 生成的普通页内导航。自定义链接、动作、锁定图层不可被外框吞掉。
export function presentedPage(page: DesignPage, pages: DesignPage[], layout: Presentation['layout'], lang: SiteLocale) {
  if (layout === 'original' && lang === 'zh-CN') return page
  const nav = page.nodes[0]
  if (nav?.kind !== 'section' || nav.text !== '页面导航' || nav.children.length !== 2) return page
  const [brand, links] = nav.children
  if (brand.kind !== 'text' || brand.text !== '{{brand}}' || links.kind !== 'section' ||
      links.text !== '页面链接' || !links.children.length) return page
  const names = new Map(pages.map((p) => ['#' + p.id, p.name]))
  if ([nav, brand, links, ...links.children].some(customized) ||
      links.children.some((n) => n.kind !== 'button' || !n.href || names.get(n.href) !== n.text)) return page
  const nodes = page.nodes.slice(1)
  const hero = nodes[0]
  const action = hero?.children[2]
  if (lang !== 'zh-CN' && hero?.kind === 'section' && ['首屏封面', '页面横幅'].includes(hero.text) &&
      action?.kind === 'button' && action.href && !customized(hero) && !customized(action)) {
    const target = names.get(action.href)
    let text = action.text
    if (text === target) text = pageLabel(target, lang)
    else if (target === '首页' && text === '返回首页') text = lang === 'en' ? 'Back home' : '返回首頁'
    else if (target === '预约日历' && text === '预约到店') text = lang === 'en' ? 'Book a visit' : '預約到店'
    if (text !== action.text) {
      const children = hero.children.slice()
      children[2] = { ...action, text }
      nodes[0] = { ...hero, children }
    }
  }
  if (layout === 'original') {
    const translated = links.children.map((n) => ({ ...n, text: pageLabel(n.text, lang) }))
    nodes.unshift({ ...nav, children: [brand, { ...links, children: translated }] })
  }
  return { ...page, nodes }
}
export const siteLocaleKey: InjectionKey<Readonly<Ref<SiteLocale>>> = Symbol('siteLocale')
export const motionOffKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('motionOff')

const defaultLocale = computed(() => defaults.locale)
export function useSiteLocale() {
  const locale = inject(siteLocaleKey, defaultLocale)
  const t = (zh: string, tw: string, en: string) => locale.value === 'en' ? en : locale.value === 'zh-TW' ? tw : zh
  return { locale, t }
}

const curves = {
  standard: 'cubic-bezier(.2,0,0,1)',
  out: 'cubic-bezier(.16,1,.3,1)',
  spring: 'cubic-bezier(.34,1.35,.64,1)',
}
export function pageMotion({ motion, speed, easing }: Presentation) {
  const time = { inherit: 0, off: 0, calm: 125, flow: 190, lively: 260 }[motion]
  return {
    '--yk-page-duration': Math.round(time * 100 / speed) + 'ms',
    '--yk-page-travel': ({ inherit: 0, off: 0, calm: 2, flow: 6, lively: 12 }[motion]) + 'px',
    '--yk-page-ease': curves[easing],
  }
}
