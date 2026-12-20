import { binding, bindingCounts } from './bindings'
import { textParts } from './richText'
import { applyCommand, makeNode, validateDesign } from './engine'
import { mediaReferences } from './media'
import type { Command, DesignDoc, DesignNode, DesignPage, StyleToken } from './model'
import { builtinNames, reusableCatalog } from './reusableCatalog'

const format = 'yk-studio-component'
export const componentFileLimit = 1 << 20
const builtins = new Set(Object.keys(builtinNames))

function walk(nodes: DesignNode[], visit: (node: DesignNode) => void) {
  for (const node of nodes) {
    visit(node)
    walk(node.children, visit)
  }
}

// 只沿实例指针取源，不能携带源的父级、兄弟或其它页面内容。
// 若先发现子源再发现其父源，最终只保存一次完整的父树。
function componentRoots(doc: DesignDoc, id: string) {
  const { sources } = reusableCatalog(doc)
  const pending = new Set([id])
  const seen = new Set<string>()
  const children = new Set<string>()
  const roots: DesignNode[] = []
  for (const key of pending) {
    if (seen.has(key)) continue
    const source = sources.get(key)?.node
    if (!source) throw new Error('请选择有效的可复用源组件')
    roots.push(source)
    walk([source], (node) => {
      if (node !== source) children.add(node.id)
      if (node.sourceId) pending.add(node.sourceId)
      seen.add(node.id)
    })
  }
  return roots.filter((node) => !children.has(node.id))
}

function dependencies(doc: DesignDoc) {
  const tokens = new Set<string>()
  const pages = new Set<string>()
  for (const root of doc.pages[0].nodes) {
    const local = new Set<string>()
    const targets = new Set<string>()
    walk([root], (node) => {
      if (node.kind === 'section') local.add(node.id)
      node.tokenRefs?.forEach((ref) => tokens.add(ref.tokenId))
      if (node.href && node.href !== '#') {
        if (!node.href.startsWith('#')) throw new Error('组件包含外部链接，请先移除或改为项目页面')
        pages.add(node.href.slice(1))
      }
      if (node.toggleTarget) targets.add(node.toggleTarget)
      for (const step of node.steps ?? []) {
        if (step.action === 'navigate') pages.add(step.target)
        else if (step.action !== 'notice') targets.add(step.target)
        if (step.condition) targets.add(step.condition.sectionId)
      }
    })
    for (const target of targets)
      if (!local.has(target)) throw new Error('交互引用了组件外的容器，请先调整目标或条件')
  }
  const media = mediaReferences(doc)
  for (const key of media.keys())
    if (!key.startsWith('upload-') && !builtins.has(key)) throw new Error('包含未知内置素材，请先替换图片')
  return { tokens, pages, media, variables: bindingCounts(doc) }
}

function checkSize(text: string) {
  if (text.length > componentFileLimit || new TextEncoder().encode(text).length > componentFileLimit)
    throw new Error('组件文件不能超过 1 MiB')
}

export function exportComponent(doc: DesignDoc, id: string) {
  validateDesign(doc)
  const nodes = componentRoots(doc, id)
  const placeholder: DesignPage = { id: crypto.randomUUID(), name: '组件', nodes }
  const design: DesignDoc = { schemaVersion: 2, pages: [placeholder] }
  const refs = dependencies(design)
  // 有页面跳转时借用第一个目标作为载体，其余目标只带 ID 和名称，不额外占用页面限额。
  if (refs.pages.size) {
    design.pages = doc.pages.filter((page) => refs.pages.has(page.id))
      .map(({ id, name }, index) => ({ id, name, nodes: index ? [] : nodes }))
    if (design.pages.length !== refs.pages.size) throw new Error('目标页面不存在，请检查组件链接')
  }
  design.variables = doc.variables?.filter(({ key }) => refs.variables.has(key))
  design.styleTokens = doc.styleTokens?.filter(({ id }) => refs.tokens.has(id))
  design.media = doc.media?.filter(({ id }) => refs.media.has(id))
  const text = JSON.stringify({ format, version: 1, design })
  parseComponent(text)
  return text
}

// 文件中不接受 Command。先用完整文档白名单验证，再验证单组件边界，最后才能预览和组装命令。
export function parseComponent(text: string) {
  checkSize(text)
  let file
  try {
    file = JSON.parse(text, (_, value) => {
      if (typeof value === 'string' && /<\s*script\b/i.test(value)) throw new Error()
      return value
    })
  } catch {
    throw new Error('请使用有效的组件 JSON 文件，不支持脚本')
  }
  if (file?.format !== format || file.version !== 1 || Object.keys(file).length !== 3)
    throw new Error('不支持的组件文件或版本')
  const design: unknown = file.design
  validateDesign(design)
  const [carrier, ...rest] = design.pages
  const root = carrier.nodes[0]
  if (design.schemaVersion !== 2 || !root?.reusable || rest.some((page) => page.nodes.length))
    throw new Error('文件必须只包含一个主组件及其依赖')
  const roots = componentRoots(design, root.id)
  if (roots.length !== carrier.nodes.length || !roots.includes(root))
    throw new Error('文件包含无关的图层或源组件')
  const refs = dependencies(design)
  const pages = design.pages.filter((page) => refs.pages.has(page.id))
  if (pages.length !== refs.pages.size || design.pages.length !== Math.max(pages.length, 1))
    throw new Error('组件页面依赖不完整或包含无关页面')
  const keys = new Set(design.variables?.map((item) => item.key))
  for (const key of refs.variables.keys())
    if (!keys.has(key)) throw new Error('缺少变量「' + key + '」，请补齐后再导出')
  if (keys.size !== refs.variables.size || design.styleTokens?.some((item) => !refs.tokens.has(item.id))
    || design.media?.some((item) => !refs.media.has(item.id)))
    throw new Error('文件包含未引用的变量、令牌或素材')
  return { design, pages, root }
}

export type ComponentFile = ReturnType<typeof parseComponent>

function uniqueName(original: string, taken: Set<string>, limit: number) {
  for (let i = 2; ; i++) {
    const suffix = '_' + i
    const name = [...original].slice(0, limit - suffix.length).join('') + suffix
    if (!taken.has(name)) return name
  }
}

function mergeResources(doc: DesignDoc, source: DesignDoc, commands: Command[], changes: string[]) {
  const variables = [...(doc.variables ?? [])]
  const keys = new Set([...bindingCounts(doc).keys(), ...variables.map((v) => v.key)])
  const reservedKeys = new Set([...keys, ...(source.variables ?? []).map((item) => item.key)])
  const renamed = new Map<string, string>()
  for (const item of source.variables ?? []) {
    if (variables.some((v) => v.key === item.key && v.value === item.value)) continue
    // 目标项目尚未定义的 {{key}} 也不能因导入意外变成有效绑定。
    const key = keys.has(item.key) ? uniqueName(item.key, reservedKeys, 32) : item.key
    if (key !== item.key) {
      renamed.set(item.key, key)
      changes.push('变量 ' + item.key + ' → ' + key)
    }
    reservedKeys.add(key)
    variables.push({ ...item, key })
  }
  if (variables.length !== (doc.variables?.length ?? 0)) commands.push({ type: 'variables', variables })

  const styleTokens: StyleToken[] = [...(doc.styleTokens ?? [])]
  const names = new Set(styleTokens.map((item) => item.name.trim()))
  const reservedNames = new Set([...names, ...(source.styleTokens ?? []).map((item) => item.name.trim())])
  const tokens = new Map<string, string>()
  for (const item of source.styleTokens ?? []) {
    const name = item.name.trim()
    const same = styleTokens.find((t) => t.name.trim() === name && t.kind === item.kind && t.value === item.value)
    if (same) tokens.set(item.id, same.id)
    else {
      const token = { ...item, id: crypto.randomUUID(), name: names.has(name) ? uniqueName(name, reservedNames, 32) : name }
      if (token.name !== name) changes.push('令牌 ' + name + ' → ' + token.name)
      tokens.set(item.id, token.id)
      reservedNames.add(token.name)
      styleTokens.push(token)
    }
  }
  if (styleTokens.length !== (doc.styleTokens?.length ?? 0)) commands.push({ type: 'styleTokens', styleTokens })

  const media = [...(doc.media ?? [])]
  const images = new Map<string, string>()
  const titles = new Set(media.map((item) => item.name.trim()))
  for (const item of source.media ?? []) {
    const same = media.find((m) => m.src === item.src)
    if (same) images.set(item.id, same.id)
    else {
      const title = item.name.trim()
      const name = titles.has(title) ? uniqueName(title, titles, 80) : title
      if (name !== title) changes.push('素材 ' + title + ' → ' + name)
      const id = 'upload-' + crypto.randomUUID()
      images.set(item.id, id)
      titles.add(name)
      media.push({ ...item, id, name })
    }
  }
  if (media.length !== (doc.media?.length ?? 0)) commands.push({ type: 'media', media })
  return { images, tokens, renamed }
}

function mapped(index: ReadonlyMap<string, string>, id: string) {
  const next = index.get(id)
  if (!next) throw new Error('组件引用不完整，请重新导出')
  return next
}

// 属性和变体 ID 只在各自的源内唯一，不能用一张全局表。先登记整棵树，再改写前向引用。
function rebuild(source: DesignDoc, pages: ReadonlyMap<string, string>, resources: ReturnType<typeof mergeResources>) {
  const nodes: DesignNode[] = structuredClone(source.pages[0].nodes)
  const ids = new Map<string, string>()
  const props = new Map<string, Map<string, string>>()
  const variants = new Map<string, Map<string, string>>()
  const index = (items: { id: string }[]) => new Map(items.map(({ id }) => [id, crypto.randomUUID()]))
  walk(nodes, (node) => {
    ids.set(node.id, crypto.randomUUID())
    if (node.componentProps) props.set(node.id, index(node.componentProps))
    if (node.variants) variants.set(node.id, index(node.variants))
  })
  const text = (value: string) => value.replace(binding, (raw, key: string) =>
    resources.renamed.has(key) ? '{{' + resources.renamed.get(key) + '}}' : raw)
  const asset = (key: string) => builtins.has(key) ? key : mapped(resources.images, key)
  walk(nodes, (node) => {
    if (node.textRuns && resources.renamed.size) {
      // 变量重命名可能改变占位符长度。按已校验的原子片段重排偏移，不改来源组件。
      const parts = textParts(node.text, node.textRuns)
      node.textRuns = []
      node.text = ''
      for (const part of parts) {
        const start = node.text.length
        node.text += text(part.text)
        if (part.style) node.textRuns.push({ start, end: node.text.length, style: part.style })
      }
    } else node.text = text(node.text)
    if (node.customText) node.customText = text(node.customText)
    if (node.asset) node.asset = asset(node.asset)
    for (const style of [node.style, node.tablet, node.mobile])
      if (style?.backgroundImage) style.backgroundImage = asset(style.backgroundImage)
    for (const item of node.widget?.items ?? []) if (item.asset) item.asset = asset(item.asset)
    for (const ref of node.tokenRefs ?? []) ref.tokenId = mapped(resources.tokens, ref.tokenId)
    for (const field of node.form?.fields ?? []) field.id = crypto.randomUUID()
    if (node.toggleTarget) node.toggleTarget = mapped(ids, node.toggleTarget)
    if (node.href && node.href !== '#') node.href = '#' + mapped(pages, node.href.slice(1))
    for (const step of node.steps ?? []) {
      if (step.action !== 'notice') step.target = mapped(step.action === 'navigate' ? pages : ids, step.target)
      if (step.condition) step.condition.sectionId = mapped(ids, step.condition.sectionId)
    }
    for (const prop of node.componentProps ?? []) {
      prop.id = mapped(props.get(node.id)!, prop.id)
      prop.targetId = mapped(ids, prop.targetId)
    }
    for (const variant of node.variants ?? []) variant.id = mapped(variants.get(node.id)!, variant.id)
    if (node.sourceId) {
      for (const item of node.textOverrides ?? []) {
        item.id = mapped(ids, item.id)
        item.text = text(item.text)
      }
      for (const item of node.propValues ?? []) {
        item.id = mapped(props.get(node.sourceId)!, item.id)
        if (typeof item.value === 'string') item.value = text(item.value)
      }
      if (node.variantId) node.variantId = mapped(variants.get(node.sourceId)!, node.variantId)
      node.sourceId = mapped(ids, node.sourceId)
    }
    node.id = mapped(ids, node.id)
  })
  return nodes
}

export function planComponentImport(
  doc: DesignDoc, page: DesignPage, file: ComponentFile, destinations: ReadonlyMap<string, string>,
) {
  for (const target of file.pages) {
    if (!doc.pages.some((item) => item.id === destinations.get(target.id)))
      throw new Error('请选择「' + target.name + '」对应的页面')
  }
  const commands: Command[] = []
  const changes: string[] = []
  const resources = mergeResources(doc, file.design, commands, changes)
  const [root, ...sources] = rebuild(file.design, destinations, resources)
  const index = page.nodes.length
  commands.push({ type: 'insert', node: root, to: { parentId: null, index } })
  if (sources.length) {
    const folder = { ...makeNode('section'), name: '组件依赖', text: '组件依赖', hidden: true, children: sources }
    // 编辑器从批次的直接插入项恢复选区，辅助容器不应和主组件一起被选中。
    commands.push({ type: 'batch', commands: [{ type: 'insert', node: folder, to: { parentId: null, index: index + 1 } }] })
  }
  const command: Command = { type: 'batch', commands }
  const next = applyCommand(doc, page.id, command)
  return { next, root, command, changes }
}
