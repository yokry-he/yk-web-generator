import type { TemplateSummary } from '../../../api/types'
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

const audienceByPreset = Object.freeze({
  'technical-leader': '技术负责人、架构师与开源维护者',
  'indie-maker': '独立开发者、产品创作者与数字工作室',
  'design-engineer': '设计工程师、交互设计师与视觉创作者',
} as const)
const presetNameById = new Map(PERSONAL_PRESETS.map((preset) => [preset.id, preset.name]))
const themeNameById = new Map(PERSONAL_THEMES.map((theme) => [theme.id, theme.name]))
const canonicalPages = [
  ['home', '/', 'Home'], ['resume', '/resume', 'Resume'], ['projects', '/projects', 'Projects'],
  ['project-detail', '/projects/:slug', 'Project detail'], ['gallery', '/gallery', 'Gallery'],
  ['notes', '/notes', 'Notes'], ['about', '/about', 'About'], ['contact', '/contact', 'Contact'],
] as const
const entries = [
  {
    id: 'official-template-01-technical-vanguard', slug: 'technical-vanguard', name: 'Technical Vanguard',
    description: 'A systems-led portfolio for technical leaders.', defaultPresetId: 'technical-leader',
    recommendedThemeIds: ['dark-terminal', 'editorial-minimal'],
    cover: { alt: 'Technical Vanguard template composition preview', componentType: 'editorial-hero' },
    componentTypes: ['editorial-hero', 'profile-summary', 'project-list', 'resume-timeline', 'skill-matrix', 'bento-project-grid', 'case-study', 'media-gallery', 'note-list', 'skill-constellation', 'contact-panel'],
    effects: ['kinetic-heading', 'scroll-reveal', 'depth-tilt', 'spotlight-surface', 'image-distortion', 'magnetic-pointer'],
  },
  {
    id: 'official-template-02-open-source-builder', slug: 'open-source-builder', name: 'Open Source Builder',
    description: 'A transparent practice centered on shipped work and contribution.', defaultPresetId: 'technical-leader',
    recommendedThemeIds: ['citrus-grid', 'mist-blue-porcelain'],
    cover: { alt: 'Open Source Builder template composition preview', componentType: 'split-hero' },
    componentTypes: ['split-hero', 'profile-summary', 'project-list', 'interactive-career-timeline', 'skill-matrix', 'contribution-heatmap', 'case-study', 'horizontal-case-gallery', 'note-list', 'contact-panel'],
    effects: ['scroll-reveal', 'depth-tilt', 'spotlight-surface', 'magnetic-pointer'],
  },
  {
    id: 'official-template-03-indie-creator', slug: 'indie-creator', name: 'Indie Creator',
    description: 'A direct, energetic home for independently built products.', defaultPresetId: 'indie-maker',
    recommendedThemeIds: ['citrus-grid', 'digital-studio'],
    cover: { alt: 'Indie Creator template composition preview', componentType: 'editorial-hero' },
    componentTypes: ['editorial-hero', 'profile-summary', 'bento-project-grid', 'interactive-career-timeline', 'skill-constellation', 'project-list', 'case-study', 'fluid-photo-gallery', 'note-list', 'contact-panel'],
    effects: ['kinetic-heading', 'scroll-reveal', 'spotlight-surface', 'magnetic-pointer', 'depth-tilt', 'image-distortion'],
  },
  {
    id: 'official-template-04-digital-atelier', slug: 'digital-atelier', name: 'Digital Atelier',
    description: 'An editorial studio journal for experiments and commissions.', defaultPresetId: 'design-engineer',
    recommendedThemeIds: ['editorial-minimal', 'lavender-glass'],
    cover: { alt: 'Digital Atelier template composition preview', componentType: 'scene-hero-3d' },
    componentTypes: ['scene-hero-3d', 'profile-summary', 'horizontal-case-gallery', 'resume-timeline', 'skill-constellation', 'bento-project-grid', 'case-study', 'fluid-photo-gallery', 'media-gallery', 'note-list', 'interactive-career-timeline', 'contact-panel'],
    effects: ['particle-field', 'scroll-reveal', 'magnetic-pointer', 'spotlight-surface', 'image-distortion'],
  },
  {
    id: 'official-template-05-design-engineer-portfolio', slug: 'design-engineer-portfolio', name: 'Design Engineer Portfolio',
    description: 'A precise case-study portfolio connecting systems and implementation.', defaultPresetId: 'design-engineer',
    recommendedThemeIds: ['mist-blue-porcelain', 'editorial-minimal'],
    cover: { alt: 'Design Engineer Portfolio template composition preview', componentType: 'split-hero' },
    componentTypes: ['split-hero', 'profile-summary', 'bento-project-grid', 'interactive-career-timeline', 'skill-matrix', 'project-wall-3d', 'project-list', 'case-study', 'media-gallery', 'note-list', 'contact-panel'],
    effects: ['scroll-reveal', 'spotlight-surface', 'project-orbit', 'depth-tilt', 'image-distortion', 'magnetic-pointer'],
  },
  {
    id: 'official-template-06-creative-archive', slug: 'creative-archive', name: 'Creative Archive',
    description: 'A layered archive of process, practice, and selected outcomes.', defaultPresetId: 'indie-maker',
    recommendedThemeIds: ['creative-gallery', 'botanical-calm'],
    cover: { alt: 'Creative Archive template composition preview', componentType: 'scene-hero-3d' },
    componentTypes: ['scene-hero-3d', 'profile-summary', 'project-wall-3d', 'resume-timeline', 'skill-constellation', 'horizontal-case-gallery', 'case-study', 'fluid-photo-gallery', 'note-list', 'skill-matrix', 'contact-panel'],
    effects: ['particle-field', 'scroll-reveal', 'project-orbit', 'magnetic-pointer', 'image-distortion', 'spotlight-surface'],
  },
] as const

export const PERSONAL_OFFICIAL_TEMPLATE_METADATA: readonly OfficialTemplateViewMetadata[] = safeDeepFreezeCatalogValue(
  entries.map((template) => ({
    id: template.id, slug: template.slug, name: template.name, description: template.description,
    packageId: 'personal-site', packageVersion: '1.0.0', templateVersion: 1,
    audience: audienceByPreset[template.defaultPresetId], cover: { ...template.cover },
    pages: canonicalPages.map(([key, route, title]) => ({ key, route, title })),
    defaultPreset: {
      id: template.defaultPresetId,
      name: presetNameById.get(template.defaultPresetId)!,
    },
    recommendedThemes: template.recommendedThemeIds.map((id) => ({
      id,
      name: themeNameById.get(id)!,
    })),
    componentTypes: [...template.componentTypes],
    effects: [...template.effects],
  })),
)

export const PERSONAL_PACKAGE_ASSET_METADATA = Object.freeze([
  { id: 'gallery-map', path: '/personal-site/v1/assets/gallery-map.svg', kind: 'image' },
  { id: 'gallery-prototype', path: '/personal-site/v1/assets/gallery-prototype.svg', kind: 'image' },
  { id: 'hero-editorial', path: '/personal-site/v1/assets/hero-editorial.svg', kind: 'image' },
  { id: 'hero-scene', path: '/personal-site/v1/assets/hero-scene.svg', kind: 'image' },
  { id: 'hero-split', path: '/personal-site/v1/assets/hero-split.svg', kind: 'image' },
  { id: 'profile-portrait', path: '/personal-site/v1/assets/profile-portrait.svg', kind: 'image' },
  { id: 'project-atlas', path: '/personal-site/v1/assets/project-atlas.svg', kind: 'image' },
  { id: 'project-signal', path: '/personal-site/v1/assets/project-signal.svg', kind: 'image' },
] as const)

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
    template.kind !== 'official' ||
    template.status !== 'published' ||
    template.ownerId !== undefined ||
    template.slug !== metadata.slug ||
    template.name !== metadata.name ||
    template.description !== metadata.description ||
    template.currentVersionNumber !== metadata.templateVersion) return undefined
  return metadata
}
