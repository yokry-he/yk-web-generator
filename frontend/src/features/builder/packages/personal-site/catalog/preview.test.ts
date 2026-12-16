import { expect, it } from 'vitest'
import { loadOfficialTemplates } from './templates'
import { previewPersonalSite } from './preview'
import { PERSONAL_PRESETS } from './presets'
import { findBuilderNode } from '../../../core/commands'

it('previews the chosen theme and profile without changing the source template', () => {
  const template = loadOfficialTemplates().find(item => item.slug === 'design-engineer-portfolio')!
  const before = JSON.stringify(template.document)
  const preset = PERSONAL_PRESETS.find(item => item.id === 'indie-maker')!
  const document = previewPersonalSite(template.document, preset.id, 'lavender-glass')
  expect(document.globalSettings.defaultThemeId).toBe('lavender-glass')
  expect(document.dataSources.identity).toMatchObject(preset.content.profile)
  const root = document.pages[0].root
  const container = root.children.default[0].children.default[0]
  const hero = container.children.default.find(node => node.componentType === 'split-hero')!
  expect(findBuilderNode(document,hero.id)?.props.heading).toBe(preset.content.profile.headline)
  expect(JSON.stringify(template.document)).toBe(before)
})
