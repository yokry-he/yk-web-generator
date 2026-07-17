import manifestRaw from '../../../../../../../backend/internal/personalsite/catalog/manifest.json?raw'
import creativeArchiveRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/creative-archive.json?raw'
import designEngineerPortfolioRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/design-engineer-portfolio.json?raw'
import digitalAtelierRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/digital-atelier.json?raw'
import indieCreatorRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/indie-creator.json?raw'
import openSourceBuilderRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/open-source-builder.json?raw'
import technicalVanguardRaw from '../../../../../../../backend/internal/personalsite/catalog/templates/technical-vanguard.json?raw'
import assetManifestRaw from '../../../../../../../backend/internal/personalsite/catalog/assets.json?raw'

import type { BuilderDocument, BuilderNode } from '../../../core/types'
import type { ComponentPropertySchema } from '../../../core/registry'
import { validateBuilderDocument } from '../../../core/validation'
import { PERSONAL_PRESETS } from './presets'
import { PERSONAL_THEMES } from './themes'
import { PERSONAL_EFFECT_IDS } from '../effects/registry'
import {
  PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
  personalSiteComponentRegistry,
} from '../components/registry'
import { loadPackageAssets } from './assets'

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
  assetsFile: 'assets.json'
  assetsSha256: string
  packageId: 'personal-site'
  packageVersion: string
  templates: ManifestEntry[]
}

const TEMPLATE_FIELDS = [
  'componentTypes', 'cover', 'defaultPresetId', 'description', 'document', 'effects',
  'id', 'name', 'packageId', 'packageVersion', 'recommendedThemeIds', 'slug', 'templateVersion',
] as const
const COVER_FIELDS = ['alt', 'componentType', 'kind'] as const
const MANIFEST_FIELDS = ['assetsFile', 'assetsSha256', 'packageId', 'packageVersion', 'templates'] as const
const MANIFEST_ENTRY_FIELDS = ['file', 'id', 'sha256', 'slug'] as const
const MAX_TEMPLATE_BYTES = 128 * 1024
const MAX_TEMPLATE_NODES = 128
const MAX_TEMPLATE_DEPTH = 16
const ALLOWED_RESPONSIVE_KEYS = new Set(['columns', 'gap'])
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const SHA256 = /^[a-f0-9]{64}$/
const SAFE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const UNSAFE_TEXT = /<\/?[a-z][^>]*>|javascript\s*:|data\s*:\s*text\/html/i
const PACKAGE_ASSETS = loadPackageAssets()
const PACKAGE_ASSET_IDS = new Set(PACKAGE_ASSETS.map((asset) => asset.id))
const PACKAGE_ASSET_ID_BY_PATH = new Map(PACKAGE_ASSETS.map((asset) => [asset.path, asset.id]))
const PERSONAL_COMPONENT_REGISTRY = personalSiteComponentRegistry()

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

function cloneOwnedJson(value: unknown, context: string): unknown {
  let entries = 0
  const active = new WeakSet<object>()
  const clone = (current: unknown, depth: number, path: string): unknown => {
    entries += 1
    if (entries > 20_000 || depth > 64) throw new Error(`${context} exceeds safe JSON budget`)
    if (typeof current === 'string') {
      if (UNSAFE_TEXT.test(current)) throw new Error(`${path} contains unsafe content`)
      if (current.startsWith('/personal-site/') && !PACKAGE_ASSET_ID_BY_PATH.has(current)) throw new Error(`${path} package asset reference is unavailable in the asset manifest`)
      return current
    }
    if (current === null || typeof current === 'boolean') return current
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new Error(`${path} contains a non-finite number`)
      return current
    }
    if (typeof current !== 'object') throw new Error(`${path} contains non-JSON content`)
    if (active.has(current)) throw new Error(`${path} contains a cycle`)
    let prototype: object | null
    let descriptors: PropertyDescriptorMap
    try {
      prototype = Object.getPrototypeOf(current)
      descriptors = Object.getOwnPropertyDescriptors(current)
    } catch {
      throw new Error(`${path} cannot be inspected safely`)
    }
    active.add(current)
    try {
      if (Array.isArray(current)) {
        if (prototype !== Array.prototype) throw new Error(`${path} contains a non-plain array`)
        const lengthDescriptor = descriptors.length
        if (lengthDescriptor === undefined || !Object.hasOwn(lengthDescriptor, 'value') || !Number.isSafeInteger(lengthDescriptor.value)) throw new Error(`${path} has an invalid array length`)
        const length = lengthDescriptor.value as number
        if (Reflect.ownKeys(descriptors).length !== length + 1) throw new Error(`${path} contains a non-dense array`)
        const output: unknown[] = []
        for (let index = 0; index < length; index += 1) {
          const descriptor = descriptors[String(index)]
          if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error(`${path}[${index}] is not an enumerable data property`)
          output.push(clone(descriptor.value, depth + 1, `${path}[${index}]`))
        }
        return output
      }
      if (prototype !== Object.prototype && prototype !== null) throw new Error(`${path} contains a non-plain object`)
      const output: Record<string, unknown> = Object.create(null)
      for (const key of Reflect.ownKeys(descriptors)) {
        if (typeof key !== 'string') throw new Error(`${path} contains a symbol key`)
        const descriptor = descriptors[key]
        if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error(`${path}.${key} is not an enumerable data property`)
        Object.defineProperty(output, key, { enumerable: true, configurable: true, writable: true, value: clone(descriptor.value, depth + 1, `${path}.${key}`) })
      }
      return output
    } finally {
      active.delete(current)
    }
  }
  return clone(value, 0, context)
}

function deepFreezeOwned<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) deepFreezeOwned(child)
  return Object.freeze(value)
}

function validateNodeBudgets(document: BuilderDocument, context: string): void {
  let count = 0
  const work = document.pages.slice().reverse().map((page) => ({ node: page.root, depth: 1 }))
  while (work.length > 0) {
    const { node, depth } = work.pop()!
    count += 1
    if (count > MAX_TEMPLATE_NODES) throw new Error(`${context} exceeds node budget`)
    if (depth > MAX_TEMPLATE_DEPTH) throw new Error(`${context} exceeds node depth budget`)
    if (Object.keys(node.styles).length !== 0) throw new Error(`${context} contains arbitrary CSS styles`)
    for (const key of Object.keys(node.responsive)) if (!ALLOWED_RESPONSIVE_KEYS.has(key)) throw new Error(`${context} contains unsupported responsive property ${key}`)
    const slots = Object.keys(node.children).sort().reverse()
    for (const slot of slots) {
      const children = node.children[slot]!
      for (let index = children.length - 1; index >= 0; index -= 1) work.push({ node: children[index]!, depth: depth + 1 })
    }
  }
}

function rejectAssetPathOutsideSchema(value: unknown, context: string): void {
  if (typeof value === 'string') {
    if (value.startsWith('/personal-site/')) throw new Error(`${context} contains a package asset path outside an asset schema`)
    return
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) rejectAssetPathOutsideSchema(value[index], `${context}[${index}]`)
    return
  }
  if (value === null || typeof value !== 'object') return
  for (const key of Object.keys(value).sort()) rejectAssetPathOutsideSchema((value as Record<string, unknown>)[key], `${context}.${key}`)
}

function collectSchemaAssetValue(value: unknown, schema: ComponentPropertySchema, output: string[], seen: Set<string>, context: string): void {
  if (schema.kind === 'asset') {
    if (value === '') return
    if (typeof value !== 'string') throw new Error(`${context} asset value must be a manifest path`)
    if (/^(?:https?:)?\/\//i.test(value)) throw new Error(`${context} cannot reference a remote package asset`)
    const id = PACKAGE_ASSET_ID_BY_PATH.get(value)
    if (id === undefined) throw new Error(`${context} asset value is unavailable in the asset manifest`)
    if (!seen.has(id)) {
      seen.add(id)
      output.push(id)
    }
    return
  }
  if (schema.kind === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return
    for (const key of Object.keys(value).sort()) {
      const field = schema.fields[key]
      if (field === undefined) rejectAssetPathOutsideSchema((value as Record<string, unknown>)[key], `${context}.${key}`)
      else collectSchemaAssetValue((value as Record<string, unknown>)[key], field, output, seen, `${context}.${key}`)
    }
    return
  }
  if (schema.kind === 'list') {
    if (!Array.isArray(value)) return
    for (let index = 0; index < value.length; index += 1) collectSchemaAssetValue(value[index], schema.item, output, seen, `${context}[${index}]`)
    return
  }
  rejectAssetPathOutsideSchema(value, context)
}

function collectDocumentAssetIds(document: BuilderDocument): string[] {
  const output: string[] = []
  const seen = new Set<string>()
  rejectAssetPathOutsideSchema(document.dataSources, 'document.dataSources')
  rejectAssetPathOutsideSchema(document.globalSettings, 'document.globalSettings')
  for (const page of document.pages) {
    rejectAssetPathOutsideSchema({ id: page.id, key: page.key, routePath: page.routePath, seo: page.seo, title: page.title }, `page ${page.id}`)
    const work = [page.root]
    while (work.length > 0) {
      const node = work.pop()!
      const descriptor = PERSONAL_COMPONENT_REGISTRY.get(node.componentType, node.componentVersion)
      if (descriptor === undefined) throw new Error(`node ${node.id} has no component schema`)
      for (const key of Object.keys(node.props).sort()) {
        const schema = descriptor.propertySchemas[key]
        if (schema === undefined) rejectAssetPathOutsideSchema(node.props[key], `node ${node.id}.props.${key}`)
        else collectSchemaAssetValue(node.props[key], schema, output, seen, `node ${node.id}.props.${key}`)
      }
      rejectAssetPathOutsideSchema({ bindings: node.bindings, editor: node.editor, effects: node.effects, responsive: node.responsive, styles: node.styles }, `node ${node.id}`)
      const slots = Object.keys(node.children).sort().reverse()
      for (const slot of slots) for (let index = node.children[slot]!.length - 1; index >= 0; index -= 1) work.push(node.children[slot]![index]!)
    }
  }
  return output
}

export interface DocumentUsage {
  components: string[]
  effects: string[]
  pages: Array<{ route: string; components: string[]; effects: string[] }>
}

/** Canonical preorder is page order, lexical slot order, then child array order. */
export function collectDocumentUsage(document: BuilderDocument): DocumentUsage {
  const business = new Set<string>(PERSONAL_SITE_BUSINESS_COMPONENT_IDS)
  const components: string[] = []
  const effects: string[] = []
  const componentSeen = new Set<string>()
  const effectSeen = new Set<string>()
  const pages: DocumentUsage['pages'] = []
  for (const page of document.pages) {
    const pageComponents: string[] = []
    const pageEffects: string[] = []
    const work: BuilderNode[] = [page.root]
    while (work.length > 0) {
      const node = work.pop()!
      if (business.has(node.componentType)) {
        pageComponents.push(node.componentType)
        if (!componentSeen.has(node.componentType)) {
          componentSeen.add(node.componentType)
          components.push(node.componentType)
        }
      }
      const nodeEffects = new Set<string>()
      for (const effect of node.effects) {
        if (nodeEffects.has(effect.id)) throw new Error(`node ${node.id} has duplicate effect ${effect.id}`)
        nodeEffects.add(effect.id)
        pageEffects.push(effect.id)
        if (!effectSeen.has(effect.id)) {
          effectSeen.add(effect.id)
          effects.push(effect.id)
        }
      }
      const slots = Object.keys(node.children).sort().reverse()
      for (const slot of slots) {
        const children = node.children[slot]!
        for (let index = children.length - 1; index >= 0; index -= 1) work.push(children[index]!)
      }
    }
    pages.push({ route: page.routePath, components: pageComponents, effects: pageEffects })
  }
  return { components, effects, pages }
}

function validateStructuralIdentities(document: BuilderDocument, context: string): void {
  const seen = new Set<string>()
  const add = (id: string) => {
    if (!SAFE_ID.test(id) || id.length > 128 || seen.has(id)) throw new Error(`${context} structural IDs must be format-valid and globally unique`)
    seen.add(id)
  }
  add(document.id)
  add(document.projectId)
  for (const page of document.pages) {
    add(page.id)
    const work = [page.root]
    while (work.length > 0) {
      const node = work.pop()!
      add(node.id)
      const slots = Object.keys(node.children).sort().reverse()
      for (const slot of slots) {
        const children = node.children[slot]!
        for (let index = children.length - 1; index >= 0; index -= 1) work.push(children[index]!)
      }
    }
  }
}

const ROUTE_COMPONENT_REQUIREMENTS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  '/': [['editorial-hero', 'split-hero', 'scene-hero-3d'], ['profile-summary'], ['project-list', 'bento-project-grid', 'project-wall-3d', 'horizontal-case-gallery']],
  '/resume': [['resume-timeline', 'interactive-career-timeline'], ['skill-matrix', 'skill-constellation']],
  '/projects': [['project-list', 'bento-project-grid', 'project-wall-3d', 'horizontal-case-gallery']],
  '/projects/:slug': [['case-study']],
  '/gallery': [['media-gallery', 'fluid-photo-gallery', 'horizontal-case-gallery']],
  '/notes': [['note-list']],
  '/about': [['profile-summary'], ['skill-matrix', 'skill-constellation', 'resume-timeline', 'interactive-career-timeline']],
  '/contact': [['contact-panel']],
}

function validateRouteSemantics(usage: DocumentUsage, context: string): void {
  for (const page of usage.pages) {
    if (page.components.length === 0) throw new Error(`${context} route ${page.route} requires main content`)
    for (const group of ROUTE_COMPONENT_REQUIREMENTS[page.route] ?? []) {
      if (!page.components.some((component) => group.includes(component))) throw new Error(`${context} route ${page.route} is missing semantic content ${group.join('|')}`)
    }
  }
  for (const route of ['/', '/resume', '/about']) {
    const minimum = route === '/' ? 3 : 2
    if (usage.pages.find((page) => page.route === route)!.components.length < minimum) throw new Error(`${context} route ${route} requires at least ${minimum} content components`)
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
  if (!SAFE_ID.test(id) || id.length > 128 || !SAFE_ID.test(slug) || slug.length > 128) throw new Error(`${context} contains an invalid stable ID`)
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

  const document = record.document as BuilderDocument
  const routes = document.pages?.map((page) => page.routePath)
  if (!Array.isArray(routes) || routes.some((route) => route.includes(':') && route !== '/projects/:slug')) throw new Error(`${context} has an invalid parameter route`)
  if (JSON.stringify(routes) !== JSON.stringify(REQUIRED_TEMPLATE_ROUTES)) throw new Error(`${context} must contain the exact unique route set`)
  if (document.templatePackageId !== 'personal-site' || document.globalSettings.defaultThemeId !== themeIds[0]) throw new Error(`${context} document package/theme identity is inconsistent`)
  const validationErrors = validateBuilderDocument(document, personalSiteComponentRegistry())
  if (validationErrors.length > 0) throw new Error(`${context} document is invalid at ${validationErrors[0]!.path}: ${validationErrors[0]!.message}`)
  validateStructuralIdentities(document, context)
  validateNodeBudgets(document, context)
  const usage = collectDocumentUsage(document)
  const assetIds = collectDocumentAssetIds(document)
  if (document.assetIds.some((id) => !PACKAGE_ASSET_IDS.has(id))) throw new Error(`${context}.document.assetIds references an unknown package asset`)
  if (JSON.stringify(document.assetIds) !== JSON.stringify(assetIds)) throw new Error(`${context}.document.assetIds must match referenced package assets in canonical first-use order`)
  validateRouteSemantics(usage, context)
  if (JSON.stringify(usage.components) !== JSON.stringify(componentTypes)) throw new Error(`${context}.componentTypes must list used components in canonical first-use order`)
  if (JSON.stringify(usage.effects) !== JSON.stringify(effects)) throw new Error(`${context}.effects must list used effects in canonical first-use order`)
  if (!componentTypes.includes(coverComponent)) throw new Error(`${context}.cover.componentType must be used by the template`)
  return record as unknown as OfficialPersonalSiteTemplate
}

export function validateOfficialTemplateCatalog(value: unknown): OfficialPersonalSiteTemplate[] {
  const owned = cloneOwnedJson(value, 'official template catalog')
  if (!Array.isArray(owned)) throw new Error('official template catalog must be an array')
  const descriptors = Object.getOwnPropertyDescriptors(owned)
  if (Reflect.ownKeys(descriptors).length !== owned.length + 1) throw new Error('official template catalog must be a dense plain array')
  const templates: OfficialPersonalSiteTemplate[] = []
  for (let index = 0; index < owned.length; index += 1) {
    const descriptor = descriptors[String(index)]
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new Error('official template catalog entries must be enumerable data properties')
    templates.push(validateTemplate(descriptor.value, index))
  }
  const slugs = templates.map((template) => template.slug)
  if (new Set(slugs).size !== slugs.length) throw new Error('official template slugs must be unique')
  const ids = templates.map((template) => template.id)
  if (new Set(ids).size !== ids.length) throw new Error('official template IDs must be unique')
  return deepFreezeOwned(templates)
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
  if (record.assetsFile !== 'assets.json' || typeof record.assetsSha256 !== 'string' || !SHA256.test(record.assetsSha256)) throw new Error('official template manifest has an invalid asset manifest reference')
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
  return { assetsFile: 'assets.json', assetsSha256: record.assetsSha256, packageId: 'personal-site', packageVersion: record.packageVersion, templates }
}

const manifest = parseManifest()
if (manifest.templates.map((entry) => entry.slug).join('|') !== OFFICIAL_TEMPLATE_SLUGS.join('|')) throw new Error('official template manifest order is invalid')

export function loadOfficialTemplates(): OfficialPersonalSiteTemplate[] {
  if (canonicalJson(JSON.parse(manifestRaw)) !== manifestRaw) throw new Error('official template manifest is not canonical JSON')
  if (canonicalJson(JSON.parse(assetManifestRaw)) !== assetManifestRaw) throw new Error('package asset manifest is not canonical JSON')
  const parsed = manifest.templates.map((entry) => {
    const raw = templateRawBySlug[entry.slug]!
    if (canonicalJson(JSON.parse(raw)) !== raw) throw new Error(`${entry.slug} is not canonical JSON`)
    return JSON.parse(raw)
  })
  return validateOfficialTemplateCatalog(parsed)
}

/** Checks only the internally bundled, canonical snapshots; callers cannot substitute descriptors. */
export function findUnknownTemplateAssetReferences(): string[] {
  for (const template of loadOfficialTemplates()) collectDocumentAssetIds(template.document)
  return []
}

export function structuralFingerprint(template: OfficialPersonalSiteTemplate): string {
  const shape = (node: BuilderDocument['pages'][number]['root']): unknown => ({
    componentType: node.componentType,
    slots: Object.keys(node.children).sort().map((slot) => [slot, node.children[slot]!.map(shape)]),
  })
  return JSON.stringify(template.document.pages.map((page) => shape(page.root)))
}

export function compositionFingerprint(template: OfficialPersonalSiteTemplate): string {
  return JSON.stringify(collectDocumentUsage(template.document).pages.map((page) => [page.route, page.components]))
}

async function sha256Utf8(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function verifyOfficialTemplateCatalogIntegrity(): Promise<void> {
  if (canonicalJson(JSON.parse(manifestRaw)) !== manifestRaw) throw new Error('official template manifest is not canonical JSON')
  if (canonicalJson(JSON.parse(assetManifestRaw)) !== assetManifestRaw) throw new Error('package asset manifest is not canonical JSON')
  if (await sha256Utf8(assetManifestRaw) !== manifest.assetsSha256) throw new Error('package asset manifest SHA-256 mismatch')
  for (const entry of manifest.templates) {
    const raw = templateRawBySlug[entry.slug]!
    if (new TextEncoder().encode(raw).byteLength > MAX_TEMPLATE_BYTES) throw new Error(`${entry.slug} exceeds template byte budget`)
    if (canonicalJson(JSON.parse(raw)) !== raw) throw new Error(`${entry.slug} is not canonical JSON`)
    if (await sha256Utf8(raw) !== entry.sha256) throw new Error(`${entry.slug} SHA-256 mismatch`)
    const template = validateTemplate(JSON.parse(raw), OFFICIAL_TEMPLATE_SLUGS.indexOf(entry.slug as never))
    if (template.id !== entry.id || template.slug !== entry.slug || template.packageVersion !== manifest.packageVersion) throw new Error(`${entry.slug} manifest identity mismatch`)
  }
}
