import { PERSONAL_PAGES } from './pages'

export interface OfficialTemplateViewMetadata {
  id: string
  slug: string
  coverAlt: string
  coverComponentType: string
  pageCount: number
  recommendedThemeIds: readonly string[]
  componentTypes: readonly string[]
}

const entries = [
  ['official-template-01-technical-vanguard', 'technical-vanguard', 'Technical Vanguard template composition preview', 'editorial-hero', ['dark-terminal', 'editorial-minimal'], ['editorial-hero', 'profile-summary', 'project-list', 'resume-timeline', 'skill-matrix', 'bento-project-grid', 'case-study', 'media-gallery', 'note-list', 'skill-constellation', 'contact-panel']],
  ['official-template-02-open-source-builder', 'open-source-builder', 'Open Source Builder template composition preview', 'split-hero', ['citrus-grid', 'mist-blue-porcelain'], ['split-hero', 'profile-summary', 'project-list', 'interactive-career-timeline', 'skill-matrix', 'contribution-heatmap', 'case-study', 'horizontal-case-gallery', 'note-list', 'contact-panel']],
  ['official-template-03-indie-creator', 'indie-creator', 'Indie Creator template composition preview', 'editorial-hero', ['citrus-grid', 'digital-studio'], ['editorial-hero', 'profile-summary', 'bento-project-grid', 'interactive-career-timeline', 'skill-constellation', 'project-list', 'case-study', 'fluid-photo-gallery', 'note-list', 'contact-panel']],
  ['official-template-04-digital-atelier', 'digital-atelier', 'Digital Atelier template composition preview', 'scene-hero-3d', ['editorial-minimal', 'lavender-glass'], ['scene-hero-3d', 'profile-summary', 'horizontal-case-gallery', 'resume-timeline', 'skill-constellation', 'bento-project-grid', 'case-study', 'fluid-photo-gallery', 'media-gallery', 'note-list', 'interactive-career-timeline', 'contact-panel']],
  ['official-template-05-design-engineer-portfolio', 'design-engineer-portfolio', 'Design Engineer Portfolio template composition preview', 'split-hero', ['mist-blue-porcelain', 'editorial-minimal'], ['split-hero', 'profile-summary', 'bento-project-grid', 'interactive-career-timeline', 'skill-matrix', 'project-wall-3d', 'project-list', 'case-study', 'media-gallery', 'note-list', 'contact-panel']],
  ['official-template-06-creative-archive', 'creative-archive', 'Creative Archive template composition preview', 'scene-hero-3d', ['creative-gallery', 'botanical-calm'], ['scene-hero-3d', 'profile-summary', 'project-wall-3d', 'resume-timeline', 'skill-constellation', 'horizontal-case-gallery', 'case-study', 'fluid-photo-gallery', 'note-list', 'skill-matrix', 'contact-panel']],
] as const

export const PERSONAL_OFFICIAL_TEMPLATE_METADATA: readonly OfficialTemplateViewMetadata[] = Object.freeze(
  entries.map(([id, slug, coverAlt, coverComponentType, recommendedThemeIds, componentTypes]) => Object.freeze({
    id,
    slug,
    coverAlt,
    coverComponentType,
    pageCount: PERSONAL_PAGES.length,
    recommendedThemeIds: Object.freeze([...recommendedThemeIds]),
    componentTypes: Object.freeze([...componentTypes]),
  })),
)

const byId = new Map(PERSONAL_OFFICIAL_TEMPLATE_METADATA.map((entry) => [entry.id, entry]))

export function getOfficialTemplateViewMetadata(id: string): OfficialTemplateViewMetadata | undefined {
  return byId.get(id)
}
