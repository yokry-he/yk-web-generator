import type { ComponentDescriptor, ComponentRegistry } from './registry'
import {
  BUILDER_SCHEMA_VERSION,
  type BuilderDocument,
  type BuilderNode,
  type BuilderNodeKind,
} from './types'

export interface BuilderValidationError {
  code: string
  path: string
  message: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function addError(
  errors: BuilderValidationError[],
  code: string,
  path: string,
  message: string,
) {
  errors.push({ code, path, message })
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isPositiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0
}

/** Canonical UTF-16 lexical order shared with the Go validator. */
function compareCanonicalSlotName(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

const BUILDER_NODE_KINDS = new Set<unknown>([
  'page-root',
  'section',
  'container',
  'grid',
  'stack',
  'slot',
  'component',
] satisfies BuilderNodeKind[])

interface ValidationPath {
  parent?: ValidationPath
  segment: string
}

function appendPath(parent: ValidationPath, segment: string): ValidationPath {
  return { parent, segment }
}

function formatPath(path: ValidationPath, suffix = ''): string {
  const segments: string[] = []
  let current: ValidationPath | undefined = path
  while (current !== undefined) {
    segments.push(current.segment)
    current = current.parent
  }
  return `${segments.reverse().join('')}${suffix}`
}

/**
 * Validates document-owned data without throwing or changing the input.
 *
 * Paths use property access plus zero-based array indexes so the same errors can
 * be attached to API payloads, editor controls, and diagnostics consistently.
 */
export function validateBuilderDocument(
  document: BuilderDocument,
  registry: ComponentRegistry,
): BuilderValidationError[] {
  const errors: BuilderValidationError[] = []
  if (!isRecord(document)) {
    addError(
      errors,
      'document_invalid',
      '',
      'Builder document must be an object.',
    )
    return errors
  }

  if (document.schemaVersion !== BUILDER_SCHEMA_VERSION) {
    addError(
      errors,
      'schema_version_unsupported',
      'schemaVersion',
      `Schema version ${String(document.schemaVersion)} is unsupported; expected ${BUILDER_SCHEMA_VERSION}.`,
    )
  }

  const descriptors = registry.list()
  const knownComponentTypes = new Set(
    descriptors.map((descriptor) => descriptor.type),
  )
  const pages = Array.isArray(document.pages) ? document.pages : []
  const pageIds = new Set<string>()
  const pageKeys = new Set<string>()
  const pageRoutes = new Set<string>()
  const nodeIds = new Set<string>()
  const activeNodes = new WeakSet<object>()
  let homePageCount = 0

  if (!Array.isArray(document.pages)) {
    addError(errors, 'pages_invalid', 'pages', 'Pages must be an array.')
  }

  const reportDuplicate = (
    value: unknown,
    seen: Set<string>,
    code: string,
    path: string,
    label: string,
  ) => {
    if (typeof value !== 'string') return
    if (seen.has(value)) {
      addError(errors, code, path, `${label} ${value} must be unique.`)
      return
    }
    seen.add(value)
  }

  interface PlacementContext {
    parentDescriptor: ComponentDescriptor
    slotDescriptor: ComponentDescriptor['slots'][string]
    slotName: string
  }

  interface EnterFrame {
    kind: 'enter'
    nodeValue: unknown
    path: ValidationPath
    placement?: PlacementContext
  }

  interface ExitFrame {
    kind: 'exit'
    nodeValue: object
  }

  interface SlotFrame {
    kind: 'slot'
    descriptor?: ComponentDescriptor
    slotName: string
    slotPath: ValidationPath
    slotValue: unknown
  }

  type TraversalFrame = EnterFrame | ExitFrame | SlotFrame

  const visitNode = (nodeValue: unknown, rootPath: ValidationPath): void => {
    const frames: TraversalFrame[] = [
      { kind: 'enter', nodeValue, path: rootPath },
    ]

    while (frames.length > 0) {
      const frame = frames.pop()!
      if (frame.kind === 'exit') {
        activeNodes.delete(frame.nodeValue)
        continue
      }

      if (frame.kind === 'slot') {
        const { descriptor, slotName, slotPath, slotValue } = frame
        const hasDeclaredSlot =
          descriptor !== undefined && Object.hasOwn(descriptor.slots, slotName)
        const slotDescriptor = hasDeclaredSlot
          ? descriptor.slots[slotName]
          : undefined
        if (descriptor !== undefined && !hasDeclaredSlot) {
          addError(
            errors,
            'slot_unknown',
            formatPath(slotPath),
            `Slot ${slotName} is not declared by ${descriptor.type}@${descriptor.version}.`,
          )
        }
        if (!Array.isArray(slotValue)) {
          addError(
            errors,
            'slot_children_invalid',
            formatPath(slotPath),
            `Slot ${slotName} must contain an array of child nodes.`,
          )
          continue
        }

        for (
          let childIndex = slotValue.length - 1;
          childIndex >= 0;
          childIndex -= 1
        ) {
          frames.push({
            kind: 'enter',
            nodeValue: slotValue[childIndex],
            path: appendPath(slotPath, `[${childIndex}]`),
            placement:
              descriptor !== undefined && slotDescriptor !== undefined
                ? { parentDescriptor: descriptor, slotDescriptor, slotName }
                : undefined,
          })
        }
        continue
      }

      const { nodeValue: currentValue, path, placement } = frame
      if (!isRecord(currentValue)) {
        addError(
          errors,
          'node_invalid',
          formatPath(path),
          'Builder node must be an object.',
        )
        continue
      }

      if (placement !== undefined) {
        const childType = currentValue.componentType
        const childVersion = currentValue.componentVersion
        const childDescriptor =
          isNonEmptyString(childType) && isPositiveSafeInteger(childVersion)
            ? registry.get(childType, childVersion)
            : undefined
        if (
          childDescriptor !== undefined &&
          isNonEmptyString(childType) &&
          (!childDescriptor.allowedParents.includes(
            placement.parentDescriptor.type,
          ) ||
            !placement.slotDescriptor.accepts.includes(childType) ||
            !registry.canPlace(
              childType,
              placement.parentDescriptor.type,
              placement.slotName,
            ))
        ) {
          addError(
            errors,
            'placement_invalid',
            formatPath(path),
            `Component ${childType} cannot be placed in ${placement.parentDescriptor.type}.${placement.slotName}.`,
          )
        }
      }

      if (activeNodes.has(currentValue)) {
        addError(
          errors,
          'node_cycle_detected',
          formatPath(path),
          'Builder nodes cannot contain reference cycles.',
        )
        continue
      }
      activeNodes.add(currentValue)

      const node = currentValue as unknown as BuilderNode
      const nodeIdValid = isNonEmptyString(node.id)
      const componentTypeValid = isNonEmptyString(node.componentType)
      const nodeKindValid = BUILDER_NODE_KINDS.has(node.kind)
      const componentVersionValid = isPositiveSafeInteger(
        node.componentVersion,
      )

      if (!nodeIdValid) {
        addError(
          errors,
          'node_id_invalid',
          formatPath(path, '.id'),
          'Node ID must be a non-empty string.',
        )
      } else {
        reportDuplicate(
          node.id,
          nodeIds,
          'node_id_duplicate',
          formatPath(path, '.id'),
          'Node ID',
        )
      }
      if (!componentTypeValid) {
        addError(
          errors,
          'component_type_invalid',
          formatPath(path, '.componentType'),
          'Component type must be a non-empty string.',
        )
      }
      if (!nodeKindValid) {
        addError(
          errors,
          'node_kind_invalid',
          formatPath(path, '.kind'),
          'Node kind must be a supported builder node kind.',
        )
      }
      if (!componentVersionValid) {
        addError(
          errors,
          'component_version_invalid',
          formatPath(path, '.componentVersion'),
          'Component version must be a positive safe integer.',
        )
      }

      let descriptor: ComponentDescriptor | undefined
      if (componentTypeValid && !knownComponentTypes.has(node.componentType)) {
        addError(
          errors,
          'component_unknown',
          formatPath(path, '.componentType'),
          `Component type ${node.componentType} is not registered.`,
        )
      } else if (componentTypeValid && componentVersionValid) {
        descriptor = registry.get(node.componentType, node.componentVersion)
        if (descriptor === undefined) {
          addError(
            errors,
            'component_version_unsupported',
            formatPath(path, '.componentVersion'),
            `Component ${node.componentType}@${node.componentVersion} is not registered.`,
          )
        } else if (nodeKindValid && node.kind !== descriptor.nodeKind) {
          addError(
            errors,
            'node_kind_mismatch',
            formatPath(path, '.kind'),
            `Component ${node.componentType}@${node.componentVersion} requires node kind ${descriptor.nodeKind}.`,
          )
        }
      }

      const children = isRecord(node.children) ? node.children : {}
      if (!isRecord(node.children)) {
        addError(
          errors,
          'node_children_invalid',
          formatPath(path, '.children'),
          'Node children must be an object of named slot arrays.',
        )
      }

      if (descriptor !== undefined) {
        const descriptorSlots = Object.entries(descriptor.slots).sort(
          ([left], [right]) => compareCanonicalSlotName(left, right),
        )
        for (const [slotName, slot] of descriptorSlots) {
          const slotValue = Object.hasOwn(children, slotName)
            ? children[slotName]
            : undefined
          const count = Array.isArray(slotValue) ? slotValue.length : 0
          const slotPath = appendPath(path, `.children.${slotName}`)
          if (count < slot.min) {
            addError(
              errors,
              'slot_min_violation',
              formatPath(slotPath),
              `Slot ${slotName} requires at least ${slot.min} child nodes; received ${count}.`,
            )
          }
          if (slot.max !== undefined && count > slot.max) {
            addError(
              errors,
              'slot_max_violation',
              formatPath(slotPath),
              `Slot ${slotName} allows at most ${slot.max} child nodes; received ${count}.`,
            )
          }
        }
      }

      frames.push({ kind: 'exit', nodeValue: currentValue })
      const childSlots = Object.entries(children).sort(([left], [right]) =>
        compareCanonicalSlotName(left, right),
      )
      for (
        let slotIndex = childSlots.length - 1;
        slotIndex >= 0;
        slotIndex -= 1
      ) {
        const [slotName, slotValue] = childSlots[slotIndex]!
        frames.push({
          kind: 'slot',
          descriptor,
          slotName,
          slotPath: appendPath(path, `.children.${slotName}`),
          slotValue,
        })
      }
    }
  }

  pages.forEach((pageValue, pageIndex) => {
    const pagePath = `pages[${pageIndex}]`
    if (!isRecord(pageValue)) {
      addError(errors, 'page_invalid', pagePath, 'Builder page must be an object.')
      return
    }

    reportDuplicate(
      pageValue.id,
      pageIds,
      'page_id_duplicate',
      `${pagePath}.id`,
      'Page ID',
    )
    reportDuplicate(
      pageValue.key,
      pageKeys,
      'page_key_duplicate',
      `${pagePath}.key`,
      'Page key',
    )
    reportDuplicate(
      pageValue.routePath,
      pageRoutes,
      'page_route_duplicate',
      `${pagePath}.routePath`,
      'Page route',
    )

    if (
      typeof pageValue.routePath !== 'string' ||
      !pageValue.routePath.startsWith('/')
    ) {
      addError(
        errors,
        'page_route_invalid',
        `${pagePath}.routePath`,
        'Page route must start with a slash.',
      )
    }
    if (pageValue.routePath === '/') {
      if (homePageCount > 0) {
        addError(
          errors,
          'home_page_duplicate',
          `${pagePath}.routePath`,
          'Only one home page with route / is allowed.',
        )
      }
      homePageCount += 1
    }

    if (!isRecord(pageValue.root)) {
      addError(
        errors,
        'page_root_invalid',
        `${pagePath}.root`,
        'Page root must be a builder node.',
      )
      return
    }
    if (pageValue.root.kind !== 'page-root') {
      addError(
        errors,
        'page_root_kind_invalid',
        `${pagePath}.root.kind`,
        'Every page root must use the page-root node kind.',
      )
    }
    visitNode(pageValue.root, { segment: `${pagePath}.root` })
  })

  if (homePageCount === 0) {
    addError(
      errors,
      'home_page_required',
      'pages',
      'Exactly one home page with route / is required.',
    )
  }

  return errors
}
