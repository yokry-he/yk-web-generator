import { previewPresets } from '../designer/breakpointPreview'
import { deviceStyle, fixedSize } from '../designer/canvasStyle'
import { diagnoseFlow, flowSections } from '../designer/flowDiagnostics'
import { resolveInstance, sourcesFor } from '../designer/instances'
import { interactions } from '../designer/interaction'
import type { DesignNode, Device, NodeStyle } from '../designer/model'
import { componentTitle } from '../designer/reusableCatalog'
import { resolveText } from '../designer/variables'
import type { planDelivery } from './manifest'
import { copyEntries, languageNames } from '../designer/presentation'

export type DeliveryPlan = ReturnType<typeof planDelivery>
export interface Finding {
  level: '修复' | '核对'
  category: '页面' | '交互' | '断点' | '无障碍' | '资源' | '运行环境'
  location: string
  title: string
  advice: string
}

const devices: Device[] = ['desktop', 'tablet', 'mobile']
const deviceNames = { desktop: '桌面', tablet: '平板', mobile: '手机' }

export function shortLabel(value: string) {
  const chars = Array.from(value.trim().replace(/\s+/g, ' '))
  return chars.length > 32 ? chars.slice(0, 32).join('') + '…' : chars.join('')
}

function fixedWidth(style: NodeStyle) {
  if (style.widthMode !== 'fixed') return 0
  return Math.min(style.widthPx ?? fixedSize.widthPx, style.maxWidth || Infinity)
}

// 只看明确的尺寸约束，不按字数猜换行，也不把画布自动限宽说成已发生越界。
function widthRisk(style: NodeStyle, parent: NodeStyle | undefined, available: number) {
  const left = parent?.freeLayout ? style.freeX ?? 0
    : style.position === 'absolute' ? available * (style.x ?? 0) / 100 : 0
  return left >= available || left + fixedWidth(style) > available
}

function flowScope(nodes: DesignNode[]) {
  const sections = flowSections(nodes)
  const openable = new Set<string>()
  // 有条件的展开也算可能显示。只跳过确定没有展开入口的隐藏子树，图片引用仍由交付清单核对。
  function collect(node: DesignNode) {
    if (node.toggleTarget) openable.add(node.toggleTarget)
    for (const step of node.steps ?? []) {
      if (step.action === 'show' || step.action === 'toggle') openable.add(step.target)
    }
    node.children.forEach(collect)
  }
  if (Array.from(sections.values()).some(item => item.hidden)) nodes.forEach(collect)
  return { sections, openable }
}

function fixedRowRisk(node: DesignNode, device: Device, available: number, stackAt?: number) {
  const s = deviceStyle(node, device)
  if (s.direction !== 'row' || s.wrap || s.columns || s.freeLayout || (stackAt && s.widthMode !== 'hug')) return false
  // 单个过宽图层已有自己的提示。仅统计不会收缩、必定占位且不受负外距影响的同排项。
  let total = 0
  for (const child of node.children) {
    const item = deviceStyle(child, device)
    if (child.hidden || child.kind === 'instance' || item.position === 'absolute') continue
    const width = fixedWidth(item)
    if (width > available) return false
    total += width + Math.min(item.marginLeft ?? 0, 0) + Math.min(item.marginRight ?? 0, 0)
  }
  return total > available
}

// 输入只来自已通过 specification 的交付计划，检查不参与生成文件或决定下载权限。
export function preflight(plan: DeliveryPlan) {
  const { design } = plan.site
  const sources = sourcesFor(design)
  const presets = previewPresets(design.breakpoints)
  const widths = devices.map(device => deviceNames[device] + ' ' + presets[device].sizes[0] + 'px')
  const findings: Finding[] = []
  const pages = new Set(design.pages.map(page => page.id))
  const routes = new Map<string, { target: string; devices: Device[] }[]>()
  for (const page of design.pages) {
    const links: { target: string; devices: Device[] }[] = []
    routes.set(page.id, links)

    function visit(
      nodes: DesignNode[], canvas: ReturnType<typeof flowScope>, prefix = '', parent?: DesignNode,
    ) {
      nodes.forEach((layer, index) => {
        const position = prefix + (index + 1)
        const source = layer.sourceId && sources.get(layer.sourceId)
        // 实例用当前覆盖后的文案和样式；流程的可见性条件只能读取自己的画布。
        const node = source ? resolveInstance(layer, source) : layer
        const scope = source ? flowScope([node]) : canvas
        if (node.hidden && !scope.openable.has(node.id)) return
        const location = page.name + ' / ' + position + ' · ' + shortLabel(componentTitle(node))
        const style = (device: Device) => deviceStyle(node, device)
        function add(
          category: Finding['category'], title: string, advice: string,
          affected = devices, level: Finding['level'] = '核对',
        ) {
          if (!affected.length) return
          const suffix = affected.length === devices.length ? '' : ' · ' + affected.map(d => deviceNames[d]).join('、')
          findings.push({ category, title, advice, location: location + suffix, level })
        }
        if (node.kind === 'image') {
          if (!node.asset) add('资源', '图片未选素材', '在素材库选择图片，或移除占位图层。', devices, '修复')
          else if (!resolveText(node.text, design.variables).trim())
            add('无障碍', '图片替代文本为空', '装饰图可留空；有信息的图片请补充说明。')
        }
        if (node.widget?.kind === 'carousel') {
          const empty = node.widget.items.flatMap((item, i) => item.asset ? [] : [i + 1])
          if (empty.length) add('资源', '轮播缺少图片', '请为第 ' + empty.join('、') + ' 项选择素材。')
        }
        if (node.kind === 'button' || node.kind === 'form') {
          const active = devices.filter(d => node.kind === 'form' || style(d).buttonMode !== 'disabled')
          const action = interactions(node, node.style).find(item => item.trigger !== 'hover')
          if (node.kind === 'button') {
            const clickable = active.filter(d => action || node.motion?.trigger === 'click' ||
              ['toggle', 'selected'].includes(style(d).buttonMode ?? 'normal'))
            add('交互', '按钮没有点击动作', '设置链接或交互编排；若仅作展示，可改用正文。',
              active.filter(d => !clickable.includes(d)))
            if (!resolveText(node.text, design.variables).trim())
              add('无障碍', '按钮文案为空', '填写能说明操作结果的文字，避免仅使用默认名称。', clickable, '修复')
            add('无障碍', '按钮固定尺寸偏小', '建议点击区域至少为 24 × 24px，并在预览中核对。',
              clickable.filter(d => {
                const s = style(d)
                return (s.widthMode === 'fixed' && fixedWidth(s) < 24) ||
                  (s.heightMode === 'fixed' && (s.heightPx ?? fixedSize.heightPx) < 24)
              }))
          }
          if (action?.action === 'navigate') {
            if (!pages.has(action.pageId))
              add('交互', '站内链接目标不存在', '在按钮链接中重新选择目标页面。', active, '修复')
            else links.push({ target: action.pageId, devices: active })
          } else if (action?.action === 'flow') {
            const issues = diagnoseFlow(action.steps, scope.sections)
            action.steps.forEach((step, i) => {
              const issue = issues[i]
              if (issue) {
                add('交互', '第 ' + (i + 1) + ' 步：' + issue.title,
                  shortLabel(issue.reason) + ' 请调整动作顺序或条件并试演。', active)
              } else if (step.action === 'navigate') links.push({ target: step.target, devices: active })
            })
          }
        }
        add('断点', '定位或固定宽度可能被压缩', '核对窄端的横坐标和固定宽度，按需改为百分比或填充。',
          devices.filter(d => widthRisk(style(d), parent && deviceStyle(parent, d), presets[d].sizes[0])))
        if (node.children.length) {
          add('断点', '横排固定宽度之和超过断点起始宽度', '允许换行，或在窄端改为纵排。',
            devices.filter(d => fixedRowRisk(node, d, presets[d].sizes[0], design.breakpoints?.stackAt)))
          visit(node.children, scope, position + '.', node)
        }
      })
    }
    visit(page.nodes, flowScope(page.nodes))
  }

  // 链接清单包含实例和流程。按端排除禁用按钮、被切换动作遮蔽的旧链接和确定不执行的步骤；
  // 条件跳转仍算作可能入口，不能把静态检查当成真实访客路径。
  const display = design.presentation
  if (display && (display.languageSwitch || display.locale !== 'zh-CN')) {
    for (const language of ['en', 'zh-TW'] as const) {
      if (!display.languageSwitch && display.locale !== language) continue
      const done = new Set(display.translations?.filter((r) => r.locale === language).map((r) => r.id))
      const count = design.pages.flatMap(copyEntries).filter((row) => !done.has(row.id)).length
      if (count) findings.push({
        category: '页面', level: '核对', location: languageNames[language],
        title: count + ' 条文案未设置最新译文', advice: '在项目主题的语言面板补充翻译；缺译时使用内置文案或原文。',
      })
    }
  }
  const reachable = devices.map(device => {
    if (design.presentation && design.presentation.layout !== 'original') return new Set(routes.keys())
    const reached = new Set([design.pages[0].id])
    for (const id of reached) {
      for (const link of routes.get(id) ?? []) if (link.devices.includes(device)) reached.add(link.target)
    }
    return reached
  })
  for (const page of design.pages) {
    const location = page.name
    if (plan.empty.includes(page.name)) {
      findings.push({ category: '页面', level: '核对', location, title: '空白页面', advice: '补充页面内容，或确认是否保留。' })
      continue
    }
    const absent = devices.filter((_, i) => !reachable[i].has(page.id))
    if (!absent.length) continue
    const unlinked = plan.unlinked.includes(page.name)
    findings.push({
      category: '页面', level: '核对', location,
      title: unlinked ? '从首页未找到站内链接' : absent.map(d => deviceNames[d]).join('、') + '未找到可用入口',
      advice: unlinked ? '补充导航或准备直达链接。' : '核对容器显隐、按钮禁用状态和流程顺序。',
    })
  }
  for (const { feed, page, uses, rows, reason } of plan.snapshots) {
    findings.push({
      category: '运行环境', level: '核对',
      location: shortLabel(page) + (uses > 1 ? ' 等 ' + uses + ' 处' : '') + ' · /api/public/datasets/' + feed,
      title: reason ?? '核对公开快照 · ' + rows.length + ' 行',
      advice: reason
        ? '无法使用本地接口。请调整绑定或为该路径配置同源只读反代。'
        : '所有行随网页公开。请核对两列数据，选择本地快照或配置同源只读反代。',
    })
  }
  return { findings, widths }
}
