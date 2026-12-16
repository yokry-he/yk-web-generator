import { isManagementComponent, PRODUCT_MANAGEMENT_KEY, PRODUCT_MANAGEMENT_ROUTE } from './managementPage'
import { maxBusinessQueries } from './businessRepeat'
import { canPlaceProjectDefinition, inspectDefinition, PROJECT_INSTANCE, validComponentKey, validateInstanceOverrides } from './projectComponents'
import {
  componentPropertyValueMatches,
  type ComponentDescriptor,
  type ComponentRegistry,
} from './registry'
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

type ShapeKind =
  | 'definition'
  | 'componentField'
  | 'document'
  | 'globalSettings'
  | 'typography'
  | 'seoDefaults'
  | 'breakpoint'
  | 'page'
  | 'seo'
  | 'node'
  | 'effect'
  | 'effects'
  | 'binding'
  | 'editor'
  | 'responsiveJson'
  | 'responsiveBoolean'
  | 'json'
  | 'jsonExit'
  | 'nodeExit'
interface ShapeTask {
  kind: ShapeKind
  value: unknown
  path: ValidationPath
}

const SHAPE_FIELDS: Record<
  Exclude<
    ShapeKind,
    'responsiveJson' | 'responsiveBoolean' | 'json' | 'jsonExit' | 'nodeExit' | 'effects'
  >,
  readonly string[]
> = {
  definition: ['name', 'root', 'fields'],
  componentField: ['key', 'nodeId', 'property', 'label'],
  document: [
    'projectComponents',
    'id',
    'projectId',
    'templatePackageId',
    'templatePackageVersion',
    'schemaVersion',
    'revision',
    'globalSettings',
    'dataSources',
    'assetIds',
    'pages',
  ],
  globalSettings: [
    'defaultThemeId',
    'breakpoints',
    'typography',
    'seoDefaults',
  ],
  typography: ['display', 'body', 'mono'],
  seoDefaults: ['titleSuffix', 'description'],
  breakpoint: ['id', 'minWidth'],
  page: ['id', 'key', 'title', 'routePath', 'sortOrder', 'seo', 'root'],
  seo: ['title', 'description'],
  node: [
    'id',
    'kind',
    'componentType',
    'componentVersion',
    'props',
    'styles',
    'responsive',
    'effects',
    'bindings',
    'visibility',
    'editor',
    'children',
  ],
  effect: ['id', 'enabled', 'intensity', 'options'],
  binding: ['sourceId', 'path'],
  editor: ['locked', 'label'],
}

function validatePersistedShape(
  input: unknown,
  rootKind: ShapeKind = 'document',
  strictIdentifiers = false,
): BuilderValidationError[] {
  const errors: BuilderValidationError[] = []
  const rootPath: ValidationPath = { segment: '' }
  const tasks: ShapeTask[] = [
    { kind: rootKind, value: input, path: rootPath },
  ]
  const activeJson = new WeakSet<object>()
  const activeNodes = new WeakSet<object>()
  const childPath = (path: ValidationPath, segment: string) =>
    appendPath(path, segment)
  const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
    isRecord(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  const invalid = (path: ValidationPath, message: string) =>
    addError(errors, 'document_shape_invalid', formatPath(path), message)
  const ownValue = (
    record: Record<string, unknown>,
    key: string,
    path: ValidationPath,
  ): unknown => {
    const descriptor = Object.getOwnPropertyDescriptor(record, key)
    if (descriptor === undefined) {
      invalid(path, `Required persisted field ${key} is missing.`)
      return undefined
    }
    if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      invalid(
        path,
        `Persisted field ${key} must be an enumerable data property.`,
      )
      return undefined
    }
    return descriptor.value
  }
  const objectFields = (
    task: ShapeTask,
  ): Record<string, unknown> | undefined => {
    if (!isPlainRecord(task.value)) {
      invalid(task.path, 'Persisted value must be a plain object.')
      return undefined
    }
    const allowed = SHAPE_FIELDS[task.kind as keyof typeof SHAPE_FIELDS]
    for (const key of Reflect.ownKeys(task.value)) {
      if (typeof key !== 'string') {
        invalid(task.path, 'Persisted objects cannot contain symbol keys.')
        continue
      }
      const descriptor = Object.getOwnPropertyDescriptor(task.value, key)
      if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
        invalid(childPath(task.path, task.path.segment === '' ? key : `.${key}`), `Persisted field ${key} must be an enumerable data property.`)
        continue
      }
      if (!allowed.includes(key))
        invalid(
          childPath(task.path, task.path.segment === '' ? key : `.${key}`),
          `Unknown persisted field ${key}.`,
        )
    }
    return task.value
  }
  const string = (value: unknown, path: ValidationPath) => {
    if (typeof value !== 'string')
      invalid(path, 'Persisted value must be a string.')
  }
  const boolean = (value: unknown, path: ValidationPath) => {
    if (typeof value !== 'boolean')
      invalid(path, 'Persisted value must be a boolean.')
  }
  const integer = (value: unknown, path: ValidationPath, min: number) => {
    if (!Number.isSafeInteger(value) || (value as number) < min)
      invalid(path, `Persisted value must be a safe integer >= ${min}.`)
  }
  const enqueueRecordValues = (
    value: unknown,
    path: ValidationPath,
    kind: ShapeKind,
  ) => {
    if (!isPlainRecord(value)) {
      invalid(path, 'Persisted value must be a plain object.')
      return
    }
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') {
        invalid(path, 'Persisted records cannot contain symbol keys.')
        continue
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      const entryPath = childPath(path, `.${key}`)
      if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true)
        invalid(entryPath, 'Persisted value must be an enumerable data property.')
      else tasks.push({ kind, value: descriptor.value, path: entryPath })
    }
  }
  const arrayEntries = (
    value: unknown[],
    path: ValidationPath,
  ): Array<{ value: unknown; path: ValidationPath }> => {
    const entries: Array<{ value: unknown; path: ValidationPath }> = []
    for (const key of Reflect.ownKeys(value)) {
      if (key === 'length') continue
      if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)
        invalid(
          childPath(path, `.${String(key)}`),
          'Persisted arrays cannot have named properties.',
        )
    }
    for (let index = 0; index < value.length; index += 1) {
      const entryPath = childPath(path, `[${index}]`)
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (descriptor === undefined)
        invalid(entryPath, 'Persisted arrays cannot contain sparse entries.')
      else if (
        !Object.hasOwn(descriptor, 'value') ||
        descriptor.enumerable !== true
      )
        invalid(
          entryPath,
          'Persisted array entries must be enumerable data properties.',
        )
      else entries.push({ value: descriptor.value, path: entryPath })
    }
    return entries
  }

  while (tasks.length > 0) {
    const task = tasks.pop()!
    // Sentinel exits for dynamic JSON traversal use a private task shape.
    if (task.kind === 'jsonExit') {
      activeJson.delete(task.value as object)
      continue
    }
    if (task.kind === 'nodeExit') {
      activeNodes.delete(task.value as object)
      continue
    }
    if (task.kind === 'json') {
      const value = task.value
      if (
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean'
      )
        continue
      if (typeof value === 'number') {
        if (!Number.isFinite(value))
          invalid(task.path, 'JSON numbers must be finite.')
        continue
      }
      if (typeof value !== 'object') {
        invalid(
          task.path,
          'Persisted value must be JSON-compatible; use removeKeys for prop deletion.',
        )
        continue
      }
      if (activeJson.has(value)) {
        invalid(task.path, 'Persisted JSON values cannot contain cycles.')
        continue
      }
      if (!Array.isArray(value) && !isPlainRecord(value)) {
        invalid(task.path, 'Persisted JSON objects must be plain objects.')
        continue
      }
      activeJson.add(value)
      tasks.push({ kind: 'jsonExit', value, path: task.path })
      if (Array.isArray(value)) {
        const entries = arrayEntries(value, task.path)
        for (let index = entries.length - 1; index >= 0; index -= 1)
          tasks.push({ kind: 'json', ...entries[index]! })
      } else
        for (const key of Reflect.ownKeys(value)) {
          if (typeof key !== 'string') {
            invalid(task.path, 'Persisted JSON objects cannot contain symbol keys.')
            continue
          }
          const descriptor = Object.getOwnPropertyDescriptor(value, key)
          const entryPath = childPath(task.path, `.${key}`)
          if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true)
            invalid(entryPath, 'Persisted JSON values must be enumerable data properties.')
          else
            tasks.push({
              kind: 'json',
              value: descriptor.value,
              path: entryPath,
            })
        }
      continue
    }
    if (task.kind === 'effects') {
      if (!Array.isArray(task.value)) {
        invalid(task.path, 'effects must be an array.')
        continue
      }
      const entries = arrayEntries(task.value, task.path)
      for (let index = entries.length - 1; index >= 0; index -= 1)
        tasks.push({ kind: 'effect', ...entries[index]! })
      continue
    }
    if (task.kind === 'responsiveJson' || task.kind === 'responsiveBoolean') {
      if (!isPlainRecord(task.value)) {
        invalid(task.path, 'Responsive value must be a plain object.')
        continue
      }
      for (const key of Reflect.ownKeys(task.value)) {
        if (typeof key !== 'string') {
          invalid(task.path, 'Responsive values cannot contain symbol keys.')
          continue
        }
        const descriptor = Object.getOwnPropertyDescriptor(task.value, key)
        if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
          invalid(childPath(task.path, `.${key}`), 'Responsive fields must be enumerable data properties.')
          continue
        }
        if (!['base', 'tablet', 'desktop'].includes(key))
          invalid(
            childPath(task.path, `.${key}`),
            `Unknown responsive field ${key}.`,
          )
      }
      const basePath = childPath(task.path, '.base')
      const base = ownValue(task.value, 'base', basePath)
      const valueKind = task.kind === 'responsiveJson' ? 'json' : undefined
      if (valueKind)
        tasks.push({ kind: valueKind, value: base, path: basePath })
      else boolean(base, basePath)
      for (const key of ['tablet', 'desktop'] as const)
        if (Object.hasOwn(task.value, key)) {
          const overridePath = childPath(task.path, `.${key}`)
          const value = ownValue(task.value, key, overridePath)
          if (valueKind)
            tasks.push({ kind: valueKind, value, path: overridePath })
          else boolean(value, overridePath)
        }
      continue
    }
    // Node identity and a non-object child already have canonical semantic
    // errors shared with Go. Keep those diagnostics stable while the shape
    // layer owns persisted JSON containers and all remaining fields.
    if (task.kind === 'node' && !isRecord(task.value)) continue
    if (task.kind === 'node') {
      if (activeNodes.has(task.value as object)) {
        invalid(task.path, 'Builder nodes cannot contain reference cycles.')
        continue
      }
      activeNodes.add(task.value as object)
      tasks.push({ kind: 'nodeExit', value: task.value, path: task.path })
    }
    const record = objectFields(task)
    if (record === undefined) continue
    const at = (key: string) =>
      childPath(task.path, task.path.segment === '' ? key : `.${key}`)
    const value = (key: string) => ownValue(record, key, at(key))
    switch (task.kind) {
      case 'componentField':
        for (const key of ['key', 'nodeId', 'property', 'label']) string(value(key), at(key))
        break
      case 'definition': {
        string(value('name'), at('name'))
        const root = value('root')
        if (!isRecord(root)) invalid(at('root'), 'Component root must be a node.')
        else tasks.push({ kind: 'node', value: root, path: at('root') })
        const fields = value('fields')
        if (!Array.isArray(fields) || fields.length > 32) invalid(at('fields'), 'Invalid component fields.')
        else for (const entry of arrayEntries(fields, at('fields'))) tasks.push({ kind: 'componentField', ...entry })
        break
      }
      case 'document': {
        if (Object.hasOwn(record, 'projectComponents')) enqueueRecordValues(value('projectComponents'), at('projectComponents'), 'definition')
        string(value('id'), at('id'))
        string(value('projectId'), at('projectId'))
        string(value('templatePackageId'), at('templatePackageId'))
        string(value('templatePackageVersion'), at('templatePackageVersion'))
        integer(value('schemaVersion'), at('schemaVersion'), 1)
        integer(value('revision'), at('revision'), 0)
        tasks.push({
          kind: 'globalSettings',
          value: value('globalSettings'),
          path: at('globalSettings'),
        })
        enqueueRecordValues(value('dataSources'), at('dataSources'), 'json')
        const assetsPath = at('assetIds')
        const assets = value('assetIds')
        if (!Array.isArray(assets))
          invalid(assetsPath, 'assetIds must be an array.')
        else
          for (const entry of arrayEntries(assets, assetsPath))
            string(entry.value, entry.path)
        const pagesPath = at('pages')
        const pages = value('pages')
        if (!Array.isArray(pages)) invalid(pagesPath, 'pages must be an array.')
        else {
          const entries = arrayEntries(pages, pagesPath)
          for (let i = entries.length - 1; i >= 0; i--)
            tasks.push({ kind: 'page', ...entries[i]! })
        }
        break
      }
      case 'globalSettings': {
        string(value('defaultThemeId'), at('defaultThemeId'))
        const breakpointsPath = at('breakpoints')
        const breakpoints = value('breakpoints')
        if (!Array.isArray(breakpoints))
          invalid(breakpointsPath, 'breakpoints must be an array.')
        else {
          const entries = arrayEntries(breakpoints, breakpointsPath)
          for (let i = entries.length - 1; i >= 0; i--)
            tasks.push({ kind: 'breakpoint', ...entries[i]! })
        }
        tasks.push(
          {
            kind: 'typography',
            value: value('typography'),
            path: at('typography'),
          },
          {
            kind: 'seoDefaults',
            value: value('seoDefaults'),
            path: at('seoDefaults'),
          },
        )
        break
      }
      case 'typography':
        string(value('display'), at('display'))
        string(value('body'), at('body'))
        string(value('mono'), at('mono'))
        break
      case 'seoDefaults':
      case 'seo':
        string(
          value('titleSuffix' in record ? 'titleSuffix' : 'title'),
          at('titleSuffix' in record ? 'titleSuffix' : 'title'),
        )
        string(value('description'), at('description'))
        break
      case 'breakpoint': {
        const id = value('id')
        if (!['mobile', 'tablet', 'desktop'].includes(id as string))
          invalid(at('id'), 'Breakpoint id is invalid.')
        integer(value('minWidth'), at('minWidth'), 0)
        break
      }
      case 'page':
        if (strictIdentifiers) {
          if (!isNonEmptyString(value('id'))) invalid(at('id'), 'Page id must be a non-empty string.')
          if (!isNonEmptyString(value('key'))) invalid(at('key'), 'Page key must be a non-empty string.')
        } else {
          string(value('id'), at('id'))
          string(value('key'), at('key'))
        }
        string(value('title'), at('title'))
        string(value('routePath'), at('routePath'))
        integer(value('sortOrder'), at('sortOrder'), 0)
        tasks.push(
          { kind: 'seo', value: value('seo'), path: at('seo') },
          { kind: 'node', value: value('root'), path: at('root') },
        )
        break
      case 'node': {
        // The semantic validator owns value-domain diagnostics for these four
        // fields, but the persistence boundary must still prove that reading
        // them cannot invoke accessors or disappear during JSON serialization.
        if (strictIdentifiers) {
          if (!isNonEmptyString(value('id'))) invalid(at('id'), 'Node id must be a non-empty string.')
          if (!BUILDER_NODE_KINDS.has(value('kind'))) invalid(at('kind'), 'Node kind is invalid.')
          if (!isNonEmptyString(value('componentType'))) invalid(at('componentType'), 'Component type must be a non-empty string.')
          if (!isPositiveSafeInteger(value('componentVersion'))) invalid(at('componentVersion'), 'Component version must be a positive safe integer.')
        } else {
          value('id')
          value('kind')
          value('componentType')
          value('componentVersion')
        }
        enqueueRecordValues(value('props'), at('props'), 'json')
        enqueueRecordValues(value('styles'), at('styles'), 'responsiveJson')
        enqueueRecordValues(
          value('responsive'),
          at('responsive'),
          'responsiveJson',
        )
        tasks.push({ kind: 'effects', value: value('effects'), path: at('effects') })
        enqueueRecordValues(value('bindings'), at('bindings'), 'binding')
        tasks.push(
          {
            kind: 'responsiveBoolean',
            value: value('visibility'),
            path: at('visibility'),
          },
          { kind: 'editor', value: value('editor'), path: at('editor') },
        )
        const childrenPath = at('children')
        const children = value('children')
        if (!isPlainRecord(children))
          invalid(childrenPath, 'children must be a plain object.')
        else
          for (const slot of Reflect.ownKeys(children)) {
            if (typeof slot !== 'string') {
              invalid(childrenPath, 'Children cannot contain symbol slot keys.')
              continue
            }
            const slotPath = childPath(childrenPath, `.${slot}`)
            const list = ownValue(children, slot, slotPath)
            if (!Array.isArray(list))
              invalid(slotPath, 'Child slot must be an array.')
            else {
              const entries = arrayEntries(list, slotPath)
              for (let i = entries.length - 1; i >= 0; i--)
                tasks.push({ kind: 'node', ...entries[i]! })
            }
          }
        break
      }
      case 'effect': {
        string(value('id'), at('id'))
        boolean(value('enabled'), at('enabled'))
        if (!['low', 'medium', 'high'].includes(value('intensity') as string))
          invalid(at('intensity'), 'Effect intensity is invalid.')
        const optionsPath = at('options')
        const options = value('options')
        if (!isPlainRecord(options))
          invalid(optionsPath, 'Effect options must be a plain object.')
        else
          for (const key of Reflect.ownKeys(options)) {
            if (typeof key !== 'string') {
              invalid(optionsPath, 'Effect options cannot contain symbol keys.')
              continue
            }
            const optionPath = childPath(optionsPath, `.${key}`)
            const option = ownValue(options, key, optionPath)
            if (
              !['string', 'number', 'boolean'].includes(typeof option) ||
              (typeof option === 'number' && !Number.isFinite(option))
            )
              invalid(
                optionPath,
                'Effect option must be a string, finite number, or boolean.',
              )
          }
        break
      }
      case 'binding':
        if (strictIdentifiers) {
          if (!isNonEmptyString(value('sourceId'))) invalid(at('sourceId'), 'Binding sourceId must be a non-empty string.')
          if (!isNonEmptyString(value('path'))) invalid(at('path'), 'Binding path must be a non-empty string.')
        } else {
          string(value('sourceId'), at('sourceId'))
          string(value('path'), at('path'))
        }
        break
      case 'editor':
        boolean(value('locked'), at('locked'))
        if (Object.hasOwn(record, 'label')) string(value('label'), at('label'))
        break
    }
  }
  return errors
}

export type PersistedBuilderShapeKind =
  | 'definition'
  | 'page'
  | 'node'
  | 'json'
  | 'effect'
  | 'effects'
  | 'binding'
  | 'responsiveBoolean'

/** Validates a document-independent persisted builder value using the shared iterative shape engine. */
export function assertPersistedBuilderShape(
  value: unknown,
  kind: PersistedBuilderShapeKind,
): void {
  const errors = validatePersistedShape(value, kind, true)
  if (errors.length > 0) {
    const first = errors[0]!
    throw new Error(`Persisted builder ${kind} shape is invalid at ${first.path}: ${first.message}`)
  }
}

/**
 * Validates document-owned data without throwing or changing the input.
 *
 * Paths use property access plus zero-based array indexes so the same errors can
 * be attached to API payloads, editor controls, and diagnostics consistently.
 */
export function validateBuilderDocument(
  document: unknown,
  registry: ComponentRegistry,
): BuilderValidationError[] {
  const shapeErrors = validatePersistedShape(document)
  if (shapeErrors.length > 0) return shapeErrors
  const errors: BuilderValidationError[] = []
  const typedDocument = document as BuilderDocument

  if (typedDocument.schemaVersion !== BUILDER_SCHEMA_VERSION) {
    addError(
      errors,
      'schema_version_unsupported',
      'schemaVersion',
      `Schema version ${String(typedDocument.schemaVersion)} is unsupported; expected ${BUILDER_SCHEMA_VERSION}.`,
    )
  }

  const descriptors = registry.list()
  const knownComponentTypes = new Set(
    descriptors.map((descriptor) => descriptor.type),
  )
  const pages = typedDocument.pages
  const pageIds = new Set<string>()
  const pageKeys = new Set<string>()
  const pageRoutes = new Set<string>()
  const nodeIds = new Set<string>()
  const activeNodes = new WeakSet<object>()
  let homePageCount = 0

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

  const definitions = typedDocument.projectComponents ?? {}
  const metadata = new Map<string, { nodes: Map<string, BuilderNode>; bytes: number }>()
  let projectedSize = 0
  let addedNodes = 0
  const businessQueries = new Set<string>()
  let hasInstances = false
  let reservedPageId = false
  const visitNode = (nodeValue: unknown, rootPath: ValidationPath, ids = nodeIds, allowManagement = false): void => {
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
      if (!allowManagement && isManagementComponent(node.componentType)) {
        addError(errors, 'management_placement_invalid', formatPath(path, '.componentType'), '商品管理组件仅可放入商品管理页。')
      }
      if (ids === nodeIds) {
        if (typeof node.id === 'string' && node.id.startsWith('["')) reservedPageId = true
        if (node.componentType === PROJECT_INSTANCE) {
          hasInstances = true
          const id = node.props.definitionId
          const info = typeof id === 'string' && metadata.get(id)
          try {
            if (!info || typeof id !== 'string' || !placement || !canPlaceProjectDefinition(registry, definitions[id]!, placement.parentDescriptor.type, placement.slotName)) throw new Error('Invalid project component or destination')
            const repeat = validateInstanceOverrides(node, definitions[id]!, info.nodes, registry)
            if (repeat) businessQueries.add(repeat.queryId)
            projectedSize += info.bytes + new TextEncoder().encode(node.id).length * (info.nodes.size - 1)
            addedNodes += info.nodes.size - 1
          } catch {
            addError(errors, 'project_instance_invalid', formatPath(path), 'Invalid project component instance.')
          }
        }
      }
      const nodeIdValid = isNonEmptyString(node.id)
      const componentTypeValid = isNonEmptyString(node.componentType)
      const nodeKindValid = BUILDER_NODE_KINDS.has(node.kind)
      const componentVersionValid = isPositiveSafeInteger(node.componentVersion)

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
          ids,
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
        const propertyNames = Object.keys(node.props).sort(compareCanonicalSlotName)
        for (const property of propertyNames) {
          const schema = descriptor.propertySchemas[property]
          if (schema === undefined) {
            addError(
              errors,
              'component_property_unknown',
              formatPath(path, `.props.${property}`),
              `Property ${property} is not declared by ${descriptor.type}@${descriptor.version}.`,
            )
          } else if (!componentPropertyValueMatches(schema, node.props[property], registry)) {
            addError(
              errors,
              'component_property_invalid',
              formatPath(path, `.props.${property}`),
              `Property ${property} is invalid for ${descriptor.type}@${descriptor.version}.`,
            )
          }
        }
        for (const property of Object.keys(descriptor.propertySchemas).sort(compareCanonicalSlotName)) {
          const schema = descriptor.propertySchemas[property]!
          if (schema.kind === 'text' && schema.required && !Object.hasOwn(node.props, property)) {
            addError(
              errors,
              'component_property_required',
              formatPath(path, `.props.${property}`),
              `Property ${property} is required by ${descriptor.type}@${descriptor.version}.`,
            )
          }
        }

        const enabledEffects = new Set<string>()
        for (let index = 0; index < node.effects.length; index += 1) {
          const effect = node.effects[index]!
          const effectPath = formatPath(path, `.effects[${index}].id`)
          const effectDescriptor = registry.getEffect(effect.id)
          if (effectDescriptor === undefined) {
            addError(errors, 'effect_unknown', effectPath, `Effect ${effect.id} is not registered.`)
          } else if (!descriptor.allowedEffects.includes(effect.id)) {
            addError(errors, 'effect_unsupported', effectPath, `Effect ${effect.id} is not supported by ${descriptor.type}@${descriptor.version}.`)
          }
          if (effect.enabled) enabledEffects.add(effect.id)
        }
        const reportedConflicts = new Set<string>()
        for (const effectId of enabledEffects) {
          const effectDescriptor = registry.getEffect(effectId)
          if (effectDescriptor === undefined) continue
          for (const conflict of effectDescriptor.conflicts) {
            if (!enabledEffects.has(conflict)) continue
            const pair = [effectId, conflict].sort().join('\u0000')
            if (reportedConflicts.has(pair)) continue
            reportedConflicts.add(pair)
            addError(
              errors,
              'effect_conflict',
              formatPath(path, '.effects'),
              `Effects ${effectId} and ${conflict} cannot be enabled together.`,
            )
          }
        }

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

  if (Object.keys(definitions).length > 64) {
    addError(errors, 'project_components_limit', 'projectComponents', 'Too many project components.')
  } else for (const [id, definition] of Object.entries(definitions)) {
    const path = 'projectComponents.' + id
    try {
      if (!registry.get(PROJECT_INSTANCE, 1) || !validComponentKey(id)) throw new Error('Invalid component key')
      const nodes = inspectDefinition(definition, registry)
      metadata.set(id, { nodes, bytes: new TextEncoder().encode(JSON.stringify(definition.root)).length })
      visitNode(definition.root, { segment: path + '.root' }, new Set())
    } catch {
      addError(errors, 'project_component_invalid', path, 'Invalid project component definition.')
    }
  }

  pages.forEach((pageValue, pageIndex) => {
    const pagePath = `pages[${pageIndex}]`
    if (!isRecord(pageValue)) {
      addError(
        errors,
        'page_invalid',
        pagePath,
        'Builder page must be an object.',
      )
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
    if (pageValue.key === PRODUCT_MANAGEMENT_KEY && pageValue.routePath !== PRODUCT_MANAGEMENT_ROUTE) {
      addError(errors, 'management_route_invalid', pagePath + '.routePath', '商品管理页必须使用 /manage/products。')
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
    visitNode(pageValue.root, { segment: `${pagePath}.root` }, nodeIds, pageValue.routePath === PRODUCT_MANAGEMENT_ROUTE)
  })

  if (businessQueries.size > maxBusinessQueries) {
    addError(errors, 'business_queries_limit', 'pages', 'Too many distinct business queries.')
  }
  if (hasInstances && (reservedPageId || addedNodes + nodeIds.size > 10000 || projectedSize > 10 * 1024 * 1024)) {
    addError(errors, 'project_expansion_invalid', 'pages', 'Instance projection exceeds document limits or has conflicting IDs.')
  }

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
