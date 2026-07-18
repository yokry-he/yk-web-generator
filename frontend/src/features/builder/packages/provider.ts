import {
  assertComponentDescriptor,
  canonicalAssetKind,
  cloneComponentDescriptor,
  componentDescriptorsAgree,
  ComponentRegistry,
  type ComponentDescriptor,
  type ComponentPropertySchema,
} from '../core/registry'
import type {
  EditorComponentDescriptor,
  InspectorField,
  InspectorTarget,
  TemplatePackageCatalog,
  TemplatePackageRuntime,
  TemplatePackage,
  TemplatePackageFactory,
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

export const MAX_INSPECTOR_FIELDS = 128
export const MAX_SELECT_OPTIONS = 256
export const MAX_INSPECTOR_IDENTIFIER_LENGTH = 128
export const MAX_INSPECTOR_LABEL_LENGTH = 256
export const MAX_INSPECTOR_HELPER_LENGTH = 1_024
export const MAX_TEXT_FIELD_LENGTH = 10_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function safeDiagnosticValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) {
    return `${value}`
  }
  return '<invalid>'
}

function inspectDataRecord(
  value: unknown,
  label: string,
  allowed: ReadonlySet<string>,
  required: readonly string[],
  onInvalid: (reason: string) => never,
): Record<string, unknown> {
  if (!isRecord(value)) onInvalid(`${label} must be a plain object`)
  let prototype: object | null
  let descriptors: PropertyDescriptorMap
  try {
    prototype = Object.getPrototypeOf(value)
    descriptors = Object.getOwnPropertyDescriptors(value) as unknown as PropertyDescriptorMap
  } catch {
    onInvalid(`${label} cannot be inspected safely`)
  }
  if (prototype !== Object.prototype && prototype !== null) {
    onInvalid(`${label} must be a plain object`)
  }
  const output = Object.create(null) as Record<string, unknown>
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string') onInvalid(`${label} has an unknown field`)
    if (!allowed.has(key)) onInvalid(`${label} has unknown field ${key}`)
    const descriptor = descriptors[key]!
    if (
      !Object.hasOwn(descriptor, 'value') ||
      descriptor.enumerable !== true ||
      descriptor.writable !== true
    ) {
      onInvalid(`${label}.${key} must be an own enumerable writable data property`)
    }
    output[key] = descriptor.value
  }
  for (const key of required) {
    if (!Object.hasOwn(output, key)) onInvalid(`${label}.${key} is required`)
  }
  return output
}

function inspectDenseArray(
  value: unknown,
  label: string,
  onInvalid: (reason: string) => never,
  maxLength: number,
): unknown[] {
  if (!Array.isArray(value)) onInvalid(`${label} must be an array`)
  let descriptors: PropertyDescriptorMap
  let prototype: object | null
  try {
    descriptors = Object.getOwnPropertyDescriptors(value) as unknown as PropertyDescriptorMap
    prototype = Object.getPrototypeOf(value)
  } catch {
    onInvalid(`${label} cannot be inspected safely`)
  }
  if (prototype !== Array.prototype) onInvalid(`${label} must be a plain array`)
  const lengthDescriptor = descriptors.length
  if (
    lengthDescriptor === undefined ||
    !Object.hasOwn(lengthDescriptor, 'value') ||
    !Number.isSafeInteger(lengthDescriptor.value) ||
    lengthDescriptor.value < 0
  ) {
    onInvalid(`${label}.length is invalid`)
  }
  const length = lengthDescriptor.value as number
  if (length > maxLength) onInvalid(`${label} exceeds its length limit`)
  const output = new Array<unknown>(length)
  for (const key of Reflect.ownKeys(descriptors)) {
    if (key === 'length') continue
    if (
      typeof key !== 'string' ||
      !/^(0|[1-9]\d*)$/.test(key) ||
      Number(key) >= length
    ) {
      onInvalid(`${label} has an invalid index`)
    }
    const descriptor = descriptors[key]!
    if (
      !Object.hasOwn(descriptor, 'value') ||
      descriptor.enumerable !== true ||
      descriptor.writable !== true
    ) {
      onInvalid(`${label}[${key}] must be an own enumerable writable data property`)
    }
    output[Number(key)] = descriptor.value
  }
  if (Object.keys(output).length !== length) onInvalid(`${label} must be dense`)
  return output
}

function assertSnapshotShape(
  data: Record<string, unknown>,
  label: string,
  allowed: ReadonlySet<string>,
  required: readonly string[],
  onInvalid: (reason: string) => never,
): void {
  for (const key of Object.keys(data)) {
    if (!allowed.has(key)) onInvalid(`${label} has unknown field ${key}`)
  }
  for (const key of required) {
    if (!Object.hasOwn(data, key)) onInvalid(`${label}.${key} is required`)
  }
}

function cloneEditorDescriptor(
  descriptor: EditorComponentDescriptor,
): EditorComponentDescriptor {
  const core = cloneComponentDescriptor(coreDescriptorFromEditor(descriptor))
  const inspector = inspectDenseArray(
    descriptor.inspector,
    'inspector',
    () => { throw new Error('Invalid validated inspector fields.') },
    MAX_INSPECTOR_FIELDS,
  )
  return {
    ...descriptor,
    ...core,
    inspector: inspector.map((field) => cloneValidatedInspectorField(field as InspectorField)),
  }
}

function coreDescriptorFromEditor(
  descriptor: EditorComponentDescriptor,
): ComponentDescriptor {
  return {
    type: descriptor.type,
    version: descriptor.version,
    nodeKind: descriptor.nodeKind,
    allowedParents: descriptor.allowedParents,
    slots: descriptor.slots,
    defaultProps: descriptor.defaultProps,
    propertySchemas: descriptor.propertySchemas,
    allowedEffects: descriptor.allowedEffects,
    accessibility: descriptor.accessibility,
    performanceTier: descriptor.performanceTier,
  }
}

function cloneValidatedRecord(
  value: object,
  label: string,
): Record<string, unknown> {
  let descriptors: PropertyDescriptorMap
  try {
    descriptors = Object.getOwnPropertyDescriptors(value)
  } catch {
    throw new Error(`Invalid validated inspector ${label}.`)
  }
  const output: Record<string, unknown> = {}
  for (const key of Reflect.ownKeys(descriptors)) {
    const descriptor = descriptors[key as keyof PropertyDescriptorMap]!
    if (
      typeof key !== 'string' ||
      !Object.hasOwn(descriptor, 'value') ||
      descriptor.enumerable !== true ||
      descriptor.writable !== true
    ) {
      throw new Error(`Invalid validated inspector ${label}.`)
    }
    output[key] = descriptor.value
  }
  return output
}

function cloneValidatedInspectorField(field: InspectorField): InspectorField {
  const cloned = cloneValidatedRecord(field, 'field')
  cloned.target = cloneValidatedRecord(cloned.target as object, 'target')
  if (cloned.kind === 'select') {
    const sourceOptions = inspectDenseArray(
      cloned.options,
      'options',
      () => { throw new Error('Invalid validated inspector options.') },
      MAX_SELECT_OPTIONS,
    )
    const options: Array<{ label: string; value: string }> = []
    for (let index = 0; index < sourceOptions.length; index += 1) {
      options.push(cloneValidatedRecord(sourceOptions[index] as object, `option[${index}]`) as {
        label: string
        value: string
      })
    }
    cloned.options = options
  }
  return cloned as unknown as InspectorField
}

function invalidInspector(
  packageId: string,
  componentId: string,
  fieldKey: unknown,
  reason: string,
): never {
  const safeFieldKey = typeof fieldKey === 'string' && fieldKey.length <= MAX_INSPECTOR_IDENTIFIER_LENGTH
    ? fieldKey
    : '<unknown>'
  throw new Error(
    `Invalid inspector field ${safeFieldKey} for package ${packageId} component ${componentId}: ${reason}`,
  )
}

function validateInspectorField(
  field: InspectorField,
  packageId: string,
  componentId: string,
): InspectorField {
  const allKeys = new Set([
    'kind', 'key', 'label', 'group', 'capability', 'target', 'helperText',
    'required', 'maxLength', 'min', 'max', 'step', 'options',
  ])
  const data = inspectDataRecord(
    field,
    'field',
    allKeys,
    ['kind', 'key', 'label', 'group', 'capability', 'target'],
    (reason) => invalidInspector(packageId, componentId, '<unknown>', reason),
  )
  const fieldKey = data.key
  const kindKeys: Record<string, string[]> = {
    text: ['required', 'maxLength'],
    number: ['min', 'max', 'step'],
    select: ['options'],
    boolean: [],
    asset: [],
    object: [],
    list: [],
  }
  if (typeof data.kind !== 'string') {
    invalidInspector(packageId, componentId, fieldKey, 'kind is invalid')
  }
  const kind = data.kind
  const extras = kindKeys[kind]
  if (extras === undefined) {
    invalidInspector(packageId, componentId, fieldKey, 'unsupported kind')
  }
  assertSnapshotShape(
    data,
    'field',
    new Set(['kind', 'key', 'label', 'group', 'capability', 'target', 'helperText', ...extras]),
    ['kind', 'key', 'label', 'group', 'capability', 'target', ...extras],
    (reason) => invalidInspector(packageId, componentId, fieldKey, reason),
  )
  const exactData = data
  if (!isNonEmptyString(exactData.key)) {
    invalidInspector(packageId, componentId, fieldKey, 'key must be non-empty')
  }
  const key = exactData.key
  if (key.length > MAX_INSPECTOR_IDENTIFIER_LENGTH) {
    invalidInspector(packageId, componentId, key, 'key exceeds its length limit')
  }
  if (!isNonEmptyString(exactData.label)) {
    invalidInspector(packageId, componentId, key, 'label must be non-empty')
  }
  if (exactData.label.length > MAX_INSPECTOR_LABEL_LENGTH) {
    invalidInspector(packageId, componentId, key, 'label exceeds its length limit')
  }
  if (!INSPECTOR_GROUPS.has(exactData.group)) {
    invalidInspector(packageId, componentId, key, 'group is invalid')
  }
  if (!INSPECTOR_CAPABILITIES.has(exactData.capability)) {
    invalidInspector(packageId, componentId, key, 'capability is invalid')
  }
  if (Object.hasOwn(exactData, 'helperText')) {
    if (typeof exactData.helperText !== 'string') {
      invalidInspector(packageId, componentId, key, 'helper text is invalid')
    }
    if (exactData.helperText.length > MAX_INSPECTOR_HELPER_LENGTH) {
      invalidInspector(packageId, componentId, key, 'helper text exceeds its length limit')
    }
  }
  switch (exactData.kind) {
    case 'text':
      if (
        typeof exactData.required !== 'boolean' ||
        !Number.isSafeInteger(exactData.maxLength) ||
        (exactData.maxLength as number) <= 0 ||
        (exactData.maxLength as number) > MAX_TEXT_FIELD_LENGTH
      ) {
        invalidInspector(
          packageId,
          componentId,
          key,
          'text requirements are invalid',
        )
      }
      break
    case 'number':
      if (
        !Number.isFinite(exactData.min) ||
        !Number.isFinite(exactData.max) ||
        !Number.isFinite(exactData.step) ||
        (exactData.max as number) < (exactData.min as number) ||
        (exactData.step as number) <= 0
      ) {
        invalidInspector(
          packageId,
          componentId,
          key,
          'number range or step is invalid',
        )
      }
      break
    case 'select': {
      const rawOptions = inspectDenseArray(
        exactData.options,
        'options',
        (reason) => invalidInspector(packageId, componentId, key, reason),
        MAX_SELECT_OPTIONS,
      )
      if (rawOptions.length === 0) {
        invalidInspector(
          packageId,
          componentId,
          key,
          'select options must be a non-empty array',
        )
      }
      const values = new Set<string>()
      const safeOptions: Array<{ label: string; value: string }> = []
      for (const [index, option] of rawOptions.entries()) {
        const optionData = inspectDataRecord(
          option,
          `option[${index}]`,
          new Set(['label', 'value']),
          ['label', 'value'],
          (reason) => invalidInspector(packageId, componentId, key, reason),
        )
        if (
          !isNonEmptyString(optionData.label) ||
          !isNonEmptyString(optionData.value)
        ) {
          invalidInspector(
            packageId,
            componentId,
            key,
            'select options must have non-empty labels and values',
          )
        }
        if (
          optionData.label.length > MAX_INSPECTOR_LABEL_LENGTH ||
          optionData.value.length > MAX_INSPECTOR_IDENTIFIER_LENGTH
        ) {
          invalidInspector(packageId, componentId, key, 'select option exceeds its length limit')
        }
        if (values.has(optionData.value)) {
          invalidInspector(
            packageId,
            componentId,
            key,
            'select option values must be unique',
          )
        }
        values.add(optionData.value)
        safeOptions.push({ label: optionData.label, value: optionData.value })
      }
      exactData.options = safeOptions
      break
    }
    case 'boolean':
    case 'asset':
    case 'object':
    case 'list':
      break
    default:
      invalidInspector(packageId, componentId, key, 'unsupported kind')
  }
  const target = validateInspectorTarget(
    exactData.target,
    kind,
    key,
    exactData,
    packageId,
    componentId,
  )
  const base = {
    kind: exactData.kind,
    key,
    label: exactData.label,
    group: exactData.group,
    capability: exactData.capability,
    target,
    ...(Object.hasOwn(exactData, 'helperText') ? { helperText: exactData.helperText } : {}),
  }
  switch (exactData.kind) {
    case 'text':
      return { ...base, kind: 'text', required: exactData.required, maxLength: exactData.maxLength } as InspectorField
    case 'number':
      return { ...base, kind: 'number', min: exactData.min, max: exactData.max, step: exactData.step } as InspectorField
    case 'select':
      return { ...base, kind: 'select', options: exactData.options } as InspectorField
    case 'boolean':
      return { ...base, kind: 'boolean' } as InspectorField
    case 'asset':
      return { ...base, kind: 'asset' } as InspectorField
    case 'object':
      return { ...base, kind: 'object' } as InspectorField
    case 'list':
      return { ...base, kind: 'list' } as InspectorField
    default:
      return invalidInspector(packageId, componentId, key, 'unsupported kind')
  }
}

function requireSafeTargetValue(
  value: unknown,
  name: string,
  fieldKey: string,
  packageId: string,
  componentId: string,
): asserts value is string {
  if (typeof value !== 'string' || !SAFE_PROPERTY.test(value)) {
    invalidInspector(packageId, componentId, fieldKey, `${name} is invalid`)
  }
}

function validateInspectorTarget(
  targetInput: unknown,
  fieldKind: string,
  fieldKey: string,
  fieldData: Record<string, unknown>,
  packageId: string,
  componentId: string,
): InspectorTarget {
  const allTargetKeys = new Set(['type', 'property', 'sourceId', 'effectId', 'option'])
  const broad = inspectDataRecord(
    targetInput,
    'target',
    allTargetKeys,
    ['type'],
    (reason) => invalidInspector(packageId, componentId, fieldKey, reason),
  )
  if (!isNonEmptyString(broad.type)) invalidInspector(packageId, componentId, fieldKey, 'target type is invalid')
  if (broad.type.length > MAX_INSPECTOR_IDENTIFIER_LENGTH) {
    invalidInspector(packageId, componentId, fieldKey, 'target type exceeds its length limit')
  }
  const allowedTargetKeys: Record<string, string[]> = {
    UpdateProps: ['type', 'property'],
    UpdateResponsiveValue: ['type', 'property'],
    BindDataSource: ['type', 'property', 'sourceId'],
    UpdateVisibility: ['type'],
    UpdateEffects: ['type', 'effectId', 'property', 'option'],
  }
  const keys = allowedTargetKeys[broad.type]
  if (keys === undefined) {
    invalidInspector(packageId, componentId, fieldKey, 'unsupported target')
  }
  assertSnapshotShape(
    broad,
    'target',
    new Set(keys),
    keys.filter((key) => key !== 'option'),
    (reason) => invalidInspector(packageId, componentId, fieldKey, reason),
  )
  const target = broad
  switch (target.type) {
    case 'UpdateProps':
    case 'UpdateResponsiveValue':
      requireSafeTargetValue(target.property, 'target property', fieldKey, packageId, componentId)
      return { type: target.type, property: target.property }
    case 'BindDataSource':
      if (fieldKind !== 'text') {
        invalidInspector(packageId, componentId, fieldKey, 'data binding target requires a text field')
      }
      requireSafeTargetValue(target.property, 'target property', fieldKey, packageId, componentId)
      requireSafeTargetValue(target.sourceId, 'target source ID', fieldKey, packageId, componentId)
      return { type: 'BindDataSource', property: target.property, sourceId: target.sourceId }
    case 'UpdateVisibility':
      if (fieldKind !== 'boolean') {
        invalidInspector(packageId, componentId, fieldKey, 'visibility target requires a boolean field')
      }
      return { type: 'UpdateVisibility' }
    case 'UpdateEffects':
      requireSafeTargetValue(target.effectId, 'target effect ID', fieldKey, packageId, componentId)
      if (!new Set<unknown>(['enabled', 'intensity', 'option']).has(target.property)) {
        invalidInspector(packageId, componentId, fieldKey, 'effect target property is invalid')
      }
      if (target.property === 'enabled' && fieldKind !== 'boolean') {
        invalidInspector(packageId, componentId, fieldKey, 'effect enabled target requires a boolean field')
      }
      if (target.property === 'intensity' && fieldKind !== 'select') {
        invalidInspector(packageId, componentId, fieldKey, 'effect intensity target requires a select field')
      }
      if (
        target.property === 'intensity' &&
        fieldKind === 'select' &&
        (fieldData.options as Array<{ value: string }>).some((option) => !['low', 'medium', 'high'].includes(option.value))
      ) {
        invalidInspector(packageId, componentId, fieldKey, 'effect intensity options are invalid')
      }
      if (target.property === 'option') {
        requireSafeTargetValue(target.option, 'effect option', fieldKey, packageId, componentId)
      } else if (target.option !== undefined) {
        invalidInspector(packageId, componentId, fieldKey, 'effect option is not allowed')
      }
      return {
        type: 'UpdateEffects',
        effectId: target.effectId,
        property: target.property,
        ...(target.property === 'option' ? { option: target.option } : {}),
      } as InspectorTarget
    default:
      invalidInspector(packageId, componentId, fieldKey, 'unsupported target')
  }
}

function validateEditorDescriptor(
  descriptor: EditorComponentDescriptor,
  packageId: string,
): EditorComponentDescriptor {
  const editorKeys = new Set([
    'type', 'version', 'nodeKind', 'allowedParents', 'slots', 'defaultProps',
    'propertySchemas', 'allowedEffects', 'accessibility', 'performanceTier',
    'displayName', 'category', 'inspector', 'preview',
  ])
  const snapshot = inspectDataRecord(
    descriptor,
    'editor descriptor',
    editorKeys,
    [...editorKeys],
    (reason) => { throw new Error(`Invalid editor descriptor for package ${packageId}: ${reason}`) },
  ) as unknown as EditorComponentDescriptor
  try {
    assertComponentDescriptor(coreDescriptorFromEditor(snapshot))
  } catch (error) {
    const message = error instanceof Error ? error.message : 'descriptor validation failed'
    throw new Error(
      `Invalid editor descriptor for package ${packageId}: ${message}`,
    )
  }
  const componentId = `${snapshot.type}@${snapshot.version}`
  if (!isNonEmptyString(snapshot.displayName)) {
    throw new Error(
      `Invalid display name for package ${packageId} component ${componentId}`,
    )
  }
  if (snapshot.displayName.length > MAX_INSPECTOR_LABEL_LENGTH) {
    throw new Error(`Display name exceeds its length limit for package ${packageId} component ${componentId}`)
  }
  if (!CATEGORIES.has(snapshot.category)) {
    throw new Error(
      `Invalid category for package ${packageId} component ${componentId}`,
    )
  }
  if (!Array.isArray(snapshot.inspector)) {
    throw new Error(
      `Invalid inspector for package ${packageId} component ${componentId}: expected an array`,
    )
  }
  if (typeof snapshot.preview !== 'function') {
    throw new Error(
      `Invalid preview for package ${packageId} component ${componentId}: expected a function`,
    )
  }

  const inspector = inspectDenseArray(
    snapshot.inspector,
    'inspector',
    (reason) => { throw new Error(`Invalid inspector for package ${packageId}: ${reason}`) },
    MAX_INSPECTOR_FIELDS,
  )
  const keys = new Set<string>()
  const validatedInspector: InspectorField[] = []
  for (const field of inspector) {
    const validated = validateInspectorField(field as InspectorField, packageId, componentId)
    if (keys.has(validated.key)) {
      throw new Error(
        `Duplicate inspector field key ${validated.key} for package ${packageId} component ${componentId}`,
      )
    }
    keys.add(validated.key)
    validateInspectorSchemaTarget(validated, snapshot.propertySchemas, packageId, componentId)
    validatedInspector.push(validated)
  }
  const core = cloneComponentDescriptor(coreDescriptorFromEditor(snapshot))
  return {
    ...core,
    displayName: snapshot.displayName,
    category: snapshot.category,
    inspector: validatedInspector,
    preview: snapshot.preview,
  }
}

function validateInspectorSchemaTarget(
  field: InspectorField,
  schemas: Record<string, ComponentPropertySchema>,
  packageId: string,
  componentId: string,
): void {
  const target = field.target
  if (
    target.type !== 'UpdateProps' &&
    target.type !== 'UpdateResponsiveValue' &&
    target.type !== 'BindDataSource'
  ) return
  const schema = schemas[target.property]
  if (
    target.type === 'UpdateResponsiveValue' && target.property === 'columns' &&
    field.kind === 'number' && field.min === 1 && field.max === 12 && field.step === 1
  ) return
  if (schema === undefined) {
    invalidInspector(
      packageId,
      componentId,
      field.key,
      `target property ${target.property} is absent from propertySchemas`,
    )
  }
  if (target.type === 'BindDataSource') return
  if (field.kind === 'text' && schema.kind === 'text') {
    if (field.required === schema.required && field.maxLength === schema.maxLength) return
    invalidInspector(packageId, componentId, field.key, `text field constraints do not match propertySchemas.${target.property}`)
  }
  if (field.kind === 'number' && schema.kind === 'number') {
    if (field.min === schema.min && field.max === schema.max) return
    invalidInspector(packageId, componentId, field.key, `number field constraints do not match propertySchemas.${target.property}`)
  }
  if (field.kind === 'boolean' && schema.kind === 'boolean') return
  if (field.kind === 'asset' && schema.kind === 'asset') return
  if (field.kind === 'object' && schema.kind === 'object') return
  if (field.kind === 'list' && schema.kind === 'list') return
  if (field.kind === 'select' && schema.kind === 'enum') {
    const options = field.options.map((option) => option.value)
    if (options.length === schema.values.length && options.every((value, index) => value === schema.values[index])) return
    invalidInspector(packageId, componentId, field.key, `select options do not match propertySchemas.${target.property}`)
  }
  invalidInspector(packageId, componentId, field.key, `field kind does not match propertySchemas.${target.property}`)
}

function cloneAndValidatePackage(source: TemplatePackage): TemplatePackage {
  if (!isRecord(source)) {
    throw new Error('Invalid template package: expected an object')
  }
  const packageId = source.id
  if (typeof packageId !== 'string' || !STABLE_ID.test(packageId)) {
    throw new Error(`Invalid template package ID ${safeDiagnosticValue(packageId)}`)
  }
  if (
    typeof source.version !== 'string' ||
    !SEMANTIC_VERSION.test(source.version)
  ) {
    throw new Error(
      `Invalid semantic version ${safeDiagnosticValue(source.version)} for package ${packageId}`,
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
      throw new Error(`Invalid theme ID ${safeDiagnosticValue(themeId)} for package ${packageId}`)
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
    const message = error instanceof Error ? error.message : 'registry validation failed'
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
    const validatedEditor = validateEditorDescriptor(editor, packageId)
    if (key !== validatedEditor.type) {
      throw new Error(
        `Package ${packageId} editor component key ${key} does not match descriptor type ${validatedEditor.type}`,
      )
    }
    const registered = registeredByType.get(validatedEditor.type)
    if (registered === undefined) {
      throw new Error(
        `Package ${packageId} editor descriptor ${validatedEditor.type}@${validatedEditor.version} is absent from the registry`,
      )
    }
    if (!componentDescriptorsAgree(validatedEditor, registered)) {
      throw new Error(
        `Package ${packageId} editor descriptor ${validatedEditor.type}@${validatedEditor.version} does not match registry ${registered.type}@${registered.version}`,
      )
    }
    editorComponents.set(key, validatedEditor)
  }

  for (const registered of registeredByType.values()) {
    if (!editorComponents.has(registered.type)) {
      throw new Error(
        `Package ${packageId} is missing editor descriptor for ${registered.type}@${registered.version}`,
      )
    }
  }

  const catalog = cloneAndValidateCatalog(source.catalog, packageId, themeIds, components)
  for (const asset of catalog.assets) {
    const registered = components.resolveAsset(asset.id)
    if (registered === undefined) components.registerAsset(asset)
    else if (registered.id !== asset.id || registered.path !== asset.path || registered.kind !== canonicalAssetKind(asset.kind)) {
      throw new Error(`Package ${packageId} asset registry differs from its catalog`)
    }
  }
  const runtime = cloneAndValidateRuntime(source.runtime, packageId)

  return {
    id: packageId,
    version: source.version,
    components,
    editorComponents,
    themeIds,
    catalog,
    runtime,
  }
}

function cloneAndValidateCatalog(
  source: TemplatePackageCatalog,
  packageId: string,
  themeIds: readonly string[],
  components: ComponentRegistry,
): TemplatePackageCatalog {
  let catalog: TemplatePackageCatalog
  try { catalog = clonePlainJson(source, 'catalog') as unknown as TemplatePackageCatalog } catch {
    throw new Error(`Invalid catalog for package ${packageId}`)
  }
  if (!isRecord(catalog) || !Array.isArray(catalog.pages) || !Array.isArray(catalog.presets) ||
    !Array.isArray(catalog.themes) || !Array.isArray(catalog.effects) || !Array.isArray(catalog.assets) ||
    !Array.isArray(catalog.migrations) || !isRecord(catalog.output)) {
    throw new Error(`Invalid catalog for package ${packageId}`)
  }
  const exact = (value: object, keys: readonly string[]) => {
    const actual = Object.keys(value).sort()
    return JSON.stringify(actual) === JSON.stringify([...keys].sort())
  }
  if (!exact(catalog, ['pages', 'presets', 'themes', 'effects', 'assets', 'output', 'migrations']) ||
    catalog.pages.some((value) => !exact(value, ['key', 'route', 'title'])) ||
    catalog.presets.some((value) => !exact(value, ['id', 'name', 'content'])) ||
    catalog.themes.some((value) => !exact(value, ['id', 'name', 'mode', 'motionScale', 'backgroundEffect', 'tokens'])) ||
    catalog.effects.some((value) => !exact(value, ['id', 'runtime', 'compatibleComponents', 'conflicts', 'fallback', 'performanceTier'])) ||
    catalog.assets.some((value) => !exact(value, ['id', 'path', 'kind'])) ||
    catalog.migrations.some((value) => !exact(value, ['from', 'to', 'id'])) ||
    !exact(catalog.output, ['routes', 'entry', 'minimumViewportWidth', 'horizontalOverflow'])) {
    throw new Error(`Invalid catalog descriptor for package ${packageId}`)
  }
  const catalogThemeIds = catalog.themes.map((theme) => theme.id)
  if (JSON.stringify(catalogThemeIds) !== JSON.stringify(themeIds)) {
    throw new Error(`Package ${packageId} catalog themes must match themeIds`)
  }
  const pageKeys = catalog.pages.map((page) => page.key)
  const pageRoutes = catalog.pages.map((page) => page.route)
  const presetIds = catalog.presets.map((preset) => preset.id)
  const effectIds = catalog.effects.map((effect) => effect.id)
  const assetIds = catalog.assets.map((asset) => asset.id)
  const migrationIds = catalog.migrations.map((migration) => migration.id)
  const allUnique = (values: readonly string[]) => new Set(values).size === values.length
  const componentTypes = new Set(components.list().map((component) => component.type))
  if (catalog.pages.some((page) => !STABLE_ID.test(page.key) || !isNonEmptyString(page.route) || !page.route.startsWith('/') || !isNonEmptyString(page.title)) ||
    !allUnique(pageKeys) || !allUnique(pageRoutes) ||
    catalog.presets.some((preset) => !STABLE_ID.test(preset.id) || !isNonEmptyString(preset.name) || !isRecord(preset.content)) ||
    !allUnique(presetIds) ||
    catalog.themes.some((theme) => !STABLE_ID.test(theme.id) || !isNonEmptyString(theme.name) || !['light', 'dark'].includes(theme.mode) || !Number.isFinite(theme.motionScale) || theme.motionScale < 0 ||
      (theme.backgroundEffect !== null && (!isNonEmptyString(theme.backgroundEffect) || !effectIds.includes(theme.backgroundEffect))) || !isRecord(theme.tokens) ||
      Object.values(theme.tokens).some((token) => !isNonEmptyString(token))) ||
    catalog.effects.some((effect) => !STABLE_ID.test(effect.id) || !['motion', 'dom', 'webgl'].includes(effect.runtime) ||
      !Array.isArray(effect.compatibleComponents) || effect.compatibleComponents.some((id: string) => !isNonEmptyString(id) || !componentTypes.has(id)) ||
      !allUnique(effect.compatibleComponents) ||
      !Array.isArray(effect.conflicts) || effect.conflicts.some((id: string) => !effectIds.includes(id) || id === effect.id) ||
      !allUnique(effect.conflicts) ||
      !isNonEmptyString(effect.fallback) || ![1, 2, 3].includes(effect.performanceTier)) ||
    !allUnique(effectIds) ||
    catalog.assets.some((asset) => !STABLE_ID.test(asset.id) || !isNonEmptyString(asset.path) || !asset.path.startsWith('/') || !isNonEmptyString(asset.kind)) ||
    !allUnique(assetIds) ||
    catalog.migrations.some((migration) => !STABLE_ID.test(migration.id) || !Number.isSafeInteger(migration.from) || migration.from < 0 ||
      !Number.isSafeInteger(migration.to) || migration.to <= migration.from) ||
    !allUnique(migrationIds) ||
    !Array.isArray(catalog.output.routes) || JSON.stringify(catalog.output.routes) !== JSON.stringify(pageRoutes) ||
    !isNonEmptyString(catalog.output.entry) || !Number.isSafeInteger(catalog.output.minimumViewportWidth) ||
    catalog.output.minimumViewportWidth < 1 || catalog.output.horizontalOverflow !== 'contained') {
    throw new Error(`Invalid catalog descriptor for package ${packageId}`)
  }
  const compatibleEffectsByComponent = new Map<string, Set<string>>()
  for (const componentType of componentTypes) compatibleEffectsByComponent.set(componentType, new Set())
  for (const effect of catalog.effects) {
    for (const componentType of effect.compatibleComponents) {
      compatibleEffectsByComponent.get(componentType)!.add(effect.id)
    }
  }
  for (const component of components.list()) {
    const declared = new Set(component.allowedEffects)
    const compatible = compatibleEffectsByComponent.get(component.type)!
    if (declared.size !== compatible.size || [...declared].some((effectId) => !compatible.has(effectId))) {
      throw new Error(`Package ${packageId} effect compatibility mismatch for component ${component.type}`)
    }
  }
  return catalog
}

function clonePlainJson(value: unknown, label: string): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${label} is not JSON`)
    return value
  }
  if (typeof value !== 'object') throw new Error(`${label} is not JSON`)
  const array = Array.isArray(value)
  if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) throw new Error(`${label} is not plain JSON`)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Reflect.ownKeys(descriptors).some((key) => typeof key !== 'string')) throw new Error(`${label} has symbol fields`)
  if (array) {
    const output: unknown[] = []
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = descriptors[String(index)]
      if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw new Error(`${label} is sparse or accessor-backed`)
      output.push(clonePlainJson(descriptor.value, `${label}[${index}]`))
    }
    if (Object.keys(value).length !== value.length) throw new Error(`${label} has unknown fields`)
    return output
  }
  const output: Record<string, unknown> = {}
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw new Error(`${label}.${key} is accessor-backed`)
    output[key] = clonePlainJson(descriptor.value, `${label}.${key}`)
  }
  return output
}

function cloneAndValidateRuntime(
  source: TemplatePackageRuntime,
  packageId: string,
): TemplatePackageRuntime {
  if (!isRecord(source) || Object.getPrototypeOf(source) !== Object.prototype || Object.keys(source).sort().join('|') !== 'effects|themes' ||
    !isRecord(source.themes) || Object.getPrototypeOf(source.themes) !== Object.prototype || Object.keys(source.themes).sort().join('|') !== 'apply|createPreference' ||
    !isRecord(source.effects) || Object.getPrototypeOf(source.effects) !== Object.prototype || Object.keys(source.effects).join('|') !== 'resolve' ||
    typeof source.themes.apply !== 'function' || typeof source.themes.createPreference !== 'function' ||
    typeof source.effects.resolve !== 'function') {
    throw new Error(`Invalid runtime for package ${packageId}`)
  }
  return source
}

function clonePackage(source: TemplatePackage, runtime: TemplatePackageRuntime): TemplatePackage {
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
    catalog: structuredClone(source.catalog),
    runtime,
  }
}

interface RegisteredPackage {
  snapshot: TemplatePackage
  factory: TemplatePackageFactory
  runtimeCapabilities: WeakSet<object>
  runtimeFunctions: WeakSet<Function>
}

/**
 * Explicit bridge for legacy callers that already own package metadata.
 * Runtime cloning is intentionally unsupported: callers must provide a trusted
 * loader that creates a new capability for every invocation.
 */
export function createTemplatePackageFactory(
  source: TemplatePackage,
  createRuntime: () => TemplatePackageRuntime,
): TemplatePackageFactory {
  if (typeof createRuntime !== 'function') throw new Error('Invalid template package runtime factory')
  const staticSnapshot = cloneAndValidatePackage(source)
  return () => clonePackage(staticSnapshot, createRuntime())
}

function runtimeIdentities(runtime: TemplatePackageRuntime): { objects: object[]; functions: Function[] } {
  return {
    objects: [runtime, runtime.themes, runtime.effects],
    functions: [runtime.themes.apply, runtime.themes.createPreference, runtime.effects.resolve],
  }
}

function claimFreshRuntime(registered: RegisteredPackage, runtime: TemplatePackageRuntime): void {
  const identities = runtimeIdentities(runtime)
  if (identities.objects.some((value) => registered.runtimeCapabilities.has(value)) ||
    identities.functions.some((value) => registered.runtimeFunctions.has(value))) {
    throw new Error(`Package ${registered.snapshot.id} factory reused a runtime capability`)
  }
  for (const value of identities.objects) registered.runtimeCapabilities.add(value)
  for (const value of identities.functions) registered.runtimeFunctions.add(value)
}

/** Owns validated static snapshots and loads a fresh trusted runtime per editor session. */
export class TemplatePackageProvider {
  readonly #packages = new Map<string, RegisteredPackage>()

  constructor(packages: readonly TemplatePackageFactory[]) {
    for (const factory of packages) {
      if (typeof factory !== 'function') throw new Error('Invalid template package factory')
      const source = factory()
      const snapshot = cloneAndValidatePackage(source)
      if (this.#packages.has(snapshot.id)) {
        throw new Error(`Duplicate template package ID ${snapshot.id}`)
      }
      const registered: RegisteredPackage = {
        snapshot,
        factory,
        runtimeCapabilities: new WeakSet(),
        runtimeFunctions: new WeakSet(),
      }
      claimFreshRuntime(registered, source.runtime)
      this.#packages.set(snapshot.id, registered)
    }
  }

  require(id: string, version: string): TemplatePackage {
    const registered = this.#packages.get(id)
    if (registered === undefined) {
      throw new Error(`Unsupported template package ${id}`)
    }
    if (registered.snapshot.version !== version) {
      throw new Error(`Unsupported template package version ${id}@${version}`)
    }
    const loaded = registered.factory()
    const runtime = cloneAndValidateRuntime(loaded.runtime, registered.snapshot.id)
    claimFreshRuntime(registered, runtime)
    return clonePackage(registered.snapshot, runtime)
  }
}
