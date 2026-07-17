import manifestRaw from '../../../../../../../backend/internal/personalsite/catalog/manifest.json?raw'
import creativeArchiveRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/creative-archive.json?raw'
import designEngineerPortfolioRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/design-engineer-portfolio.json?raw'
import digitalAtelierRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/digital-atelier.json?raw'
import indieCreatorRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/indie-creator.json?raw'
import openSourceBuilderRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/open-source-builder.json?raw'
import technicalVanguardRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/technical-vanguard.json?raw'

import type { BuilderDocument } from '../../../core/types'
import { validateBuilderDocument } from '../../../core/validation'
import { PERSONAL_PRESETS } from './presets'
import { PERSONAL_THEMES } from './themes'
import { PERSONAL_EFFECT_IDS } from '../effects/registry'
import {
  PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
  personalSiteComponentRegistry,
} from '../components/registry'

export const OFFICIAL_TEMPLATE_SLUGS = Object.freeze([
  'technical-vanguard',
  'open-source-builder',
  'indie-creator',
  'digital-atelier',
  'design-engineer-portfolio',
  'creative-archive',
] as const)

export const REQUIRED_TEMPLATE_ROUTES = Object.freeze([
  '/', '/resume', '/projects', '/projects/:slug', '/gallery', '/notes', '/about', '/contact',
] as const)

export interface OfficialTemplateCover {
  kind: 'component'
  componentType: string
  alt: string
}

export interface OfficialPersonalSiteTemplate {
  id: string
  slug: (typeof OFFICIAL_TEMPLATE_SLUGS)[number]
  name: string
  description: string
  packageId: 'personal-site'
  packageVersion: string
  templateVersion: number
  defaultPresetId: 'technical-leader' | 'indie-maker' | 'design-engineer'
  recommendedThemeIds: string[]
  cover: OfficialTemplateCover
  componentTypes: string[]
  effects: string[]
  document: BuilderDocument
}

interface ManifestEntry {
  file: string
  id: string
  sha256: string
  slug: string
}

interface Manifest {
  packageId: 'personal-site'
  packageVersion: string
  templates: ManifestEntry[]
}

const TEMPLATE_FIELDS = [
  'componentTypes', 'cover', 'defaultPresetId', 'description', 'document', 'effects',
  'id', 'name', 'packageId', 'packageVersion', 'recommendedThemeIds', 'slug', 'templateVersion',
] as const
const COVER_FIELDS = ['alt', 'componentType', 'kind'] as const
const MANIFEST_FIELDS = ['packageId', 'packageVersion', 'templates'] as const
const MANIFEST_ENTRY_FIELDS = ['file', 'id', 'sha256', 'slug'] as const
const MAX_TEMPLATE_BYTES = 128 * 1024
const MAX_TEMPLATE_NODES = 128
const MAX_TEMPLATE_DEPTH = 16
const ALLOWED_RESPONSIVE_KEYS = new Set(['columns', 'gap'])
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const SHA256 = /^[a-f0-9]{64}$/
const SAFE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const UNSAFE_TEXT = /<\/?[a-z][^>]*>|javascript\s*:|data\s*:\s*text\/html/i

const templateRawBySlug: Readonly<Record<string, string>> = Object.freeze({
  'technical-vanguard': technicalVanguardRaw,
  'open-source-builder': openSourceBuilderRaw,
  'indie-creator': indieCreatorRaw,
  'digital-atelier': digitalAtelierRaw,
  'design-engineer-portfolio': designEngineerPortfolioRaw,
  'creative-archive': creativeArchiveRaw,
})

function exactRecord(value: unknown, fields: readonly string[], context: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${context} must be a plain object`)
  let prototype: object | null
  let descriptors: PropertyDescriptorMap
  try {
    prototype = Object.getPrototypeOf(value)
    descriptors = Object.getOwnPropertyDescriptors(value)
  } catch {
    throw new Error(`${context} cannot be inspected safely`)
  }
  if (prototype !== Object.prototype && prototype !== null) throw new Error(`${context} must be a plain object`)
  const allowed = new Set(fields)
  const output: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || !allowed.has(key)) throw new Error(`${context} has unknown field ${String(key)}`)
    const descriptor = descriptors[key]!
    if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error(`${context}.${key} must be an enumerable data property`)
    Object.defineProperty(output, key, { value: descriptor.value, enumerable: true, configurable: true, writable: true })
  }
  for (const field of fields) if (!Object.hasOwn(output, field)) throw new Error(`${context} is missing field ${field}`)
  return output
}

function nonEmptyString(value: unknown, context: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${context} must be a non-empty string`)
  return value
}

function stringArray(value: unknown, context: string): string[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new Error(`${context} must be an array`)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Reflect.ownKeys(descriptors).length !== value.length + 1) throw new Error(`${context} must be a dense plain array`)
  const output: string[] = []
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = descriptors[String(index)]
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error(`${context} must contain enumerable data entries`)
    output.push(nonEmptyString(descriptor.value, `${context}[${index}]`))
  }
  if (new Set(output).size !== output.length) throw new Error(`${context} must contain unique values`)
  return output
}

function assertSafeJson(value: unknown, context: string): void {
  const work: Array<{ value: unknown; depth: number; context: string }> = [{ value, depth: 0, context }]
  let entries = 0
  while (work.length > 0) {
    const current = work.pop()!
    entries += 1
    if (entries > 20_000 || current.depth > 64) throw new Error(`${context} exceeds safe JSON budget`)
    if (typeof current.value === 'string') {
      if (UNSAFE_TEXT.test(current.value)) throw new Error(`${current.context} contains unsafe content`)
      continue
    }
    if (current.value === null || typeof current.value === 'boolean' || typeof current.value === 'number') continue
    if (Array.isArray(current.value)) {
      const descriptors = Object.getOwnPropertyDescriptors(current.value)
      if (Reflect.ownKeys(descriptors).length !== current.value.length + 1) throw new Error(`${current.context} contains a non-dense array`)
      for (let index = 0; index < current.value.length; index += 1) {
        const descriptor = descriptors[String(index)]
        if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error(`${current.context}[${index}] is not an enumerable data property`)
        work.push({ value: descriptor.value, depth: current.depth + 1, context: `${current.context}[${index}]` })
      }
      continue
    }
    if (typeof current.value !== 'object') throw new Error(`${current.context} contains non-JSON content`)
    const prototype = Object.getPrototypeOf(current.value)
    if (prototype !== Object.prototype && prototype !== null) throw new Error(`${current.context} contains a non-plain object`)
    for (const key of Reflect.ownKeys(current.value)) {
      if (typeof key !== 'string') throw new Error(`${current.context} contains a symbol key`)
      const descriptor = Object.getOwnPropertyDescriptor(current.value, key)
      if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error(`${current.context}.${key} is not an enumerable data property`)
      work.push({ value: descriptor.value, depth: current.depth + 1, context: `${current.context}.${key}` })
    }
  }
}

function validateNodeBudgets(document: BuilderDocument, context: string): void {
  let count = 0
  const ids = new Set<string>()
  const work = document.pages.map((page) => ({ node: page.root, depth: 1 }))
  while (work.length > 0) {
    const { node, depth } = work.pop()!
    count += 1
    if (count > MAX_TEMPLATE_NODES) throw new Error(`${context} exceeds node budget`)
    if (depth > MAX_TEMPLATE_DEPTH) throw new Error(`${context} exceeds node depth budget`)
    if (ids.has(node.id)) throw new Error(`${context} has duplicate source node ID ${node.id}`)
    ids.add(node.id)
    if (Object.keys(node.styles).length !== 0) throw new Error(`${context} contains arbitrary CSS styles`)
    for (const key of Object.keys(node.responsive)) if (!ALLOWED_RESPONSIVE_KEYS.has(key)) throw new Error(`${context} contains unsupported responsive property ${key}`)
    for (const children of Object.values(node.children)) for (const child of children) work.push({ node: child, depth: depth + 1 })
  }
}

function validateTemplate(value: unknown, index: number): OfficialPersonalSiteTemplate {
  const context = `official template[${index}]`
  const record = exactRecord(value, TEMPLATE_FIELDS, context)
  const cover = exactRecord(record.cover, COVER_FIELDS, `${context}.cover`)
  const id = nonEmptyString(record.id, `${context}.id`)
  const slug = nonEmptyString(record.slug, `${context}.slug`)
  const name = nonEmptyString(record.name, `${context}.name`)
  const description = nonEmptyString(record.description, `${context}.description`)
  const packageVersion = nonEmptyString(record.packageVersion, `${context}.packageVersion`)
  const presetId = nonEmptyString(record.defaultPresetId, `${context}.defaultPresetId`)
  const themeIds = stringArray(record.recommendedThemeIds, `${context}.recommendedThemeIds`)
  const componentTypes = stringArray(record.componentTypes, `${context}.componentTypes`)
  const effects = stringArray(record.effects, `${context}.effects`)
  const coverComponent = nonEmptyString(cover.componentType, `${context}.cover.componentType`)
  nonEmptyString(cover.alt, `${context}.cover.alt`)
  if (!SAFE_ID.test(id) || !SAFE_ID.test(slug)) throw new Error(`${context} contains an invalid stable ID`)
  if (record.packageId !== 'personal-site' || !SEMVER.test(packageVersion)) throw new Error(`${context} has an invalid package identity`)
  if (!Number.isSafeInteger(record.templateVersion) || (record.templateVersion as number) < 1) throw new Error(`${context}.templateVersion must be a positive safe integer`)
  if (cover.kind !== 'component') throw new Error(`${context}.cover.kind must be component`)

  const presetIds = new Set<string>(PERSONAL_PRESETS.map((preset) => preset.id))
  const themeCatalogIds = new Set<string>(PERSONAL_THEMES.map((theme) => theme.id))
  const businessIds = new Set<string>(PERSONAL_SITE_BUSINESS_COMPONENT_IDS)
  const effectIds = new Set<string>(PERSONAL_EFFECT_IDS)
  if (!presetIds.has(presetId)) throw new Error(`${context} references unknown preset ${presetId}`)
  if (themeIds.some((themeId) => !themeCatalogIds.has(themeId))) throw new Error(`${context} references an unknown theme`)
  if (componentTypes.some((type) => !businessIds.has(type)) || !businessIds.has(coverComponent)) throw new Error(`${context} references an unknown component`)
  if (effects.some((effect) => !effectIds.has(effect))) throw new Error(`${context} references an unknown effect`)

  assertSafeJson(record.document, `${context}.document`)
  const document = record.document as BuilderDocument
  const routes = document.pages?.map((page) => page.routePath)
  if (!Array.isArray(routes) || routes.some((route) => route.includes(':') && route !== '/projects/:slug')) throw new Error(`${context} has an invalid parameter route`)
  if (JSON.stringify(routes) !== JSON.stringify(REQUIRED_TEMPLATE_ROUTES)) throw new Error(`${context} must contain the exact unique route set`)
  if (!document.id.startsWith('official-source-') || !document.projectId.startsWith('official-source-')) throw new Error(`${context} requires stable source IDs`)
  if (document.templatePackageId !== 'personal-site' || document.globalSettings.defaultThemeId !== themeIds[0]) throw new Error(`${context} document package/theme identity is inconsistent`)
  validateNodeBudgets(document, context)
  const validationErrors = validateBuilderDocument(document, personalSiteComponentRegistry())
  if (validationErrors.length > 0) throw new Error(`${context} document is invalid at ${validationErrors[0]!.path}: ${validationErrors[0]!.message}`)
  const usedTypes = new Set<string>()
  const usedEffects = new Set<string>()
  for (const page of document.pages) {
    const work = [page.root]
    while (work.length > 0) {
      const node = work.pop()!
      if (businessIds.has(node.componentType)) usedTypes.add(node.componentType)
      for (const effect of node.effects) if (!usedEffects.has(effect.id)) usedEffects.add(effect.id)
      for (const children of Object.values(node.children)) work.push(...children)
    }
  }
  if (JSON.stringify([...usedTypes]) !== JSON.stringify(componentTypes)) throw new Error(`${context}.componentTypes must list used components in first-use order`)
  if (JSON.stringify([...usedEffects]) !== JSON.stringify(effects)) throw new Error(`${context}.effects must list used effects in first-use order`)
  if (!componentTypes.includes(coverComponent)) throw new Error(`${context}.cover.componentType must be used by the template`)
  return record as unknown as OfficialPersonalSiteTemplate
}

export function validateOfficialTemplateCatalog(value: unknown): OfficialPersonalSiteTemplate[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new Error('official template catalog must be an array')
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Reflect.ownKeys(descriptors).length !== value.length + 1) throw new Error('official template catalog must be a dense plain array')
  const templates: OfficialPersonalSiteTemplate[] = []
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = descriptors[String(index)]
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error('official template catalog entries must be enumerable data properties')
    templates.push(validateTemplate(descriptor.value, index))
  }
  const slugs = templates.map((template) => template.slug)
  if (new Set(slugs).size !== slugs.length) throw new Error('official template slugs must be unique')
  return templates
}

function canonicalJson(value: unknown): string {
  const sort = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(sort)
    if (entry !== null && typeof entry === 'object') return Object.fromEntries(Object.keys(entry).sort().map((key) => [key, sort((entry as Record<string, unknown>)[key])]))
    return entry
  }
  return `${JSON.stringify(sort(value), null, 2)}\n`
}

function parseManifest(): Manifest {
  const record = exactRecord(JSON.parse(manifestRaw), MANIFEST_FIELDS, 'official template manifest')
  if (record.packageId !== 'personal-site' || typeof record.packageVersion !== 'string' || !SEMVER.test(record.packageVersion)) throw new Error('official template manifest has an invalid package identity')
  if (!Array.isArray(record.templates)) throw new Error('official template manifest.templates must be an array')
  const templates = record.templates.map((entry, index) => {
    const item = exactRecord(entry, MANIFEST_ENTRY_FIELDS, `official template manifest.templates[${index}]`)
    const file = nonEmptyString(item.file, `manifest entry ${index}.file`)
    const id = nonEmptyString(item.id, `manifest entry ${index}.id`)
    const sha256 = nonEmptyString(item.sha256, `manifest entry ${index}.sha256`)
    const slug = nonEmptyString(item.slug, `manifest entry ${index}.slug`)
    if (file !== `templates/${slug}.json` || !SHA256.test(sha256)) throw new Error(`manifest entry ${index} has an invalid path or hash`)
    return { file, id, sha256, slug }
  })
  return { packageId: 'personal-site', packageVersion: record.packageVersion, templates }
}

const manifest = parseManifest()
if (manifest.templates.map((entry) => entry.slug).join('|') !== OFFICIAL_TEMPLATE_SLUGS.join('|')) throw new Error('official template manifest order is invalid')

export function loadOfficialTemplates(): OfficialPersonalSiteTemplate[] {
  const parsed = manifest.templates.map((entry) => JSON.parse(templateRawBySlug[entry.slug]!))
  return validateOfficialTemplateCatalog(parsed)
}

export function structuralFingerprint(template: OfficialPersonalSiteTemplate): string {
  const shape = (node: BuilderDocument['pages'][number]['root']): unknown => ({
    componentType: node.componentType,
    slots: Object.keys(node.children).sort().map((slot) => [slot, node.children[slot]!.map(shape)]),
  })
  return JSON.stringify(template.document.pages.map((page) => shape(page.root)))
}

async function sha256Utf8(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function verifyOfficialTemplateCatalogIntegrity(): Promise<void> {
  if (canonicalJson(JSON.parse(manifestRaw)) !== manifestRaw) throw new Error('official template manifest is not canonical JSON')
  for (const entry of manifest.templates) {
    const raw = templateRawBySlug[entry.slug]!
    if (new TextEncoder().encode(raw).byteLength > MAX_TEMPLATE_BYTES) throw new Error(`${entry.slug} exceeds template byte budget`)
    if (canonicalJson(JSON.parse(raw)) !== raw) throw new Error(`${entry.slug} is not canonical JSON`)
    if (await sha256Utf8(raw) !== entry.sha256) throw new Error(`${entry.slug} SHA-256 mismatch`)
    const template = validateTemplate(JSON.parse(raw), OFFICIAL_TEMPLATE_SLUGS.indexOf(entry.slug as never))
    if (template.id !== entry.id || template.slug !== entry.slug || template.packageVersion !== manifest.packageVersion) throw new Error(`${entry.slug} manifest identity mismatch`)
  }
}
