import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { describe, expect, it } from 'vitest'

import { validateBuilderDocument } from '../../core/validation'
import { TemplatePackageProvider } from '../provider'
import { PERSONAL_THEMES } from './catalog/themes'
import {
  REQUIRED_TEMPLATE_ROUTES,
  loadOfficialTemplates,
} from './catalog/templates'
import { SEMANTIC_THEME_TOKENS } from './catalog/types'
import {
  createPersonalSitePackage,
  personalSiteCatalog,
} from './index'

const templates = loadOfficialTemplates()

for (const template of templates) {
  for (const theme of PERSONAL_THEMES) {
    it(`${template.slug} renders under ${theme.id}`, async () => {
      const packageSnapshot = createPersonalSitePackage()
      const errors = validateBuilderDocument(template.document, packageSnapshot.components)
      const componentTypes = new Set(template.componentTypes)
      for (const type of componentTypes) {
        const descriptor = packageSnapshot.editorComponents.get(type)
        expect(descriptor, `missing editor descriptor ${type}`).toBeDefined()
        const component = await descriptor!.preview()
        const html = await renderToString(createSSRApp({
          render: () => h(component, descriptor!.defaultProps),
        }))
        expect(html).toContain('data-static-fallback')
      }

      expect(errors).toEqual([])
      expect(template.document.pages.map((page) => page.routePath)).toEqual(REQUIRED_TEMPLATE_ROUTES)
      expect(SEMANTIC_THEME_TOKENS.filter((token) => theme.tokens[token].trim() === '')).toEqual([])
      expect(template.document.pages.every((page) => !page.title.includes('\u0000'))).toBe(true)
    })
  }
}

describe('personal-site package integration', () => {
  it('registers once and returns independently owned package snapshots', () => {
    const provider = new TemplatePackageProvider([createPersonalSitePackage()])
    const first = provider.require('personal-site')
    const second = provider.require('personal-site')

    expect(first).not.toBe(second)
    expect(first.components).not.toBe(second.components)
    expect(first.editorComponents).not.toBe(second.editorComponents)
    expect(first.themeIds).toEqual(PERSONAL_THEMES.map((theme) => theme.id))
    expect(() => new TemplatePackageProvider([
      createPersonalSitePackage(),
      createPersonalSitePackage(),
    ])).toThrow('Duplicate template package ID personal-site')
  })

  it('exposes six templates, eight routes/themes, three presets, and twenty business components', () => {
    expect(personalSiteCatalog.templates).toHaveLength(6)
    expect(personalSiteCatalog.pages.map((page) => page.route)).toEqual(REQUIRED_TEMPLATE_ROUTES)
    expect(personalSiteCatalog.themes).toHaveLength(8)
    expect(personalSiteCatalog.presets).toHaveLength(3)
    expect(personalSiteCatalog.businessComponentIds).toHaveLength(20)
    expect(personalSiteCatalog.templates).toEqual(templates.map((template) => ({
      id: template.id,
      slug: template.slug,
      coverAlt: template.cover.alt,
      coverComponentType: template.cover.componentType,
      pageCount: template.document.pages.length,
      recommendedThemeIds: template.recommendedThemeIds,
      componentTypes: template.componentTypes,
    })))
    expect(Object.isFrozen(personalSiteCatalog.themes)).toBe(true)
    expect(Object.isFrozen(personalSiteCatalog.themes[0]!.tokens)).toBe(true)
  })

  it('keeps canonical templates immutable and clone inputs independent for direct-use/edit flows', () => {
    const directUse = loadOfficialTemplates()
    const edit = loadOfficialTemplates()
    expect(directUse).toEqual(edit)
    expect(directUse).not.toBe(edit)
    expect(directUse[0]!.document).not.toBe(edit[0]!.document)
    expect(Object.isFrozen(directUse[0]!.document)).toBe(true)
  })
})
