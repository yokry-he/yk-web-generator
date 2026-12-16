import { cloneBuilderValue } from '../../../core/commands'
import type { BuilderDocument, BuilderNode } from '../../../core/types'
import { PERSONAL_PRESETS } from './presets'

// Apply the same profile fields as personal-site's server-side clone customization.
export function previewPersonalSite(original: BuilderDocument, presetId?: string, themeId?: string): BuilderDocument {
  const document = cloneBuilderValue(original)
  if (themeId) document.globalSettings.defaultThemeId = themeId
  const profile = PERSONAL_PRESETS.find(preset => preset.id === presetId)?.content.profile
  if (!profile) return document

  const current = document.dataSources.identity
  const identity = current && typeof current === 'object' && !Array.isArray(current) ? current : {}
  document.dataSources.identity = { ...identity, role: profile.role, headline: profile.headline, summary: profile.summary }
  function apply(node: BuilderNode) {
    const values = node.componentType === 'profile-summary'
      ? { role: profile!.role, summary: profile!.summary }
      : ['editorial-hero','split-hero','scene-hero-3d','content.hero'].includes(node.componentType)
        ? { heading: profile!.headline, summary: profile!.summary } : {}
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === 'string' && Object.hasOwn(node.props, key)) node.props[key] = value
    }
    Object.values(node.children).forEach(children => children.forEach(apply))
  }
  document.pages.forEach(page => apply(page.root))
  return document
}
