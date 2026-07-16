import {
  assertComponentDescriptor,
  cloneComponentDescriptor,
  componentDescriptorsAgree,
  ComponentRegistry,
  type ComponentDescriptor,
} from '../core/registry'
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
const INSPECTOR_GROUPS = new Set<unknown>([
  'content', 'layout', 'style', 'responsive', 'motion', 'data',
  'accessibility', 'advanced',
])
const INSPECTOR_CAPABILITIES = new Set<unknown>(['content', 'layout'])
const SAFE_PROPERTY = /^(?!__proto__$|constructor$|prototype$)[A-Za-z][A-Za-z0-9_-]{0,127}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function assertOnlyKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  onInvalid: (reason: string) => never,
): void {
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) {
      onInvalid(`unknown field ${String(key)}`)
    }
  }
}

function cloneEditorDescriptor(
  descriptor: EditorComponentDescriptor,
): EditorComponentDescriptor {
  const core = cloneComponentDescriptor(descriptor)
  return {
    ...descriptor,
    ...core,
    inspector: descriptor.inspector.map((field) =>
      field.kind === 'select'
        ? {
            ...field,
            target: { ...field.target },
            options: field.options.map((option) => ({ ...option })),
          }
        : { ...field, target: { ...field.target } },
    ),
  }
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
  const kindKeys: Record<string, string[]> = {
    text: ['required', 'maxLength'],
    number: ['min', 'max', 'step'],
    select: ['options'],
    boolean: [],
  }
  const extras = kindKeys[String(field.kind)]
  if (extras === undefined) {
    invalidInspector(packageId, componentId, (field as { key?: unknown }).key, `unsupported kind ${String((field as { kind?: unknown }).kind)}`)
  }
  assertOnlyKeys(
    field,
    new Set(['kind', 'key', 'label', 'group', 'capability', 'target', 'helperText', ...extras]),
    (reason) => invalidInspector(packageId, componentId, field.key, reason),
  )
  if (!isNonEmptyString(field.key)) {
    invalidInspector(packageId, componentId, field.key, 'key must be non-empty')
  }
  if (!isNonEmptyString(field.label)) {
    invalidInspector(packageId, componentId, field.key, 'label must be non-empty')
  }
  if (!INSPECTOR_GROUPS.has(field.group)) {
    invalidInspector(packageId, componentId, field.key, 'group is invalid')
  }
  if (!INSPECTOR_CAPABILITIES.has(field.capability)) {
    invalidInspector(packageId, componentId, field.key, 'capability is invalid')
  }
  if (field.helperText !== undefined && typeof field.helperText !== 'string') {
    invalidInspector(packageId, componentId, field.key, 'helper text is invalid')
  }
  validateInspectorTarget(field, packageId, componentId)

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

function requireSafeTargetValue(
  value: unknown,
  name: string,
  field: InspectorField,
  packageId: string,
  componentId: string,
): asserts value is string {
  if (typeof value !== 'string' || !SAFE_PROPERTY.test(value)) {
    invalidInspector(packageId, componentId, field.key, `${name} is invalid`)
  }
}

function validateInspectorTarget(
  field: InspectorField,
  packageId: string,
  componentId: string,
): void {
  const target = field.target
  if (!isRecord(target) || !isNonEmptyString(target.type)) {
    invalidInspector(packageId, componentId, field.key, 'target is required')
  }
  const allowedTargetKeys: Record<string, string[]> = {
    UpdateProps: ['type', 'property'],
    UpdateResponsiveValue: ['type', 'property'],
    BindDataSource: ['type', 'property', 'sourceId'],
    UpdateVisibility: ['type'],
    UpdateEffects: ['type', 'effectId', 'property', 'option'],
  }
  const keys = allowedTargetKeys[target.type]
  if (keys === undefined) {
    invalidInspector(packageId, componentId, field.key, `unsupported target ${String(target.type)}`)
  }
  assertOnlyKeys(target, new Set(keys), (reason) =>
    invalidInspector(packageId, componentId, field.key, `target ${reason}`),
  )
  switch (target.type) {
    case 'UpdateProps':
    case 'UpdateResponsiveValue':
      requireSafeTargetValue(target.property, 'target property', field, packageId, componentId)
      return
    case 'BindDataSource':
      if (field.kind !== 'text') {
        invalidInspector(packageId, componentId, field.key, 'data binding target requires a text field')
      }
      requireSafeTargetValue(target.property, 'target property', field, packageId, componentId)
      requireSafeTargetValue(target.sourceId, 'target source ID', field, packageId, componentId)
      return
    case 'UpdateVisibility':
      if (field.kind !== 'boolean') {
        invalidInspector(packageId, componentId, field.key, 'visibility target requires a boolean field')
      }
      return
    case 'UpdateEffects':
      requireSafeTargetValue(target.effectId, 'target effect ID', field, packageId, componentId)
      if (!new Set(['enabled', 'intensity', 'option']).has(target.property)) {
        invalidInspector(packageId, componentId, field.key, 'effect target property is invalid')
      }
      if (target.property === 'enabled' && field.kind !== 'boolean') {
        invalidInspector(packageId, componentId, field.key, 'effect enabled target requires a boolean field')
      }
      if (target.property === 'intensity' && field.kind !== 'select') {
        invalidInspector(packageId, componentId, field.key, 'effect intensity target requires a select field')
      }
      if (
        target.property === 'intensity' &&
        field.kind === 'select' &&
        field.options.some((option) => !['low', 'medium', 'high'].includes(option.value))
      ) {
        invalidInspector(packageId, componentId, field.key, 'effect intensity options are invalid')
      }
      if (target.property === 'option') {
        requireSafeTargetValue(target.option, 'effect option', field, packageId, componentId)
      } else if (target.option !== undefined) {
        invalidInspector(packageId, componentId, field.key, 'effect option is not allowed')
      }
      return
    default:
      invalidInspector(packageId, componentId, field.key, `unsupported target ${String((target as { type?: unknown }).type)}`)
  }
}

function validateEditorDescriptor(
  descriptor: EditorComponentDescriptor,
  packageId: string,
): void {
  if (!isRecord(descriptor)) {
    throw new Error(
      `Invalid editor descriptor for package ${packageId}: expected an object`,
    )
  }
  try {
    assertComponentDescriptor(descriptor)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Invalid editor descriptor for package ${packageId}: ${message}`,
    )
  }
  const componentId = `${descriptor.type}@${descriptor.version}`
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
    if (!componentDescriptorsAgree(editor, registered)) {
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
