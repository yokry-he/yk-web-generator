import type { ComponentDescriptor, ComponentRegistry } from './registry'
import {
  BUILDER_SCHEMA_VERSION,
  type BuilderDocument,
  type BuilderNode,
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

  const visitNode = (nodeValue: unknown, path: string): void => {
    if (!isRecord(nodeValue)) {
      addError(errors, 'node_invalid', path, 'Builder node must be an object.')
      return
    }
    if (activeNodes.has(nodeValue)) {
      addError(
        errors,
        'node_cycle_detected',
        path,
        'Builder nodes cannot contain reference cycles.',
      )
      return
    }
    activeNodes.add(nodeValue)

    const node = nodeValue as unknown as BuilderNode
    reportDuplicate(
      node.id,
      nodeIds,
      'node_id_duplicate',
      `${path}.id`,
      'Node ID',
    )

    let descriptor: ComponentDescriptor | undefined
    if (!knownComponentTypes.has(node.componentType)) {
      addError(
        errors,
        'component_unknown',
        `${path}.componentType`,
        `Component type ${String(node.componentType)} is not registered.`,
      )
    } else {
      descriptor = registry.get(node.componentType, node.componentVersion)
      if (descriptor === undefined) {
        addError(
          errors,
          'component_version_unsupported',
          `${path}.componentVersion`,
          `Component ${node.componentType}@${String(node.componentVersion)} is not registered.`,
        )
      } else if (node.kind !== descriptor.nodeKind) {
        addError(
          errors,
          'node_kind_mismatch',
          `${path}.kind`,
          `Component ${node.componentType}@${node.componentVersion} requires node kind ${descriptor.nodeKind}.`,
        )
      }
    }

    const children = isRecord(node.children) ? node.children : {}
    if (!isRecord(node.children)) {
      addError(
        errors,
        'node_children_invalid',
        `${path}.children`,
        'Node children must be an object of named slot arrays.',
      )
    }

    if (descriptor !== undefined) {
      for (const [slotName, slot] of Object.entries(descriptor.slots)) {
        const slotValue = children[slotName]
        const count = Array.isArray(slotValue) ? slotValue.length : 0
        const slotPath = `${path}.children.${slotName}`
        if (count < slot.min) {
          addError(
            errors,
            'slot_min_violation',
            slotPath,
            `Slot ${slotName} requires at least ${slot.min} child nodes; received ${count}.`,
          )
        }
        if (slot.max !== undefined && count > slot.max) {
          addError(
            errors,
            'slot_max_violation',
            slotPath,
            `Slot ${slotName} allows at most ${slot.max} child nodes; received ${count}.`,
          )
        }
      }
    }

    for (const [slotName, slotValue] of Object.entries(children)) {
      const slotPath = `${path}.children.${slotName}`
      const slotDescriptor = descriptor?.slots[slotName]
      if (descriptor !== undefined && slotDescriptor === undefined) {
        addError(
          errors,
          'slot_unknown',
          slotPath,
          `Slot ${slotName} is not declared by ${descriptor.type}@${descriptor.version}.`,
        )
      }
      if (!Array.isArray(slotValue)) {
        addError(
          errors,
          'slot_children_invalid',
          slotPath,
          `Slot ${slotName} must contain an array of child nodes.`,
        )
        continue
      }

      slotValue.forEach((childValue, childIndex) => {
        const childPath = `${slotPath}[${childIndex}]`
        if (
          descriptor !== undefined &&
          slotDescriptor !== undefined &&
          isRecord(childValue)
        ) {
          const childType = childValue.componentType
          const childVersion = childValue.componentVersion
          const childDescriptor =
            typeof childType === 'string' &&
            typeof childVersion === 'number'
              ? registry.get(childType, childVersion)
              : undefined
          if (
            childDescriptor !== undefined &&
            (!childDescriptor.allowedParents.includes(descriptor.type) ||
              !slotDescriptor.accepts.includes(childType) ||
              !registry.canPlace(childType, descriptor.type, slotName))
          ) {
            addError(
              errors,
              'placement_invalid',
              childPath,
              `Component ${childType} cannot be placed in ${descriptor.type}.${slotName}.`,
            )
          }
        }
        visitNode(childValue, childPath)
      })
    }

    activeNodes.delete(nodeValue)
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
    visitNode(pageValue.root, `${pagePath}.root`)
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
