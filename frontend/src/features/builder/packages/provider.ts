import { ComponentRegistry, type ComponentDescriptor } from '../core/registry'
import type {
  EditorComponentDescriptor,
  InspectorField,
  TemplatePackage,
} from './types'

const STABLE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SEMANTIC_VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/
const CATEGORIES = new Set<unknown>([
  'layout',
  'content',
  'media',
  'interaction',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function cloneEditorDescriptor(
  descriptor: EditorComponentDescriptor,
): EditorComponentDescriptor {
  return {
    ...descriptor,
    allowedParents: [...descriptor.allowedParents],
    slots: Object.fromEntries(
      Object.entries(descriptor.slots).map(([name, slot]) => [
        name,
        { ...slot, accepts: [...slot.accepts] },
      ]),
    ),
    defaultProps: structuredClone(descriptor.defaultProps),
    inspector: descriptor.inspector.map((field) =>
      field.kind === 'select'
        ? {
            ...field,
            options: field.options.map((option) => ({ ...option })),
          }
        : { ...field },
    ),
  }
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => deepEqual(value, right[index]))
    )
  }
  if (!isRecord(left) || !isRecord(right)) {
    return false
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]),
    )
  )
}

function coreDescriptorsAgree(
  editor: EditorComponentDescriptor,
  registered: ComponentDescriptor,
): boolean {
  return (
    editor.type === registered.type &&
    editor.version === registered.version &&
    editor.nodeKind === registered.nodeKind &&
    deepEqual(editor.allowedParents, registered.allowedParents) &&
    deepEqual(editor.slots, registered.slots) &&
    deepEqual(editor.defaultProps, registered.defaultProps)
  )
}

function invalidInspector(
  packageId: string,
  componentId: string,
  fieldKey: unknown,
  reason: string,
): never {
  throw new Error(
    `Invalid inspector field ${String(fieldKey)} for package ${packageId} component ${componentId}: ${reason}`,
  )
}

function validateInspectorField(
  field: InspectorField,
  packageId: string,
  componentId: string,
): void {
  if (!isRecord(field)) {
    invalidInspector(packageId, componentId, '<unknown>', 'expected an object')
  }
  if (!isNonEmptyString(field.key)) {
    invalidInspector(packageId, componentId, field.key, 'key must be non-empty')
  }
  if (!isNonEmptyString(field.label)) {
    invalidInspector(packageId, componentId, field.key, 'label must be non-empty')
  }

  switch (field.kind) {
    case 'text':
      if (
        typeof field.required !== 'boolean' ||
        !Number.isSafeInteger(field.maxLength) ||
        field.maxLength <= 0
      ) {
        invalidInspector(
          packageId,
          componentId,
          field.key,
          'text requirements are invalid',
        )
      }
      return
    case 'number':
      if (
        !Number.isFinite(field.min) ||
        !Number.isFinite(field.max) ||
        !Number.isFinite(field.step) ||
        field.max < field.min ||
        field.step <= 0
      ) {
        invalidInspector(
          packageId,
          componentId,
          field.key,
          'number range or step is invalid',
        )
      }
      return
    case 'select': {
      if (!Array.isArray(field.options) || field.options.length === 0) {
        invalidInspector(
          packageId,
          componentId,
          field.key,
          'select options must be a non-empty array',
        )
      }
      const values = new Set<string>()
      for (const option of field.options) {
        if (
          !isRecord(option) ||
          !isNonEmptyString(option.label) ||
          !isNonEmptyString(option.value)
        ) {
          invalidInspector(
            packageId,
            componentId,
            field.key,
            'select options must have non-empty labels and values',
          )
        }
        if (values.has(option.value)) {
          invalidInspector(
            packageId,
            componentId,
            field.key,
            'select option values must be unique',
          )
        }
        values.add(option.value)
      }
      return
    }
    case 'boolean':
      return
    default:
      invalidInspector(
        packageId,
        componentId,
        (field as { key?: unknown }).key,
        `unsupported kind ${String((field as { kind?: unknown }).kind)}`,
      )
  }
}

function validateEditorDescriptor(
  descriptor: EditorComponentDescriptor,
  packageId: string,
): void {
  const componentId = `${String(descriptor?.type)}@${String(descriptor?.version)}`
  if (!isRecord(descriptor)) {
    throw new Error(
      `Invalid editor descriptor for package ${packageId}: expected an object`,
    )
  }
  if (!isNonEmptyString(descriptor.displayName)) {
    throw new Error(
      `Invalid display name for package ${packageId} component ${componentId}`,
    )
  }
  if (!CATEGORIES.has(descriptor.category)) {
    throw new Error(
      `Invalid category for package ${packageId} component ${componentId}`,
    )
  }
  if (!Array.isArray(descriptor.inspector)) {
    throw new Error(
      `Invalid inspector for package ${packageId} component ${componentId}: expected an array`,
    )
  }
  if (typeof descriptor.preview !== 'function') {
    throw new Error(
      `Invalid preview for package ${packageId} component ${componentId}: expected a function`,
    )
  }

  const keys = new Set<string>()
  for (const field of descriptor.inspector) {
    validateInspectorField(field, packageId, componentId)
    if (keys.has(field.key)) {
      throw new Error(
        `Duplicate inspector field key ${field.key} for package ${packageId} component ${componentId}`,
      )
    }
    keys.add(field.key)
  }
}

function cloneAndValidatePackage(source: TemplatePackage): TemplatePackage {
  if (!isRecord(source)) {
    throw new Error('Invalid template package: expected an object')
  }
  const packageId = source.id
  if (typeof packageId !== 'string' || !STABLE_ID.test(packageId)) {
    throw new Error(`Invalid template package ID ${String(packageId)}`)
  }
  if (
    typeof source.version !== 'string' ||
    !SEMANTIC_VERSION.test(source.version)
  ) {
    throw new Error(
      `Invalid semantic version ${String(source.version)} for package ${packageId}`,
    )
  }
  if (!(source.components instanceof ComponentRegistry)) {
    throw new Error(`Invalid component registry for package ${packageId}`)
  }
  if (!(source.editorComponents instanceof Map)) {
    throw new Error(`Invalid editor component map for package ${packageId}`)
  }
  if (!Array.isArray(source.themeIds) || source.themeIds.length === 0) {
    throw new Error(`Package ${packageId} must declare at least one theme ID`)
  }

  const themeIds: string[] = []
  const knownThemeIds = new Set<string>()
  for (const themeId of source.themeIds) {
    if (typeof themeId !== 'string' || !STABLE_ID.test(themeId)) {
      throw new Error(`Invalid theme ID ${String(themeId)} for package ${packageId}`)
    }
    if (knownThemeIds.has(themeId)) {
      throw new Error(`Duplicate theme ID ${themeId} for package ${packageId}`)
    }
    knownThemeIds.add(themeId)
    themeIds.push(themeId)
  }

  let components: ComponentRegistry
  try {
    components = source.components.clone()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Invalid component registry for package ${packageId}: ${message}`)
  }

  const registeredByType = new Map<string, ComponentDescriptor>()
  for (const registered of components.list()) {
    if (registeredByType.has(registered.type)) {
      throw new Error(
        `Package ${packageId} cannot expose multiple versions of component type ${registered.type}`,
      )
    }
    registeredByType.set(registered.type, registered)
  }

  const editorComponents = new Map<string, EditorComponentDescriptor>()
  for (const [key, editor] of source.editorComponents) {
    validateEditorDescriptor(editor, packageId)
    if (key !== editor.type) {
      throw new Error(
        `Package ${packageId} editor component key ${key} does not match descriptor type ${editor.type}`,
      )
    }
    const registered = registeredByType.get(editor.type)
    if (registered === undefined) {
      throw new Error(
        `Package ${packageId} editor descriptor ${editor.type}@${editor.version} is absent from the registry`,
      )
    }
    if (!coreDescriptorsAgree(editor, registered)) {
      throw new Error(
        `Package ${packageId} editor descriptor ${editor.type}@${editor.version} does not match registry ${registered.type}@${registered.version}`,
      )
    }
    editorComponents.set(key, cloneEditorDescriptor(editor))
  }

  for (const registered of registeredByType.values()) {
    if (!editorComponents.has(registered.type)) {
      throw new Error(
        `Package ${packageId} is missing editor descriptor for ${registered.type}@${registered.version}`,
      )
    }
  }

  return {
    id: packageId,
    version: source.version,
    components,
    editorComponents,
    themeIds,
  }
}

function clonePackage(source: TemplatePackage): TemplatePackage {
  return {
    id: source.id,
    version: source.version,
    components: source.components.clone(),
    editorComponents: new Map(
      [...source.editorComponents].map(([type, descriptor]) => [
        type,
        cloneEditorDescriptor(descriptor),
      ]),
    ),
    themeIds: [...source.themeIds],
  }
}

/** Owns validated template-package snapshots for editor sessions. */
export class TemplatePackageProvider {
  readonly #packages = new Map<string, TemplatePackage>()

  constructor(packages: readonly TemplatePackage[]) {
    for (const source of packages) {
      const snapshot = cloneAndValidatePackage(source)
      if (this.#packages.has(snapshot.id)) {
        throw new Error(`Duplicate template package ID ${snapshot.id}`)
      }
      this.#packages.set(snapshot.id, snapshot)
    }
  }

  require(id: string): TemplatePackage {
    const templatePackage = this.#packages.get(id)
    if (templatePackage === undefined) {
      throw new Error(`Unsupported template package ${id}`)
    }
    return clonePackage(templatePackage)
  }
}
