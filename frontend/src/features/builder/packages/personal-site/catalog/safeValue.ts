type CatalogPrimitive = string | number | boolean | null
type CatalogValue = CatalogPrimitive | CatalogValue[] | { [key: string]: CatalogValue }

interface InspectedValue {
  value: object
  children: InspectedValue[]
}

function inspectCatalogValue(
  value: unknown,
  path: string,
  active: WeakSet<object>,
): InspectedValue | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return null
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${path} contains a non-finite number`)
    return null
  }
  if (typeof value !== 'object') throw new Error(`${path} contains an unsupported value`)
  if (active.has(value)) throw new Error(`${path} contains a cycle`)

  let prototype: object | null
  let keys: Array<string | symbol>
  let descriptors: Record<PropertyKey, PropertyDescriptor>
  try {
    prototype = Object.getPrototypeOf(value)
    keys = Reflect.ownKeys(value)
    descriptors = Object.getOwnPropertyDescriptors(value)
  } catch {
    throw new Error(`${path} cannot be inspected safely`)
  }

  const isArray = Array.isArray(value)
  if (isArray ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
    throw new Error(`${path} must use a standard catalog prototype`)
  }

  active.add(value)
  const children: InspectedValue[] = []
  try {
    if (isArray) {
      const length = value.length
      for (const key of keys) {
        if (key === 'length') continue
        if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= length) {
          throw new Error(`${path} contains an invalid array property`)
        }
      }
      for (let index = 0; index < length; index += 1) {
        const key = String(index)
        const descriptor = descriptors[key]
        if (descriptor === undefined) throw new Error(`${path} must be a dense array`)
        if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
          throw new Error(`${path}[${index}] must be an enumerable data property`)
        }
        const child = inspectCatalogValue(descriptor.value, `${path}[${index}]`, active)
        if (child !== null) children.push(child)
      }
    } else {
      for (const key of keys) {
        if (typeof key !== 'string') throw new Error(`${path} must not contain symbol properties`)
        const descriptor = descriptors[key]!
        if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
          throw new Error(`${path}.${key} must be an enumerable data property`)
        }
        const child = inspectCatalogValue(descriptor.value, `${path}.${key}`, active)
        if (child !== null) children.push(child)
      }
    }
  } finally {
    active.delete(value)
  }
  return { value, children }
}

function freezeInspected(node: InspectedValue): void {
  for (const child of node.children) freezeInspected(child)
  try {
    Object.freeze(node.value)
  } catch {
    throw new Error('catalog value cannot be frozen safely')
  }
}

function cloneInspected(value: unknown, path: string, active: WeakSet<object>): CatalogValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${path} contains a non-finite number`)
    return value
  }
  if (typeof value !== 'object') throw new Error(`${path} contains an unsupported value`)

  inspectCatalogValue(value, path, active)
  if (Array.isArray(value)) {
    return value.map((entry, index) => cloneInspected(entry, `${path}[${index}]`, active))
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      cloneInspected(entry, `${path}.${key}`, active),
    ]),
  )
}

export function safeDeepFreezeCatalogValue<T>(value: T): T {
  const inspected = inspectCatalogValue(value, 'catalog value', new WeakSet())
  if (inspected !== null) freezeInspected(inspected)
  return value
}

export function safeDeepCloneCatalogValue<T>(value: T): T {
  return cloneInspected(value, 'catalog value', new WeakSet()) as T
}
