import { describe, expect, it } from 'vitest'

import { personalSiteComponentRegistry } from '../components/registry'
import {
  OFFICIAL_TEMPLATE_SLUGS,
  REQUIRED_TEMPLATE_ROUTES,
  loadOfficialTemplates,
  structuralFingerprint,
  validateOfficialTemplateCatalog,
  verifyOfficialTemplateCatalogIntegrity,
} from './templates'
import { validateBuilderDocument } from '../../../core/validation'

describe('official personal-site template catalog', () => {
  it('contains six structurally distinct templates with every required page', () => {
    const templates = loadOfficialTemplates()

    expect(templates.map((template) => template.slug)).toEqual(OFFICIAL_TEMPLATE_SLUGS)
    expect(new Set(templates.map(structuralFingerprint)).size).toBe(6)
    for (const template of templates) {
      expect(template.document.pages.map((page) => page.routePath)).toEqual(REQUIRED_TEMPLATE_ROUTES)
      expect(validateBuilderDocument(template.document, personalSiteComponentRegistry())).toEqual([])
      expect(template.document.pages.every((page) => page.root.children.default.length > 0)).toBe(true)
      expect(template.componentTypes.length).toBeGreaterThanOrEqual(8)
      expect(template.recommendedThemeIds.length).toBeGreaterThan(0)
    }
  })

  it('locks canonical UTF-8 bytes and SHA-256 hashes', async () => {
    await expect(verifyOfficialTemplateCatalogIntegrity()).resolves.toBeUndefined()
  })

  it('rejects unknown keys, duplicate routes, invalid parameter routes, and unsafe content', () => {
    const base = structuredClone(loadOfficialTemplates()[0]!) as unknown as Record<string, unknown>
    expect(() => validateOfficialTemplateCatalog([{ ...base, rogue: true }])).toThrow(/unknown field rogue/)

    const duplicate = structuredClone(base) as any
    duplicate.document.pages[1].routePath = '/'
    expect(() => validateOfficialTemplateCatalog([duplicate])).toThrow(/route/i)

    const invalidParameter = structuredClone(base) as any
    invalidParameter.document.pages[3].routePath = '/projects/:slug/more/:slug'
    expect(() => validateOfficialTemplateCatalog([invalidParameter])).toThrow(/parameter route/i)

    const unsafe = structuredClone(base) as any
    unsafe.document.dataSources.bio = '<script>alert(1)</script>'
    expect(() => validateOfficialTemplateCatalog([unsafe])).toThrow(/unsafe content/i)

    const rawHtml = structuredClone(base) as any
    rawHtml.document.dataSources.bio = '<strong>Trusted-looking markup</strong>'
    expect(() => validateOfficialTemplateCatalog([rawHtml])).toThrow(/unsafe content/i)
  })

  it('does not invoke accessors and rejects sparse metadata arrays', () => {
    const accessor = structuredClone(loadOfficialTemplates()[0]!) as any
    let reads = 0
    Object.defineProperty(accessor.document.dataSources, 'trap', {
      enumerable: true,
      get() {
        reads += 1
        return 'unsafe'
      },
    })
    expect(() => validateOfficialTemplateCatalog([accessor])).toThrow(/enumerable data property/i)
    expect(reads).toBe(0)

    const sparse = structuredClone(loadOfficialTemplates()[0]!) as any
    sparse.effects = new Array(1)
    expect(() => validateOfficialTemplateCatalog([sparse])).toThrow(/dense plain array/i)
  })

  it('returns independently owned snapshots with stable source identifiers and Unicode content', () => {
    const first = loadOfficialTemplates()
    const originalName = first[0]!.name
    ;(first[0] as { name: string }).name = 'mutated'

    const second = loadOfficialTemplates()
    expect(second[0]!.name).toBe(originalName)
    expect(second.some((template) => /[\u4e00-\u9fff]/u.test(JSON.stringify(template)))).toBe(true)
    expect(second.every((template) => template.document.id.startsWith('official-source-'))).toBe(true)
  })
})
