import { toRaw } from 'vue'
import { componentDescriptorsAgree } from '../core/registry'
import { cloneBuilderValue, findBuilderNode } from '../core/commands'
import type { BuilderDocument, BuilderJsonValue, BuilderNode } from '../core/types'
import type { EditorComponentDescriptor, TemplatePackage } from '../packages/types'

export function createComponentNode(descriptor: EditorComponentDescriptor, id: string): BuilderNode {
  const children: BuilderNode['children'] = {}
  for (const slotName of Object.keys(descriptor.slots)) children[slotName] = []
  return {
    id,
    kind: descriptor.nodeKind,
    componentType: descriptor.type,
    componentVersion: descriptor.version,
    props: cloneBuilderValue(descriptor.defaultProps) as Record<
      string,
      BuilderJsonValue
    >,
    styles: {},
    responsive: descriptor.type === 'layout.grid' && descriptor.defaultProps.flow === 'columns'
      ? { columns: { base: 1, desktop: 2 }, gap: { base: 16, desktop: 24 } }
      : {},
    effects: [],
    bindings: {},
    visibility: { base: true },
    editor: { locked: false, label: descriptor.displayName },
    children,
  }
}

export function createPaletteNode(
  document: BuilderDocument,
  pkg: TemplatePackage,
  descriptor: EditorComponentDescriptor,
): BuilderNode {
  const registered = toRaw(pkg.components).get(descriptor.type, descriptor.version)
  if (!registered || !componentDescriptorsAgree(registered, toRaw(descriptor))) {
    throw new Error('component_version_unavailable')
  }
  for (let attempt = 0; attempt < 16; attempt++) {
    const id = `bnode_${globalThis.crypto.randomUUID()}`
    if (!findBuilderNode(document, id)) return createComponentNode(descriptor, id)
  }
  throw new Error('secure_id_collision')
}
