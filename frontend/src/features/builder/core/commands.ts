import type { ComponentRegistry } from './registry'
import type {
  BreakpointId,
  BuilderDocument,
  BuilderNode,
  DataBinding,
  ResponsiveValue,
} from './types'
import { validateBuilderDocument } from './validation'

export type BuilderCommand =
  | { type: 'InsertNode'; parentId: string; slot: string; index: number; node: BuilderNode }
  | { type: 'MoveNode'; nodeId: string; parentId: string; slot: string; index: number }
  | { type: 'RemoveNode'; nodeId: string }
  | { type: 'DuplicateNode'; nodeId: string; newIds: Record<string, string> }
  | { type: 'WrapNodes'; nodeIds: string[]; parentId: string; slot: string; index: number; wrapper: BuilderNode }
  | { type: 'UpdateProps'; nodeId: string; patch: Record<string, unknown> }
  | { type: 'UpdateResponsiveValue'; nodeId: string; property: string; breakpoint: BreakpointId; value: unknown }
  | { type: 'BindDataSource'; nodeId: string; property: string; binding: DataBinding | null }
  | { type: 'ApplyTheme'; themeId: string }
  | { type: 'RestoreSnapshot'; document: BuilderDocument }
  | { type: 'RestoreProps'; nodeId: string; props: Record<string, unknown> }
  | { type: 'RestoreResponsiveProperty'; nodeId: string; property: string; existed: boolean; value?: ResponsiveValue<unknown> }
  | { type: 'RestoreBindingProperty'; nodeId: string; property: string; existed: boolean; value?: DataBinding }

export interface BuilderCommandResult {
  document: BuilderDocument
  inverse: BuilderCommand
}

interface NodeLocation {
  node: BuilderNode
  pageIndex: number
  parent?: NodeLocation
  slot?: string
  index?: number
}

function locateNode(document: BuilderDocument, nodeId: string): NodeLocation | undefined {
  for (let pageIndex = 0; pageIndex < document.pages.length; pageIndex += 1) {
    const root = document.pages[pageIndex]!.root
    const stack: NodeLocation[] = [{ node: root, pageIndex }]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (current.node.id === nodeId) return current
      for (const [slot, children] of Object.entries(current.node.children)) {
        for (let index = children.length - 1; index >= 0; index -= 1) {
          stack.push({
            node: children[index]!,
            pageIndex,
            parent: current,
            slot,
            index,
          })
        }
      }
    }
  }
  return undefined
}

function defineOwn(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

function createCloneContainer(source: object): object {
  if (Array.isArray(source)) {
    const target: unknown[] = []
    // Object.keys omits Array#length; preserving it keeps trailing sparse
    // entries semantically identical without making the traversal recursive.
    target.length = source.length
    return target
  }
  return Object.create(Object.getPrototypeOf(source) === null ? null : Object.prototype)
}

/**
 * Iteratively clones JSON-compatible builder data without invoking the magic
 * `__proto__` setter. A visited map also preserves repeated references and
 * makes the boundary safe if an invalid cyclic payload is inspected later.
 */
export function cloneBuilderValue<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value
  const root = createCloneContainer(value)
  const clones = new Map<object, object>([[value, root]])
  const pending: Array<{ source: object; target: object }> = [
    { source: value, target: root },
  ]
  while (pending.length > 0) {
    const { source, target } = pending.pop()!
    for (const key of Object.keys(source)) {
      const descriptor = Object.getOwnPropertyDescriptor(source, key)
      const child = descriptor?.value
      if (typeof child === 'object' && child !== null) {
        let childClone = clones.get(child)
        if (childClone === undefined) {
          childClone = createCloneContainer(child)
          clones.set(child, childClone)
          pending.push({ source: child, target: childClone })
        }
        defineOwn(target, key, childClone)
      } else {
        defineOwn(target, key, child)
      }
    }
  }
  return root as T
}

function copyOwnRecord<T extends object>(source: T): T {
  const target = Object.create(Object.getPrototypeOf(source) === null ? null : Object.prototype) as T
  const values = source as Record<string, unknown>
  for (const key of Object.keys(source)) defineOwn(target, key, values[key])
  return target
}

/** Read-only lookup used by command consumers and tests. */
export function findBuilderNode(document: BuilderDocument, nodeId: string): BuilderNode | undefined {
  return locateNode(document, nodeId)?.node
}

function assertValidDocument(document: BuilderDocument, registry: ComponentRegistry, label: string): void {
  const errors = validateBuilderDocument(document, registry)
  if (errors.length > 0) {
    const first = errors[0]!
    throw new Error(`${label} is invalid (${first.code} at ${first.path}): ${first.message}`)
  }
}

function assertIndex(index: number, length: number): void {
  if (!Number.isSafeInteger(index) || index < 0 || index > length) {
    throw new Error(`Index ${String(index)} is outside the insertion range 0..${length}`)
  }
}

function replaceAtLocation(
  document: BuilderDocument,
  location: NodeLocation,
  replacement: BuilderNode,
): BuilderDocument {
  let rebuilt = replacement
  let cursor = location
  while (cursor.parent !== undefined) {
    const parent = cursor.parent
    const slot = cursor.slot!
    const index = cursor.index!
    const children = [...parent.node.children[slot]!]
    children[index] = rebuilt
    const childSlots = copyOwnRecord(parent.node.children)
    defineOwn(childSlots, slot, children)
    rebuilt = {
      ...parent.node,
      children: childSlots,
    }
    cursor = parent
  }
  const pages = [...document.pages]
  pages[location.pageIndex] = { ...pages[location.pageIndex]!, root: rebuilt }
  return { ...document, pages }
}

function requireLocation(document: BuilderDocument, nodeId: string): NodeLocation {
  const location = locateNode(document, nodeId)
  if (location === undefined) throw new Error(`Builder node ${nodeId} does not exist`)
  return location
}

function requireNonRoot(location: NodeLocation, operation: string): NodeLocation {
  if (location.parent === undefined) throw new Error(`Cannot ${operation} a page root node`)
  return location.parent
}

function removeNode(document: BuilderDocument, location: NodeLocation): BuilderDocument {
  const parentLocation = requireNonRoot(location, 'remove')
  const slot = location.slot!
  const children = [...parentLocation.node.children[slot]!]
  children.splice(location.index!, 1)
  const childSlots = copyOwnRecord(parentLocation.node.children)
  defineOwn(childSlots, slot, children)
  return replaceAtLocation(document, parentLocation, {
    ...parentLocation.node,
    children: childSlots,
  })
}

function insertNode(
  document: BuilderDocument,
  parentId: string,
  slot: string,
  index: number,
  child: BuilderNode,
): BuilderDocument {
  const parent = requireLocation(document, parentId)
  if (!Object.hasOwn(parent.node.children, slot) || !Array.isArray(parent.node.children[slot])) {
    throw new Error(`Slot ${parent.node.componentType}.${slot} does not exist`)
  }
  const children = parent.node.children[slot]!
  assertIndex(index, children.length)
  const nextChildren = [...children]
  nextChildren.splice(index, 0, child)
  const childSlots = copyOwnRecord(parent.node.children)
  defineOwn(childSlots, slot, nextChildren)
  return replaceAtLocation(document, parent, {
    ...parent.node,
    children: childSlots,
  })
}

function collectNodeIds(root: BuilderNode): string[] {
  const ids: string[] = []
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()!
    ids.push(current.id)
    for (const children of Object.values(current.children)) {
      for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]!)
    }
  }
  return ids
}

function cloneDuplicate(root: BuilderNode, newIds: Record<string, string>, document: BuilderDocument): BuilderNode {
  const sourceIds = collectNodeIds(root)
  const mappingKeys = Object.keys(newIds)
  if (mappingKeys.length !== sourceIds.length || sourceIds.some((id) => !Object.hasOwn(newIds, id))) {
    throw new Error('DuplicateNode newIds must map every source subtree ID exactly once')
  }
  const targetIds = Object.values(newIds)
  if (targetIds.some((id) => typeof id !== 'string' || id.trim() === '') || new Set(targetIds).size !== targetIds.length) {
    throw new Error('DuplicateNode newIds values must be unique non-empty strings')
  }
  if (targetIds.some((id) => findBuilderNode(document, id) !== undefined)) {
    throw new Error('DuplicateNode newIds conflict with an existing document node')
  }
  const duplicate = cloneBuilderValue(root)
  const stack = [duplicate]
  while (stack.length > 0) {
    const current = stack.pop()!
    current.id = newIds[current.id]!
    for (const children of Object.values(current.children)) stack.push(...children)
  }
  return duplicate
}

function mapBreakpoint(breakpoint: BreakpointId): 'base' | 'tablet' | 'desktop' {
  return breakpoint === 'mobile' ? 'base' : breakpoint
}

/**
 * Executes one immutable editor operation.
 *
 * `MoveNode.index` is always interpreted against the destination list after
 * the source node has been removed. This makes same-slot forward and backward
 * moves use the same indexing rule as cross-container moves.
 *
 * Ordinary operations produce compact command-level inverses. Only wrapping
 * (which changes several sibling relationships atomically) and explicit
 * snapshot restoration retain an owned snapshot inverse.
 */
export function executeBuilderCommand(
  document: BuilderDocument,
  registry: ComponentRegistry,
  command: BuilderCommand,
): BuilderCommandResult {
  assertValidDocument(document, registry, 'Input builder document')
  let inverse: BuilderCommand
  let next: BuilderDocument

  switch (command.type) {
    case 'InsertNode': {
      const child = cloneBuilderValue(command.node)
      next = insertNode(document, command.parentId, command.slot, command.index, child)
      inverse = { type: 'RemoveNode', nodeId: child.id }
      break
    }
    case 'MoveNode': {
      const source = requireLocation(document, command.nodeId)
      const originalParent = requireNonRoot(source, 'move')
      const withoutSource = removeNode(document, source)
      next = insertNode(withoutSource, command.parentId, command.slot, command.index, source.node)
      inverse = {
        type: 'MoveNode',
        nodeId: command.nodeId,
        parentId: originalParent.node.id,
        slot: source.slot!,
        index: source.index!,
      }
      break
    }
    case 'RemoveNode': {
      const source = requireLocation(document, command.nodeId)
      const originalParent = requireNonRoot(source, 'remove')
      next = removeNode(document, source)
      inverse = {
        type: 'InsertNode',
        parentId: originalParent.node.id,
        slot: source.slot!,
        index: source.index!,
        node: cloneBuilderValue(source.node),
      }
      break
    }
    case 'DuplicateNode': {
      const source = requireLocation(document, command.nodeId)
      const parent = requireNonRoot(source, 'duplicate')
      const duplicate = cloneDuplicate(source.node, command.newIds, document)
      next = insertNode(document, parent.node.id, source.slot!, source.index! + 1, duplicate)
      inverse = { type: 'RemoveNode', nodeId: duplicate.id }
      break
    }
    case 'WrapNodes': {
      if (command.nodeIds.length === 0 || new Set(command.nodeIds).size !== command.nodeIds.length) {
        throw new Error('WrapNodes requires one or more unique node IDs')
      }
      const parent = requireLocation(document, command.parentId)
      const siblings = parent.node.children[command.slot]
      if (!Object.hasOwn(parent.node.children, command.slot) || !Array.isArray(siblings)) {
        throw new Error(`Slot ${parent.node.componentType}.${command.slot} does not exist`)
      }
      const positions = command.nodeIds.map((id) => siblings.findIndex((node) => node.id === id))
      if (positions.some((position) => position < 0) || positions.some((position, index) => index > 0 && position !== positions[index - 1]! + 1)) {
        throw new Error('WrapNodes nodes must be contiguous siblings in the requested order')
      }
      const start = positions[0]!
      const selected = siblings.slice(start, start + command.nodeIds.length)
      const remaining = [...siblings]
      remaining.splice(start, selected.length)
      assertIndex(command.index, remaining.length)
      const wrapper = cloneBuilderValue(command.wrapper)
      if (Object.values(wrapper.children).some((children) => children.length > 0) || !Object.hasOwn(wrapper.children, 'default')) {
        throw new Error('WrapNodes wrapper must provide an empty default slot and no existing children')
      }
      const wrapperSlots = copyOwnRecord(wrapper.children)
      defineOwn(wrapperSlots, 'default', selected)
      wrapper.children = wrapperSlots
      remaining.splice(command.index, 0, wrapper)
      const childSlots = copyOwnRecord(parent.node.children)
      defineOwn(childSlots, command.slot, remaining)
      next = replaceAtLocation(document, parent, {
        ...parent.node,
        children: childSlots,
      })
      inverse = { type: 'RestoreSnapshot', document: cloneBuilderValue(document) }
      break
    }
    case 'UpdateProps': {
      const location = requireLocation(document, command.nodeId)
      const props = copyOwnRecord(location.node.props)
      inverse = {
        type: 'RestoreProps',
        nodeId: command.nodeId,
        props: cloneBuilderValue(location.node.props),
      }
      for (const [key, value] of Object.entries(command.patch)) {
        if (value === undefined) delete props[key]
        else defineOwn(props, key, cloneBuilderValue(value))
      }
      next = replaceAtLocation(document, location, { ...location.node, props })
      break
    }
    case 'RestoreProps': {
      const location = requireLocation(document, command.nodeId)
      inverse = {
        type: 'RestoreProps',
        nodeId: command.nodeId,
        props: cloneBuilderValue(location.node.props),
      }
      next = replaceAtLocation(document, location, {
        ...location.node,
        props: cloneBuilderValue(command.props),
      })
      break
    }
    case 'UpdateResponsiveValue': {
      const location = requireLocation(document, command.nodeId)
      const key = mapBreakpoint(command.breakpoint)
      const existed = Object.hasOwn(location.node.responsive, command.property)
      const previous = existed ? location.node.responsive[command.property] : undefined
      inverse = {
        type: 'RestoreResponsiveProperty',
        nodeId: command.nodeId,
        property: command.property,
        existed,
        ...(existed ? { value: cloneBuilderValue(previous!) } : {}),
      }
      const responsiveValue = previous === undefined
        ? { base: undefined }
        : copyOwnRecord(previous)
      defineOwn(responsiveValue, key, cloneBuilderValue(command.value))
      const responsive = copyOwnRecord(location.node.responsive)
      defineOwn(responsive, command.property, responsiveValue)
      next = replaceAtLocation(document, location, {
        ...location.node,
        responsive,
      })
      break
    }
    case 'RestoreResponsiveProperty': {
      const location = requireLocation(document, command.nodeId)
      const existed = Object.hasOwn(location.node.responsive, command.property)
      const previous = existed ? location.node.responsive[command.property] : undefined
      inverse = {
        type: 'RestoreResponsiveProperty',
        nodeId: command.nodeId,
        property: command.property,
        existed,
        ...(existed ? { value: cloneBuilderValue(previous!) } : {}),
      }
      const responsive = copyOwnRecord(location.node.responsive)
      if (command.existed) defineOwn(responsive, command.property, cloneBuilderValue(command.value!))
      else delete responsive[command.property]
      next = replaceAtLocation(document, location, { ...location.node, responsive })
      break
    }
    case 'BindDataSource': {
      const location = requireLocation(document, command.nodeId)
      const existed = Object.hasOwn(location.node.bindings, command.property)
      const previous = existed ? location.node.bindings[command.property] : undefined
      inverse = {
        type: 'RestoreBindingProperty',
        nodeId: command.nodeId,
        property: command.property,
        existed,
        ...(existed ? { value: cloneBuilderValue(previous!) } : {}),
      }
      const bindings = copyOwnRecord(location.node.bindings)
      if (command.binding === null) delete bindings[command.property]
      else defineOwn(bindings, command.property, cloneBuilderValue(command.binding))
      next = replaceAtLocation(document, location, { ...location.node, bindings })
      break
    }
    case 'RestoreBindingProperty': {
      const location = requireLocation(document, command.nodeId)
      const existed = Object.hasOwn(location.node.bindings, command.property)
      const previous = existed ? location.node.bindings[command.property] : undefined
      inverse = {
        type: 'RestoreBindingProperty',
        nodeId: command.nodeId,
        property: command.property,
        existed,
        ...(existed ? { value: cloneBuilderValue(previous!) } : {}),
      }
      const bindings = copyOwnRecord(location.node.bindings)
      if (command.existed) defineOwn(bindings, command.property, cloneBuilderValue(command.value!))
      else delete bindings[command.property]
      next = replaceAtLocation(document, location, { ...location.node, bindings })
      break
    }
    case 'ApplyTheme': {
      if (command.themeId.trim() === '') throw new Error('Theme ID must be a non-empty string')
      inverse = { type: 'ApplyTheme', themeId: document.globalSettings.defaultThemeId }
      next = {
        ...document,
        globalSettings: { ...document.globalSettings, defaultThemeId: command.themeId },
      }
      break
    }
    case 'RestoreSnapshot': {
      inverse = { type: 'RestoreSnapshot', document: cloneBuilderValue(document) }
      next = cloneBuilderValue(command.document)
      break
    }
  }

  assertValidDocument(next, registry, 'Command result')
  return { document: next, inverse }
}
