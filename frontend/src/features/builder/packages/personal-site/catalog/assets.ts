import assetManifestRaw from '../../../../../../../backend/internal/personalsite/catalog/assets.json?raw'

export interface PersonalSitePackageAsset {
  alt: string
  byteSize: number
  height: number
  id: string
  license: string
  licenseSource: string
  mimeType: 'image/svg+xml'
  path: string
  performanceTier: 1 | 2 | 3
  sha256: string
  storageKey: string
  width: number
}

export interface PersonalSiteAssetManifest {
  assets: PersonalSitePackageAsset[]
  packageId: 'personal-site'
  packageVersion: string
}

interface TemplateAssetSource {
  document: {
    assetIds: string[]
  }
}

const MANIFEST_FIELDS = ['assets', 'packageId', 'packageVersion'] as const
const ASSET_FIELDS = [
  'alt', 'byteSize', 'height', 'id', 'license', 'licenseSource', 'mimeType', 'path',
  'performanceTier', 'sha256', 'storageKey', 'width',
] as const
const SAFE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const SHA256 = /^[a-f0-9]{64}$/
const MAX_ASSET_BYTES = 24 * 1024
const MAX_TOTAL_BYTES = 128 * 1024
const MAX_DIMENSION = 4096

function exactRecord(value: unknown, fields: readonly string[], context: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${context} must be a plain object`)
  let prototype: object | null
  let descriptors: { [key: string]: PropertyDescriptor }
  try {
    prototype = Object.getPrototypeOf(value)
    descriptors = Object.getOwnPropertyDescriptors(value)
  } catch {
    throw new Error(`${context} cannot be inspected safely`)
  }
  if (prototype !== Object.prototype && prototype !== null) throw new Error(`${context} must be a plain object`)
  const allowed = new Set(fields)
  const owned: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || !allowed.has(key)) throw new Error(`${context} has unknown field ${String(key)}`)
    const descriptor = descriptors[key]!
    if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error(`${context}.${key} must be an enumerable data property`)
    Object.defineProperty(owned, key, { value: descriptor.value, enumerable: true, configurable: true, writable: true })
  }
  for (const field of fields) if (!Object.hasOwn(owned, field)) throw new Error(`${context} is missing field ${field}`)
  return owned
}

function denseArray(value: unknown, context: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${context} must be a plain array`)
  let prototype: object | null
  let descriptors: { [key: string]: PropertyDescriptor }
  try {
    prototype = Object.getPrototypeOf(value)
    descriptors = Object.getOwnPropertyDescriptors(value)
  } catch {
    throw new Error(`${context} cannot be inspected safely`)
  }
  if (prototype !== Array.prototype) throw new Error(`${context} must be a plain array`)
  const lengthDescriptor = descriptors.length
  if (lengthDescriptor === undefined || !Object.hasOwn(lengthDescriptor, 'value') || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0) throw new Error(`${context} has an invalid length`)
  const length = lengthDescriptor.value as number
  if (Reflect.ownKeys(descriptors).length !== length + 1) throw new Error(`${context} must be a dense plain array`)
  const result: unknown[] = []
  for (let index = 0; index < length; index += 1) {
    const descriptor = descriptors[String(index)]
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error(`${context}[${index}] must be an enumerable data property`)
    result.push(descriptor.value)
  }
  return result
}

function text(value: unknown, context: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) throw new Error(`${context} must be a trimmed non-empty string`)
  return value
}

function positiveSafeInteger(value: unknown, context: string, maximum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > maximum) throw new Error(`${context} is outside its safe budget`)
  return value as number
}

function validateAsset(value: unknown, index: number): PersonalSitePackageAsset {
  const context = `package asset[${index}]`
  const record = exactRecord(value, ASSET_FIELDS, context)
  const id = text(record.id, `${context}.id`)
  const path = text(record.path, `${context}.path`)
  const storageKey = text(record.storageKey, `${context}.storageKey`)
  const sha256 = text(record.sha256, `${context}.sha256`)
  const alt = text(record.alt, `${context}.alt`)
  const license = text(record.license, `${context}.license`)
  const licenseSource = text(record.licenseSource, `${context}.licenseSource`)
  const byteSize = positiveSafeInteger(record.byteSize, `${context}.byteSize`, MAX_ASSET_BYTES)
  const width = positiveSafeInteger(record.width, `${context}.width`, MAX_DIMENSION)
  const height = positiveSafeInteger(record.height, `${context}.height`, MAX_DIMENSION)
  const performanceTier = positiveSafeInteger(record.performanceTier, `${context}.performanceTier`, 3)
  const expectedStorageKey = `personal-site/v1/assets/${id}.svg`

  if (!SAFE_ID.test(id) || id.length > 80) throw new Error(`${context}.id is invalid`)
  if (path !== `/${expectedStorageKey}` || storageKey !== expectedStorageKey || path.includes('..') || path.includes('\\')) throw new Error(`${context} has an invalid path`)
  if (record.mimeType !== 'image/svg+xml') throw new Error(`${context}.mimeType is unsupported`)
  if (!SHA256.test(sha256)) throw new Error(`${context}.sha256 is invalid`)
  if (!license.startsWith('Project-authored;') || !licenseSource.includes('yk-web-generator') || !licenseSource.includes('no third-party')) throw new Error(`${context} must disclose its project-authored license and source`)

  return {
    alt, byteSize, height, id, license, licenseSource, mimeType: 'image/svg+xml', path,
    performanceTier: performanceTier as 1 | 2 | 3, sha256, storageKey, width,
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

export function validatePackageAssetManifest(value: unknown): PersonalSiteAssetManifest {
  const record = exactRecord(value, MANIFEST_FIELDS, 'package asset manifest')
  if (record.packageId !== 'personal-site' || typeof record.packageVersion !== 'string' || !SEMVER.test(record.packageVersion)) throw new Error('package asset manifest has an invalid identity')
  const assets = denseArray(record.assets, 'package asset manifest.assets').map(validateAsset)
  if (assets.length === 0) throw new Error('package asset manifest must not be empty')
  for (const field of ['id', 'path', 'storageKey', 'sha256'] as const) {
    if (new Set(assets.map((asset) => asset[field])).size !== assets.length) throw new Error(`package asset ${field} values must be unique`)
  }
  if (assets.reduce((sum, asset) => sum + asset.byteSize, 0) > MAX_TOTAL_BYTES) throw new Error('package assets exceed the total byte budget')
  return deepFreeze({ assets, packageId: 'personal-site', packageVersion: record.packageVersion })
}

export function loadPackageAssetManifest(): PersonalSiteAssetManifest {
  return validatePackageAssetManifest(JSON.parse(assetManifestRaw) as unknown)
}

export function loadPackageAssets(): readonly PersonalSitePackageAsset[] {
  return loadPackageAssetManifest().assets
}

function collectStrings(value: unknown, output: string[], active: WeakSet<object>): void {
  if (typeof value === 'string') {
    output.push(value)
    return
  }
  if (typeof value !== 'object' || value === null || active.has(value)) return
  active.add(value)
  try {
    if (Array.isArray(value)) {
      for (const item of value) collectStrings(item, output, active)
      return
    }
    for (const item of Object.values(value)) collectStrings(item, output, active)
  } finally {
    active.delete(value)
  }
}

export function findUnknownTemplateAssetReferences(
  templates: readonly TemplateAssetSource[],
  assets: readonly PersonalSitePackageAsset[] = loadPackageAssets(),
): string[] {
  const ids = new Set(assets.map((asset) => asset.id))
  const paths = new Set(assets.map((asset) => asset.path))
  const unknown = new Set<string>()
  for (const template of templates) {
    for (const id of template.document.assetIds) if (!ids.has(id)) unknown.add(`assetId:${id}`)
    const strings: string[] = []
    collectStrings(template.document, strings, new WeakSet())
    for (const value of strings) if (value.startsWith('/personal-site/') && !paths.has(value)) unknown.add(`path:${value}`)
  }
  return [...unknown].sort()
}
