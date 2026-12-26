import type { ComponentProp, DesignNode } from './model'
import { componentTitle } from './reusableCatalog'

// 只能暴露源树内的真实目标。遇到实例不追踪 sourceId，避免把投影 ID 写入外层源。
export function exposureSources(source: DesignNode) {
  const items: { label: string; value: string; node: DesignNode }[] = []
  function visit(node: DesignNode, path: string) {
    if (node.kind === 'instance' || node.locked) return
    if (node !== source && node.reusable && node.componentProps?.length)
      items.push({ label: path + ' · ' + componentTitle(node), value: node.id, node })
    node.children.forEach((child, i) => visit(child, path ? path + '.' + (i + 1) : String(i + 1)))
  }
  visit(source, '')
  return items
}

export function exposurePlan(source: DesignNode, childId: string, selected: string[]) {
  const inner = exposureSources(source).find(item => item.value === childId)?.node
  const current = source.componentProps ?? []
  const rows = (inner?.componentProps ?? []).map(field => ({
    field, previous: current.find(item => item.targetId === field.targetId),
  }))
  const changes = rows.filter(({ field, previous }) => selected.includes(field.id) && previous?.name !== field.name)
  const additions = changes.filter(row => !row.previous)
  const next = current.map(item => {
    const rename = changes.find(row => row.previous === item)
    return rename ? { ...item, name: rename.field.name } : item
  })
  const names = [...next, ...additions.map(row => row.field)].map(item => item.name.trim())
  const error = !source.reusable || !inner || selected.length !== changes.length ? '属性已变化，请重新选择'
    : names.length > 16 ? '外层组件最多定义 16 个属性'
    : names.length !== new Set(names).size ? '与外层属性重名，请先调整名称' : ''
  function build(): ComponentProp[] | undefined {
    if (error || !changes.length) return
    // 已暴露的属性保留外层标识，已有实例的 propValues 无需迁移。
    return [...next, ...additions.map(({ field }) => ({ ...field, id: crypto.randomUUID() }))]
  }
  return { rows, changes, error, build }
}
