import { locate } from './engine'
import type { ComponentProp, DesignNode } from './model'
import { componentTitle } from './reusableCatalog'

// 只索引源中的真实节点，不展开嵌套实例的投影。同名容器用源内序号区分。
export function nestedSlots(source: DesignNode) {
  const slots: { node: DesignNode; path: string; number: string }[] = []
  function visit(parent: DesignNode, path: string, prefix: string) {
    parent.children.forEach((child, i) => {
      const number = prefix + (i + 1)
      if (child.kind === 'instance') slots.push({ node: child, path, number })
      else if (child.children.length) visit(child, path + ' / ' + componentTitle(child), number + '.')
    })
  }
  visit(source, componentTitle(source), '')
  return slots
}

export function slotValue(source: DesignNode, node: DesignNode, field: ComponentProp) {
  const legacy = field.targetId === source.id
    ? node.customText || undefined
    : node.textOverrides?.find(entry => entry.id === field.targetId)?.text
  const named = node.propValues?.find(item => item.id === field.id)?.value
  return { value: named ?? legacy, legacy: named === undefined && legacy !== undefined }
}

export function slotDisplay(value: string | boolean) {
  return typeof value === 'boolean' ? value ? '显示' : '隐藏' : value || '空文案'
}

// 在小样中只替换通往真实实例的路径，避免写入源，也不联动同源的其它插槽。
export function previewInOwner(owner: DesignNode, draft: DesignNode) {
  let item = locate([owner], draft.id)
  if (!item?.parent || item.node.kind !== 'instance' || item.node.sourceId !== draft.sourceId) return
  let next = draft
  while (item.parent) {
    const { node } = item.parent
    const children = node.children.slice()
    children[item.index] = next
    next = { ...node, children }
    item = item.parent
  }
  return next
}
