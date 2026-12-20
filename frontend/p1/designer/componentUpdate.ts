import { binding } from './bindings'
import type { ComponentFile } from './componentFile'
import { applyCommand, findNode } from './engine'
import { canOverrideText } from './instances'
import { indexLayers } from './layerMove'
import { variantFields, type Command, type ComponentVariant, type DesignDoc, type DesignNode, type NodePatch } from './model'
import { variantLabels } from './variant'

interface Difference {
  key: string
  name: string
  before: string
  after: string
  reason?: string
  change: { id: string; patch: NodePatch } | { variant: ComponentVariant }
}

function describeVariant(item?: ComponentVariant) {
  if (!item) return '未创建'
  return variantFields.flatMap((key) => item.style[key] === undefined ? [] : [variantLabels[key] + ' ' + item.style[key]]).join('、')
}

// 外部 ID 不具有本地身份。仅接受已校验片段，按同名同类型属性对齐，禁止根据序号猜测对应层。
export function componentDifferences(doc: DesignDoc, pageId: string, targetId: string, file: ComponentFile) {
  const page = doc.pages.find((item) => item.id === pageId)
  const layers = indexLayers(page?.nodes ?? [])
  const target = layers.get(targetId)?.node
  const source = file.root
  if (!target?.reusable || target.kind !== source.kind) throw new Error('请在当前页选择同类型的源组件')
  const rows: Difference[] = []
  function content(local: DesignNode, remote: DesignNode, name: string) {
    const visible = local.kind === 'section'
    const before = visible ? (local.hidden ? '隐藏' : '显示') : local.text
    const after = visible ? (remote.hidden ? '隐藏' : '显示') : remote.text
    if (before === after) return
    const layer = layers.get(local.id)
    let reason = layer?.locked ? '图层或上级已锁定' : ''
    if (local.textRuns?.length || remote.textRuns?.length) reason = '含局部文字样式，不按纯文本更新'
    for (let cursor = layer; cursor && cursor.node !== target; cursor = cursor.parent)
      if (cursor.node.reusable) reason = '属于另一源组件'
    for (const [, key] of after.matchAll(binding)) {
      const variable = doc.variables?.find((item) => item.key === key)
      if (!variable || variable.value !== file.design.variables?.find((item) => item.key === key)?.value)
        reason = '变量「' + key + '」缺失或值不同'
    }
    rows.push({
      key: 'content:' + local.id, name, before, after, reason,
      change: { id: local.id, patch: visible ? { hidden: !!remote.hidden } : { text: remote.text } },
    })
  }
  if (canOverrideText(target)) content(target, source, '根文案')
  for (const prop of source.componentProps ?? []) {
    const match = target.componentProps?.find((item) => item.name === prop.name && item.kind === prop.kind)
    if (!match || match.targetId === target.id || prop.targetId === source.id) continue
    const local = layers.get(match.targetId)?.node
    const remote = findNode(source.children, prop.targetId)
    if (local && remote && local.kind === remote.kind) content(local, remote, '属性 · ' + prop.name)
  }
  for (const variant of source.variants ?? []) {
    const local = target.variants?.find((item) => item.name === variant.name)
    if (local && variantFields.every((key) => local.style[key] === variant.style[key])) continue
    rows.push({
      key: 'variant:' + variant.id, name: '变体 · ' + variant.name,
      before: describeVariant(local), after: describeVariant(variant),
      reason: layers.get(target.id)?.locked ? '源组件已锁定' : undefined,
      change: { variant },
    })
  }
  return rows
}

export function planComponentUpdate(
  doc: DesignDoc, pageId: string, targetId: string, file: ComponentFile, keys: readonly string[],
) {
  const wanted = new Set(keys)
  const rows = componentDifferences(doc, pageId, targetId, file).filter((row) => wanted.has(row.key))
  if (!keys.length || rows.length !== keys.length || rows.some((row) => row.reason))
    throw new Error('选中差异已失效或不可编辑，请重新选择')
  const page = doc.pages.find((item) => item.id === pageId)!
  const target = findNode(page.nodes, targetId)!
  const variants = [...(target.variants ?? [])]
  const commands: Command[] = []
  let variantsChanged = false
  for (const { change } of rows) {
    if ('variant' in change) {
      const { name, style } = change.variant
      const index = variants.findIndex((item) => item.name === name)
      // 同名保留本地 ID，引用它的实例和单独覆盖不迁移。
      if (index < 0) variants.push({ id: crypto.randomUUID(), name, style: { ...style } })
      else variants[index] = { ...variants[index], style: { ...style } }
      variantsChanged = true
    } else commands.push({ type: 'patch', ...change })
  }
  if (variantsChanged) commands.push({ type: 'patch', id: target.id, patch: { variants } })
  const command: Command = { type: 'batch', commands }
  const next = applyCommand(doc, pageId, command)
  const updated = findNode(next.pages.find((item) => item.id === pageId)!.nodes, targetId)!
  return { command, next, updated }
}
