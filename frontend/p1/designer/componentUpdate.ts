import { binding } from './bindings'
import type { ComponentFile } from './componentFile'
import { applyCommand, findNode } from './engine'
import { canOverrideText } from './instances'
import { indexLayers } from './layerMove'
import { variantFields, type Command, type ComponentVariant, type DesignDoc, type DesignNode, type NodePatch } from './model'
import { variantLabels, variantLimit, variantMasks, variantValue, type VariantField } from './variant'

interface Difference {
  key: string
  name: string
  before: string
  after: string
  reason?: string
  change: { id: string; patch: NodePatch } | {
    variant: ComponentVariant
    local?: ComponentVariant
    fields: VariantField[]
  }
}

function describeVariant(item?: ComponentVariant) {
  if (!item) return '未创建'
  return variantFields.flatMap((key) => item.style[key] === undefined ? [] : [variantLabels[key] + ' ' + variantValue(key, item.style)]).join('、')
}

// 只统计本次变更涉及的实际覆盖。断点值可能只遮住某一端，不能据此认定整个实例没有变化。
export function protectedChanges(row: Difference, target: DesignNode, instance: DesignNode, keep: VariantField[]) {
  const { change } = row
  if (instance.kind !== 'instance' || instance.sourceId !== target.id) return []
  if ('variant' in change) {
    if (!change.local || instance.variantId !== change.local.id) return []
    // 来源移除的字段也可能被实例遮住，按新旧字段并集检查。
    const affected = { ...change.local.style, ...change.variant.style }
    for (const field of variantFields) {
      if (keep.includes(field) || !change.fields.includes(field)) delete affected[field]
    }
    return variantMasks(instance, affected)
  }
  const field = target.componentProps?.find(item => item.targetId === change.id)
  if (field && instance.propValues?.some(item => item.id === field.id)) return [field.name]
  if (change.id === target.id ? instance.customText : instance.textOverrides?.some(item => item.id === change.id))
    return [field?.name ?? '根文案']
  return []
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
    const match = target.componentProps?.find((item) => item.name.trim() === prop.name.trim() && item.kind === prop.kind)
    if (!match || match.targetId === target.id || prop.targetId === source.id) continue
    const local = layers.get(match.targetId)?.node
    const remote = findNode(source.children, prop.targetId)
    if (local && remote && local.kind === remote.kind) content(local, remote, '属性 · ' + prop.name)
  }
  for (const variant of source.variants ?? []) {
    const local = target.variants?.find((item) => item.name.trim() === variant.name.trim())
    const fields = variantFields.filter(key => local?.style[key] !== variant.style[key])
    if (!fields.length) continue
    rows.push({
      key: 'variant:' + variant.id, name: '变体 · ' + variant.name,
      before: describeVariant(local), after: describeVariant(variant),
      reason: layers.get(target.id)?.locked ? '源组件已锁定'
        : !local && (target.variants?.length ?? 0) >= variantLimit ? '本地变体已满' : undefined,
      change: { variant, local, fields },
    })
  }
  return rows
}

export function planComponentUpdate(
  doc: DesignDoc, pageId: string, targetId: string, file: ComponentFile, keys: readonly string[],
  keep: ReadonlyMap<string, VariantField[]> = new Map(),
) {
  const wanted = new Set(keys)
  const rows = componentDifferences(doc, pageId, targetId, file).filter((row) => wanted.has(row.key))
  if (!keys.length || rows.length !== keys.length || rows.some((row) => row.reason) ||
      [...keep.keys()].some(key => !wanted.has(key)))
    throw new Error('选中差异已失效或不可编辑，请重新选择')
  const page = doc.pages.find((item) => item.id === pageId)!
  const target = findNode(page.nodes, targetId)!
  const variants = [...(target.variants ?? [])]
  const commands: Command[] = []
  let variantsChanged = false
  for (const { key, change } of rows) {
    const retained = keep.get(key) ?? []
    if (retained.length && (!('variant' in change) || !change.local ||
        retained.some(field => !change.fields.includes(field)) || change.fields.every(field => retained.includes(field))))
      throw new Error('保留项已失效或没有需要更新的字段')
    if ('variant' in change) {
      const { variant, local } = change
      // 同名保留本地 ID，引用它的实例和单独覆盖不迁移。
      if (!local) {
        if (variants.length >= variantLimit) throw new Error('新增变体超过剩余名额')
        variants.push({ id: crypto.randomUUID(), name: variant.name.trim(), style: { ...variant.style } })
      } else {
        const style = { ...variant.style }
        for (const field of retained) {
          if (local.style[field] === undefined) delete style[field]
          else Object.assign(style, { [field]: local.style[field] })
        }
        if (!Object.keys(style).length) throw new Error('「' + local.name + '」需保留至少一项外观')
        variants[variants.indexOf(local)] = { ...local, style }
      }
      variantsChanged = true
    } else commands.push({ type: 'patch', ...change })
  }
  if (variantsChanged) commands.push({ type: 'patch', id: target.id, patch: { variants } })
  const command: Command = { type: 'batch', commands }
  const next = applyCommand(doc, pageId, command)
  const updated = findNode(next.pages.find((item) => item.id === pageId)!.nodes, targetId)!
  return { command, next, updated }
}
