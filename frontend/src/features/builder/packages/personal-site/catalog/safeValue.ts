type CatalogPrimitive = string | number | boolean | null
type CatalogValue = CatalogPrimitive | CatalogValue[] | { [key: string]: CatalogValue }

type CatalogSnapshot =
  | { kind: 'primitive'; value: CatalogPrimitive }
  | { kind: 'array'; items: CatalogSnapshot[] }
  | {
      kind: 'object'
      nullPrototype: boolean
      entries: Array<readonly [string, CatalogSnapshot]>
    }

function primitiveSnapshot(value: unknown, path: string): CatalogSnapshot | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return { kind: 'primitive', value }
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${path} contains a non-finite number`)
    return { kind: 'primitive', value }
  }
  if (typeof value !== 'object') throw new Error(`${path} contains an unsupported value`)
  return null
}

/**
 * Captures own data descriptor values once. Later clone/freeze phases consume
 * only this tree and therefore never execute input getters, iterators, or
 * overridden array methods.
 */
function snapshotCatalogValue(
  value: unknown,
  path: string,
  active: WeakSet<object>,
): CatalogSnapshot {
  const primitive = primitiveSnapshot(value, path)
  if (primitive !== null) return primitive
  const objectValue = value as object
  if (active.has(objectValue)) throw new Error(`${path} contains a cycle`)

  let prototype: object | null
  let keys: Array<string | symbol>
  let descriptors: Record<PropertyKey, PropertyDescriptor>
  try {
    prototype = Object.getPrototypeOf(objectValue)
    keys = Reflect.ownKeys(objectValue)
    descriptors = Object.getOwnPropertyDescriptors(objectValue)
  } catch {
    throw new Error(`${path} cannot be inspected safely`)
  }

  const isArray = Array.isArray(objectValue)
  if (isArray ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
    throw new Error(`${path} must use a standard catalog prototype`)
  }

  active.add(objectValue)
  try {
    if (isArray) {
      const lengthDescriptor = descriptors.length
      if (
        lengthDescriptor === undefined ||
        !Object.hasOwn(lengthDescriptor, 'value') ||
        lengthDescriptor.enumerable !== false ||
        typeof lengthDescriptor.value !== 'number' ||
        !Number.isSafeInteger(lengthDescriptor.value) ||
        lengthDescriptor.value < 0
      ) {
        throw new Error(`${path} has an invalid length descriptor`)
      }
      const length = lengthDescriptor.value
      for (const key of keys) {
        if (key === 'length') continue
        if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= length) {
          throw new Error(`${path} contains an invalid array property`)
        }
      }
      const items: CatalogSnapshot[] = []
      for (let index = 0; index < length; index += 1) {
        const descriptor = descriptors[String(index)]
        if (descriptor === undefined) throw new Error(`${path} must be a dense array`)
        if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
          throw new Error(`${path}[${index}] must be an enumerable data property`)
        }
        items.push(snapshotCatalogValue(descriptor.value, `${path}[${index}]`, active))
      }
      return { kind: 'array', items }
    }

    const entries: Array<readonly [string, CatalogSnapshot]> = []
    for (const key of keys) {
      if (typeof key !== 'string') throw new Error(`${path} must not contain symbol properties`)
      const descriptor = descriptors[key]!
      if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
        throw new Error(`${path}.${key} must be an enumerable data property`)
      }
      entries.push([
        key,
        snapshotCatalogValue(descriptor.value, `${path}.${key}`, active),
      ])
    }
    return { kind: 'object', nullPrototype: prototype === null, entries }
  } finally {
    active.delete(objectValue)
  }
}

function defineDataProperty(target: object, key: string, value: CatalogValue): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  })
}

function materializeCatalogSnapshot(snapshot: CatalogSnapshot, freeze: boolean): CatalogValue {
  if (snapshot.kind === 'primitive') return snapshot.value
  if (snapshot.kind === 'array') {
    const output: CatalogValue[] = new Array(snapshot.items.length)
    snapshot.items.forEach((item, index) => {
      defineDataProperty(output, String(index), materializeCatalogSnapshot(item, freeze))
    })
    return freeze ? Object.freeze(output) as unknown as CatalogValue[] : output
  }
  const output: Record<string, CatalogValue> = snapshot.nullPrototype
    ? Object.create(null) as Record<string, CatalogValue>
    : {}
  for (const [key, entry] of snapshot.entries) {
    defineDataProperty(output, key, materializeCatalogSnapshot(entry, freeze))
  }
  return freeze ? Object.freeze(output) as Record<string, CatalogValue> : output
}

export function safeDeepFreezeCatalogValue<T>(value: T): T {
  const snapshot = snapshotCatalogValue(value, 'catalog value', new WeakSet())
  return materializeCatalogSnapshot(snapshot, true) as T
}

export function safeDeepCloneCatalogValue<T>(value: T): T {
  const snapshot = snapshotCatalogValue(value, 'catalog value', new WeakSet())
  return materializeCatalogSnapshot(snapshot, false) as T
}
