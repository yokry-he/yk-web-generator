import type { TemplateSummary } from '../../../api/types'
import generatedOfficialCatalog from './officialTemplates.generated.json'
import { PERSONAL_PRESETS } from './presets'
import { safeDeepFreezeCatalogValue } from './safeValue'
import { PERSONAL_THEMES } from './themes'

export interface OfficialTemplateViewMetadata {
  id: string
  slug: string
  name: string
  description: string
  packageId: 'personal-site'
  packageVersion: string
  templateVersion: number
  audience: string
  cover: { alt: string; componentType: string }
  pages: ReadonlyArray<{ key: string; route: string; title: string }>
  defaultPreset: { id: string; name: string }
  recommendedThemes: ReadonlyArray<{ id: string; name: string }>
  componentTypes: readonly string[]
  effects: readonly string[]
}

interface GeneratedOfficialTemplateMetadata {
  id: string
  slug: string
  name: string
  description: string
  packageId: 'personal-site'
  packageVersion: string
  templateVersion: number
  defaultPresetId: keyof typeof audienceByPreset
  recommendedThemeIds: string[]
  cover: { alt: string; componentType: string }
  pages: Array<{ key: string; route: string; title: string }>
  componentTypes: string[]
  effects: string[]
}

interface CanonicalOfficialTemplateMetadata extends Omit<GeneratedOfficialTemplateMetadata, 'pages'> {
  document: {
    pages: Array<{ key: string; routePath: string; title: string }>
  }
}

const audienceByPreset = Object.freeze({
  'technical-leader': '技术负责人、架构师与开源维护者',
  'indie-maker': '独立开发者、产品创作者与数字工作室',
  'design-engineer': '设计工程师、交互设计师与视觉创作者',
} as const)
const presetNameById = new Map(PERSONAL_PRESETS.map((preset) => [preset.id, preset.name]))
const themeNameById = new Map<string, string>(
  PERSONAL_THEMES.map((theme) => [theme.id, theme.name]),
)

/**
 * Projects immutable view-only fields from one validated canonical template.
 * Template identity, composition, routes, and recommendations stay owned by
 * the manifest-backed JSON snapshots; this module adds only catalog labels.
 */
export function buildOfficialTemplateViewMetadata(
  template: GeneratedOfficialTemplateMetadata | CanonicalOfficialTemplateMetadata,
): OfficialTemplateViewMetadata {
  const presetName = presetNameById.get(template.defaultPresetId)
  if (presetName === undefined) throw new Error(`Unknown personal-site preset ${template.defaultPresetId}`)
  const pages = 'document' in template
    ? template.document.pages.map((page) => ({
        key: page.key,
        route: page.routePath,
        title: page.title,
      }))
    : template.pages.map((page) => ({ ...page }))
  return {
    id: template.id,
    slug: template.slug,
    name: template.name,
    description: template.description,
    packageId: template.packageId,
    packageVersion: template.packageVersion,
    templateVersion: template.templateVersion,
    audience: audienceByPreset[template.defaultPresetId],
    cover: {
      alt: template.cover.alt,
      componentType: template.cover.componentType,
    },
    pages,
    defaultPreset: { id: template.defaultPresetId, name: presetName },
    recommendedThemes: template.recommendedThemeIds.map((id) => {
      const name = themeNameById.get(id)
      if (name === undefined) throw new Error(`Unknown personal-site theme ${id}`)
      return { id, name }
    }),
    componentTypes: [...template.componentTypes],
    effects: [...template.effects],
  }
}

export const PERSONAL_OFFICIAL_TEMPLATE_METADATA: readonly OfficialTemplateViewMetadata[] =
  safeDeepFreezeCatalogValue(
    (generatedOfficialCatalog.templates as GeneratedOfficialTemplateMetadata[])
      .map(buildOfficialTemplateViewMetadata),
  )

export const PERSONAL_PACKAGE_ASSET_METADATA = safeDeepFreezeCatalogValue(
  generatedOfficialCatalog.assets,
)

const byId = new Map(PERSONAL_OFFICIAL_TEMPLATE_METADATA.map((entry) => [entry.id, entry]))

export function getOfficialTemplateViewMetadata(id: string): OfficialTemplateViewMetadata | undefined {
  return byId.get(id)
}

/** Enriches only an API record whose complete trusted identity matches the immutable manifest. */
export function getTrustedOfficialTemplateViewMetadata(
  template: TemplateSummary,
): OfficialTemplateViewMetadata | undefined {
  const metadata = byId.get(template.id)
  if (metadata === undefined ||
    template.templatePackageId !== metadata.packageId ||
    template.templatePackageVersion !== metadata.packageVersion ||
    template.kind !== 'official' ||
    template.status !== 'published' ||
    template.ownerId !== undefined ||
    template.slug !== metadata.slug ||
    template.name !== metadata.name ||
    template.description !== metadata.description ||
    template.currentVersionNumber !== metadata.templateVersion) return undefined
  return metadata
}
