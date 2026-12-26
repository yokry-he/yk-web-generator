import { labels } from '../designer/canvasStyle'
import { indexLayers } from '../designer/layerMove'
import { defaults, easingNames, languageNames, layoutNames, motionNames, samePresentation } from '../designer/presentation'
import type { DesignNode, DesignPage } from '../designer/model'
import type { Project } from '../studio'

type Change = { label: string; before?: string; after?: string }
type Counts = { added: number; removed: number; changed: number }

// 数据库可能重排对象键。数组顺序有意义，对象顺序不参与比较。
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)))
}

function pages(project: Project, byId: boolean) {
  const list: DesignPage[] = project.design?.pages ?? project.pages.map((name) => ({ name, id: name, nodes: [] }))
  return new Map(list.map((page) => [byId ? page.id : page.name, page]))
}

function describe(node: DesignNode) {
  return node.name || labels[node.kind]
}

function content(node: DesignNode) {
  return node.customText || node.text
}

function compareLayer(before: DesignNode, after: DesignNode, moved: boolean) {
  // 子层单独计数，编辑正文不应把所有祖先也标记为修改。
  const { children: _old, ...a } = before
  const { children: _new, ...b } = after
  if (!moved && same(a, b)) return
  const parts: string[] = []
  if (moved) parts.push('移动')
  if (before.name !== after.name) parts.push('改名')
  if (!same(a.style, b.style) || !same(a.tablet, b.tablet) || !same(a.mobile, b.mobile)) parts.push('样式')
  if (!same(a.steps, b.steps) || a.href !== b.href || a.toggleTarget !== b.toggleTarget) parts.push('交互')
  if (!same(a.motion, b.motion)) parts.push('动效')
  if (content(before) !== content(after)) parts.push('文案')
  if (a.asset !== b.asset) parts.push('图片')
  return parts.join('、') || '内容或属性'
}

// 将当前稿放在左侧，新增和移除始终表示执行恢复后的结果。
export function compareProjects(current: Project, target: Project) {
  const changes: Change[] = []
  const pageCounts: Counts = { added: 0, removed: 0, changed: 0 }
  const layerCounts: Counts = { added: 0, removed: 0, changed: 0 }
  const fields = {
    name: '项目名称', kind: '项目类型', goal: '项目目标', roles: '使用角色',
    data: '数据对象', rules: '业务规则', version: '版本标记', cover: '项目封面',
  } as const
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const a = current[key]
    const b = target[key]
    if (!same(a, b)) changes.push({
      label: fields[key], before: Array.isArray(a) ? a.join('、') : a, after: Array.isArray(b) ? b.join('、') : b,
    })
  }
  if (!!current.design !== !!target.design)
    changes.push({ label: target.design ? '恢复设计画布' : '移除设计画布，仅保留蓝图' })
  const byId = !!current.design && !!target.design
  const left = pages(current, byId)
  const right = pages(target, byId)
  const shared = [...left.keys()].filter((id) => right.has(id))
  const order = [...right.keys()].filter((id) => left.has(id))
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(id)
    const b = right.get(id)
    const page = b?.name ?? a!.name
    if (!a || !b) {
      pageCounts[b ? 'added' : 'removed']++
      changes.push({ label: (b ? '新增页面 · ' : '移除页面 · ') + page })
    } else if (a.name !== b.name || shared.indexOf(id) !== order.indexOf(id)) {
      pageCounts.changed++
      changes.push({
        label: '页面名称或顺序',
        before: ([...left.keys()].indexOf(id) + 1) + '. ' + a.name,
        after: ([...right.keys()].indexOf(id) + 1) + '. ' + b.name,
      })
    }
    const from = indexLayers(a?.nodes ?? [])
    const to = indexLayers(b?.nodes ?? [])
    // 同父级只对比两版共有图层的相对位置，插入首项不会误报所有后续图层移动。
    function ranks(layers: typeof from, other: typeof from) {
      const next = new Map<string | undefined, number>()
      const result = new Map<string, number>()
      for (const [key, layer] of layers) {
        const parent = layer.parent?.node.id
        if (!other.has(key) || other.get(key)?.parent?.node.id !== parent) continue
        const rank = next.get(parent) ?? 0
        result.set(key, rank)
        next.set(parent, rank + 1)
      }
      return result
    }
    const original = ranks(from, to)
    const restored = ranks(to, from)
    for (const key of new Set([...from.keys(), ...to.keys()])) {
      const old = from.get(key)?.node
      const next = to.get(key)?.node
      if (!old || !next) {
        layerCounts[next ? 'added' : 'removed']++
        const node = next ?? old!
        changes.push({
          label: page + ' · ' + (next ? '新增' : '移除') + describe(node),
          before: old && content(old), after: next && content(next),
        })
      } else {
        const detail = compareLayer(old, next, !original.has(key) || original.get(key) !== restored.get(key))
        if (!detail) continue
        layerCounts.changed++
        const showName = old.name !== next.name && content(old) === content(next)
        changes.push({
          label: [page, describe(next), detail].join(' · '),
          before: showName ? describe(old) : content(old), after: showName ? describe(next) : content(next),
        })
      }
    }
  }
  if (!samePresentation(current.design?.presentation, target.design?.presentation)) {
    const summary = (p = defaults) => [
      layoutNames[p.layout], motionNames[p.motion], p.speed + '%', easingNames[p.easing],
      languageNames[p.locale], p.languageSwitch ? '允许切换' : '固定语言',
      p.brandText || '默认品牌', p.footerText || '无页脚', (p.groups?.length ?? 0) + ' 个分组页面',
      (p.translations?.length ?? 0) + ' 条译文',
    ].join(' · ')
    changes.push({ label: '布局、动效与语言变更', before: summary(current.design?.presentation), after: summary(target.design?.presentation) })
  }
  const extras = { variables: '项目变量', styleTokens: '样式令牌', media: '上传素材' }
  for (const key of Object.keys(extras) as (keyof typeof extras)[]) {
    const a = current.design?.[key] ?? []
    const b = target.design?.[key] ?? []
    if (!same(a, b)) {
      const summary = (items: typeof a) => items.map((item) => 'key' in item ? item.key + '：' + item.value : item.name).join('、')
      changes.push({ label: extras[key] + '变更', before: summary(a), after: summary(b) })
    }
  }
  return { changes, pages: pageCounts, layers: layerCounts }
}
