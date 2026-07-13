import { createFixtureRegistry, type ComponentRegistry } from './registry'
import type {
  BreakpointId,
  BuilderDocument,
  BuilderNode,
  DataBinding,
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

export interface BuilderCommandResult {
  document: BuilderDocument
  inverse: BuilderCommand
}

interface AncestorStep {
  node: BuilderNode
  slot: string
  index: number
}

interface NodeLocation {
  node: BuilderNode
  pageIndex: number
  ancestors: AncestorStep[]
}

function locateNode(document: BuilderDocument, nodeId: string): NodeLocation | undefined {
  for (let pageIndex = 0; pageIndex < document.pages.length; pageIndex += 1) {
    const root = document.pages[pageIndex]!.root
    const stack: Array<{ node: BuilderNode; ancestors: AncestorStep[] }> = [
      { node: root, ancestors: [] },
    ]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (current.node.id === nodeId) return { ...current, pageIndex }
      for (const [slot, children] of Object.entries(current.node.children)) {
        for (let index = children.length - 1; index >= 0; index -= 1) {
          stack.push({
            node: children[index]!,
            ancestors: [...current.ancestors, { node: current.node, slot, index }],
          })
        }
      }
    }
  }
  return undefined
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
  for (let level = location.ancestors.length - 1; level >= 0; level -= 1) {
    const step = location.ancestors[level]!
    const children = [...step.node.children[step.slot]!]
    children[step.index] = rebuilt
    rebuilt = {
      ...step.node,
      children: { ...step.node.children, [step.slot]: children },
    }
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

function requireNonRoot(location: NodeLocation, operation: string): AncestorStep {
  const parent = location.ancestors.at(-1)
  if (parent === undefined) throw new Error(`Cannot ${operation} a page root node`)
  return parent
}

function removeNode(document: BuilderDocument, location: NodeLocation): BuilderDocument {
  const edge = requireNonRoot(location, 'remove')
  const parentLocation: NodeLocation = {
    node: edge.node,
    pageIndex: location.pageIndex,
    ancestors: location.ancestors.slice(0, -1),
  }
  const children = [...edge.node.children[edge.slot]!]
  children.splice(edge.index, 1)
  return replaceAtLocation(document, parentLocation, {
    ...edge.node,
    children: { ...edge.node.children, [edge.slot]: children },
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
  return replaceAtLocation(document, parent, {
    ...parent.node,
    children: { ...parent.node.children, [slot]: nextChildren },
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
  const duplicate = structuredClone(root)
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
 * Inverses intentionally use an owned snapshot. It is larger than a terse
 * command-specific inverse, but guarantees exact restoration when a command
 * changes multiple ancestry paths. Normal command results still clone only the
 * affected paths and structurally share unrelated document state.
 */
export function executeBuilderCommand(
  document: BuilderDocument,
  command: BuilderCommand,
  registry: ComponentRegistry = createFixtureRegistry(),
): BuilderCommandResult {
  assertValidDocument(document, registry, 'Input builder document')
  const inverse: BuilderCommand = { type: 'RestoreSnapshot', document: structuredClone(document) }
  let next: BuilderDocument

  switch (command.type) {
    case 'InsertNode': {
      const child = structuredClone(command.node)
      next = insertNode(document, command.parentId, command.slot, command.index, child)
      break
    }
    case 'MoveNode': {
      const source = requireLocation(document, command.nodeId)
      requireNonRoot(source, 'move')
      const withoutSource = removeNode(document, source)
      next = insertNode(withoutSource, command.parentId, command.slot, command.index, source.node)
      break
    }
    case 'RemoveNode': {
      next = removeNode(document, requireLocation(document, command.nodeId))
      break
    }
    case 'DuplicateNode': {
      const source = requireLocation(document, command.nodeId)
      const edge = requireNonRoot(source, 'duplicate')
      const duplicate = cloneDuplicate(source.node, command.newIds, document)
      next = insertNode(document, edge.node.id, edge.slot, edge.index + 1, duplicate)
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
      const wrapper = structuredClone(command.wrapper)
      if (Object.values(wrapper.children).some((children) => children.length > 0) || !Object.hasOwn(wrapper.children, 'default')) {
        throw new Error('WrapNodes wrapper must provide an empty default slot and no existing children')
      }
      wrapper.children = { ...wrapper.children, default: selected }
      remaining.splice(command.index, 0, wrapper)
      next = replaceAtLocation(document, parent, {
        ...parent.node,
        children: { ...parent.node.children, [command.slot]: remaining },
      })
      break
    }
    case 'UpdateProps': {
      const location = requireLocation(document, command.nodeId)
      const props = { ...location.node.props }
      for (const [key, value] of Object.entries(command.patch)) {
        if (value === undefined) delete props[key]
        else props[key] = structuredClone(value)
      }
      next = replaceAtLocation(document, location, { ...location.node, props })
      break
    }
    case 'UpdateResponsiveValue': {
      const location = requireLocation(document, command.nodeId)
      const key = mapBreakpoint(command.breakpoint)
      const previous = location.node.responsive[command.property]
      const responsiveValue = {
        ...(previous ?? { base: undefined }),
        [key]: structuredClone(command.value),
      }
      next = replaceAtLocation(document, location, {
        ...location.node,
        responsive: { ...location.node.responsive, [command.property]: responsiveValue },
      })
      break
    }
    case 'BindDataSource': {
      const location = requireLocation(document, command.nodeId)
      const bindings = { ...location.node.bindings }
      if (command.binding === null) delete bindings[command.property]
      else bindings[command.property] = structuredClone(command.binding)
      next = replaceAtLocation(document, location, { ...location.node, bindings })
      break
    }
    case 'ApplyTheme': {
      if (command.themeId.trim() === '') throw new Error('Theme ID must be a non-empty string')
      next = {
        ...document,
        globalSettings: { ...document.globalSettings, defaultThemeId: command.themeId },
      }
      break
    }
    case 'RestoreSnapshot': {
      next = structuredClone(command.document)
      break
    }
  }

  assertValidDocument(next, registry, 'Command result')
  return { document: next, inverse }
}
