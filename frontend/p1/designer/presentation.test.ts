import { describe, expect, it } from 'vitest'
import { makeProject } from '../studio'
import { compareProjects } from '../history/compare'
import { planDelivery } from '../delivery/manifest'
import { preflight } from '../delivery/preflight'
import { createHistory, validateDesign } from './engine'
import { startDesign } from './presets'
import { defaults, layouts, menuItems, pageLabel, pageMotion, presentedPage, translatedPage, type Presentation } from './presentation'
import { sourcesFor } from './instances'
import { projectSurface, projectControls } from './designSystem'
import { boundStyle } from './canvasStyle'
import { initialTheme, planProjectTheme } from './projectTheme'

const project = makeProject('工作室', 2, 'mountain')
const settings: Presentation = { ...defaults, layout: 'classic', locale: 'en', languageSwitch: true, motion: 'flow' }

describe('项目布局、动效和语言', () => {
  it('字体与密度令牌进入交付包，保留自定义字体和受保护的图层', () => {
    const doc = startDesign(project)
    const hero = doc.pages[0].nodes[1]
    hero.children[1].style.fontFamily = 'mono'
    const { draft } = planProjectTheme(doc, { ...initialTheme(doc), gap: 10, fontFamily: 'serif' })
    const sources = sourcesFor(planDelivery({ ...project, design: draft }).site.design)
    expect(boundStyle(draft.pages[0].nodes[1].children[0], 'desktop', sources).fontFamily).toBe('serif')
    expect(boundStyle(draft.pages[0].nodes[1].children[1], 'desktop', sources).fontFamily).toBe('mono')
    expect(projectSurface(sources)?.['--yk-theme-gap']).toBe('10px')
    expect(projectControls(projectSurface(sources))?.common?.fontFamily).toContain('Georgia')
  })

  it('多级菜单按页面顺序合并，重命名后回退到当前文案，旧译与幽灵页面不进入源码包', () => {
    const doc = startDesign(project)
    const [page, next] = doc.pages
    const title = page.nodes[1].children[0]
    const config: Presentation = { ...settings,
      groups: [next.id, 'removed', page.id].map((id) => ({ id, label: '分组' })),
      translations: [
        { id: page.id, source: page.name, locale: 'en', text: 'Front' },
        { id: title.id, source: title.text, locale: 'en', text: 'New title' },
      ],
    }
    expect(menuItems(doc.pages, config, 'en')[0].children?.map((c) => c.label)).toEqual(['Front', 'Products'])
    const draft = planProjectTheme(doc, undefined, config).draft
    expect(translatedPage(page, doc.pages, config, 'en').nodes[0].children[0].text).toBe('New title')
    expect(translatedPage(page, doc.pages, config, 'zh-TW').nodes[0].children[0].text).toBe(title.text)
    title.text = '修改后的标题'
    expect(translatedPage(page, doc.pages, config, 'en').nodes[0].children[0].text).toBe(title.text)
    const delivered = planDelivery({ ...project, design: draft }).site.design.presentation!
    expect(delivered.translations?.map((r) => r.text)).toEqual(['Front'])
    expect(delivered.groups).toHaveLength(2)
    expect(draft.presentation!.translations).toHaveLength(2)
    expect(menuItems([{ ...page, name: '新页面' }], config, 'en')[0].children?.[0].label).toBe('新页面')
  })

  it('原有文档无需迁移，单独修改展示设置不重绑颜色；支持撤销、交付和恢复默认', () => {
    const original = startDesign(project)
    const doc = planProjectTheme(original, initialTheme(original)).draft
    const history = createHistory(doc)
    const { draft, edit } = planProjectTheme(doc, undefined, settings)
    expect(draft.pages).toBe(doc.pages)
    expect(draft.styleTokens).toBe(doc.styleTokens)
    expect(doc.presentation).toBeUndefined()
    history.dispatch(doc.pages[0].id, edit)
    expect(history.doc).toEqual(draft)
    history.undo()
    expect(history.doc).toBe(doc)
    history.redo()
    const next = { ...project, design: history.doc }
    expect(planDelivery(next).site.design.presentation).toEqual(settings)
    expect(compareProjects({ ...project, design: doc }, next).changes).toEqual([
      expect.objectContaining({ after: expect.stringContaining('经典侧栏') }),
    ])
    expect(planProjectTheme(draft, undefined, settings).draft).toBe(draft)
    expect(planProjectTheme(draft, undefined, defaults).draft).toEqual(doc)
  })

  it('只在渲染时替换模板导航和默认按钮，保留手工文案、锁定与自定义交互', () => {
    const { pages } = startDesign(project)
    const home = pages[0]
    const nav = home.nodes[0]
    const snapshot = JSON.stringify(pages)
    expect(presentedPage(home, pages, 'original', 'zh-CN')).toBe(home)
    expect(presentedPage(home, pages, 'original', 'en').nodes[0].children[1].children[0].text).toBe('Home')
    for (const layout of layouts.slice(1)) {
      const shown = presentedPage(home, pages, layout, 'en')
      expect(shown.nodes[0].id).toBe(home.nodes[1].id)
      expect(shown.nodes[0].children[2].text).toBe('Products')
      expect(presentedPage(pages[1], pages, layout, 'zh-TW').nodes[0].children[2].text).toBe('返回首頁')
    }
    expect(JSON.stringify(pages)).toBe(snapshot)
    home.nodes[1].children[2].text = '探索产品'
    expect(presentedPage(home, pages, 'mixed', 'en').nodes[0].children[2].text).toBe('探索产品')
    nav.locked = true
    expect(presentedPage(home, pages, 'mixed', 'en')).toBe(home)
    nav.locked = false
    const link = nav.children[1].children[0]
    link.steps = [{ action: 'navigate', target: pages[1].id }]
    expect(presentedPage(home, pages, 'mixed', 'en')).toBe(home)
    expect(pageLabel('品牌故事', 'en')).toBe('品牌故事')
  })

  it('外框导航覆盖缺少页内链接的页面，原有布局仍需检查可达性', () => {
    const design = startDesign(project)
    design.pages[0].nodes = [design.pages[0].nodes[1].children[0]]
    expect(planDelivery({ ...project, design }).unlinked).toContain(design.pages[1].name)
    const plan = planDelivery({ ...project, design: { ...design, presentation: settings } })
    expect(plan.unlinked).toEqual([])
    expect(preflight(plan).findings.filter((item) => /入口|站内链接/.test(item.title))).toEqual([])
    expect(preflight(plan).findings.filter((item) => item.title.includes('译文'))).toHaveLength(2)
  })

  it('倍速与关闭动效', () => {
    expect(pageMotion({ ...settings, speed: 200 })['--yk-page-duration']).toBe('95ms')
    expect(pageMotion({ ...settings, speed: 50 })['--yk-page-duration']).toBe('380ms')
    expect(pageMotion({ ...settings, motion: 'off' })['--yk-page-duration']).toBe('0ms')
  })

  it('拒绝越界、未知或残缺的展示配置', () => {
    const doc = startDesign(project)
    for (const presentation of [null, {}, ...[
      { layout: 'other' }, { locale: 'fr' }, { motion: 'auto' }, { languageSwitch: 1 }, { easing: null },
      { speed: 49 }, { speed: 201 }, { speed: 100.5 }, { speed: '100' }, { script: '' },
      { brandText: ' ' }, { footerText: 'a'.repeat(181) }, { groups: [] }, { translations: [] },
      { groups: [{ id: 'a', label: '甲' }, { id: 'a', label: '乙' }] },
      { translations: [{ id: 'a', source: '甲', text: '{{brand}}', locale: 'en' }] },
    ].map((patch) => ({ ...settings, ...patch }))]) {
      expect(() => validateDesign({ ...doc, presentation })).toThrow()
    }
  })
})
