import { i18n } from '../../../i18n'
import { validComponentKey } from '../core/projectComponents'
import { builderT } from '../builderI18n'
import type { BuilderDocument, BuilderNode, ProjectComponentField } from '../core/types'
import type { TemplatePackage } from '../packages/types'

export const projectT = (key: string, values?: Record<string, string | number>) =>
  builderT('studio.projectComponent.' + key, values)

export interface StructureEntry {
  node: BuilderNode
  parent?: BuilderNode
  slot: string
  index: number
  depth: number
}

export function* structureEntries(root: BuilderNode): Generator<StructureEntry> {
  const pending: StructureEntry[] = [{ node: root, slot: '', index: 0, depth: 0 }]
  while (pending.length) {
    const entry = pending.pop()!
    yield entry
    for (const [slot, children] of Object.entries(entry.node.children).reverse()) {
      for (let index = children.length - 1; index >= 0; index--) {
        pending.push({ node: children[index]!, parent: entry.node, slot, index, depth: entry.depth + 1 })
      }
    }
  }
}

export function* subtree(root: BuilderNode): Generator<BuilderNode> {
  for (const entry of structureEntries(root)) yield entry.node
}

export function sourceParent(document: BuilderDocument, id: string) {
  for (const page of document.pages) {
    for (const { node, parent, slot } of structureEntries(page.root)) {
      if (node.id === id && parent) return { parent, slot }
    }
  }
}

export function typeTitle(type: string, pkg: TemplatePackage): string {
  const key = 'studio.block.' + type
  return pkg.id === 'personal-site' && i18n.global.te(key) ? builderT(key) : pkg.editorComponents.get(type)?.displayName ?? type
}

export function nodeTitle(node: BuilderNode, pkg: TemplatePackage): string {
  return typeTitle(node.componentType, pkg)
}

export function overriddenKeys(document: BuilderDocument, definitionId: string) {
  const keys = new Set<string>()
  for (const page of document.pages) {
    for (const instance of subtree(page.root)) {
      if (instance.componentType !== 'project.instance' || instance.props.definitionId !== definitionId) continue
      for (const key of Object.keys(JSON.parse(String(instance.props.values)))) keys.add(key)
    }
  }
  return keys
}

export function propertyTitle(node: BuilderNode, property: string, pkg: TemplatePackage): string {
  const key = 'studio.projectComponent.property.' + property
  const descriptor = pkg.editorComponents.get(node.componentType)
  const field = descriptor?.inspector.find(item => item.target.type === 'UpdateProps' && item.target.property === property)
  return i18n.global.te(key) ? builderT(key) : field?.label ?? property
}

export function fieldChoices(root: BuilderNode, pkg: TemplatePackage, existing: ProjectComponentField[]) {
  const keys = new Set(existing.map(field => field.key))
  const labels = new Set(existing.map(field => field.label))
  const choices = []
  for (const node of subtree(root)) {
    const descriptor = pkg.editorComponents.get(node.componentType)
    for (const [property, schema] of Object.entries(descriptor?.propertySchemas ?? {})) {
      if (typeof node.props[property] !== 'string' || !['text', 'asset', 'enum'].includes(schema.kind)) continue
      const current = existing.find(field => field.nodeId === node.id && field.property === property)
      const label = propertyTitle(node, property, pkg)
      // 属性名在兄弟节点之间可能相同。已公开的字段始终保留键，其他字段使用确定性的递增后缀。
      const base = validComponentKey(property) ? property.slice(0, 50) : 'field'
      let key = base
      let displayLabel = label
      if (!current) {
        let suffix = 2
        while (keys.has(key)) key = base + suffix++
        keys.add(key)
        suffix = 2
        while (labels.has(displayLabel)) displayLabel = label + ' ' + suffix++
        labels.add(displayLabel)
      }
      choices.push({
        field: current ? { ...current } : { key, label: displayLabel, nodeId: node.id, property },
        nodeLabel: nodeTitle(node, pkg), propertyLabel: label, preview: schema.kind === 'text' ? String(node.props[property]).slice(0, 60) : '', recommended: schema.kind !== 'enum',
      })
    }
  }
  return choices
}
