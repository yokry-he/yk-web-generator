import { describe, expect, it } from 'vitest'

import { personalSiteComponentRegistry } from '../components/registry'
import {
  OFFICIAL_TEMPLATE_SLUGS,
  REQUIRED_TEMPLATE_ROUTES,
  collectDocumentUsage,
  compositionFingerprint,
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
    expect(new Set(templates.map(compositionFingerprint)).size).toBe(6)
    for (const template of templates) {
      expect(template.document.pages.map((page) => page.routePath)).toEqual(REQUIRED_TEMPLATE_ROUTES)
      expect(validateBuilderDocument(template.document, personalSiteComponentRegistry())).toEqual([])
      expect(template.document.pages.every((page) => page.root.children.default.length > 0)).toBe(true)
      expect(template.componentTypes.length).toBeGreaterThanOrEqual(8)
      expect(template.recommendedThemeIds.length).toBeGreaterThan(0)
      expect(template.document.assetIds.length).toBeGreaterThan(0)
      expect(JSON.stringify(template.document)).not.toContain('personal-site-placeholder')
    }
  })

  it('provides meaningful route-specific content on all eight pages', () => {
    const allowed = {
      '/': [['editorial-hero', 'split-hero', 'scene-hero-3d'], ['profile-summary'], ['project-list', 'bento-project-grid', 'project-wall-3d', 'horizontal-case-gallery']],
      '/resume': [['resume-timeline', 'interactive-career-timeline'], ['skill-matrix', 'skill-constellation']],
      '/projects': [['project-list', 'bento-project-grid', 'project-wall-3d', 'horizontal-case-gallery']],
      '/projects/:slug': [['case-study']],
      '/gallery': [['media-gallery', 'fluid-photo-gallery', 'horizontal-case-gallery']],
      '/notes': [['note-list']],
      '/about': [['profile-summary'], ['skill-matrix', 'skill-constellation', 'resume-timeline', 'interactive-career-timeline']],
      '/contact': [['contact-panel']],
    } as const
    for (const template of loadOfficialTemplates()) {
      const routeUsage = new Map(collectDocumentUsage(template.document).pages.map((page) => [page.route, page.components]))
      for (const route of REQUIRED_TEMPLATE_ROUTES) {
        const components = routeUsage.get(route)!
        expect(components.length, `${template.slug} ${route}`).toBeGreaterThan(0)
        for (const group of allowed[route]) expect(components.some((id) => group.includes(id as never)), `${template.slug} ${route} missing ${group.join('|')}`).toBe(true)
      }
      expect(routeUsage.get('/')!.length).toBeGreaterThanOrEqual(3)
      expect(routeUsage.get('/resume')!.length).toBeGreaterThanOrEqual(2)
      expect(routeUsage.get('/about')!.length).toBeGreaterThanOrEqual(2)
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

    const uncontrolledAsset = structuredClone(base) as any
    uncontrolledAsset.document.dataSources.asset = '/personal-site/assets/untracked.svg'
    expect(() => validateOfficialTemplateCatalog([uncontrolledAsset])).toThrow(/package asset reference is unavailable/i)

    const remoteAsset = structuredClone(base) as any
    const first = (() => { let node = remoteAsset.document.pages[0].root; while (node.children.default?.length) node = node.children.default[0]; return node })()
    first.props.image = 'https://example.com/uncontrolled.svg'
    expect(() => validateOfficialTemplateCatalog([remoteAsset])).toThrow(/remote package asset/i)
  })

  it('allows manifest paths only at schema-declared asset properties', () => {
    const base = structuredClone(loadOfficialTemplates()[0]!) as any
    const knownPath = '/personal-site/v1/assets/profile-portrait.svg'

    const hiddenInData = structuredClone(base)
    hiddenInData.document.dataSources.hidden = knownPath
    expect(() => validateOfficialTemplateCatalog([hiddenInData])).toThrow(/outside.*asset schema/i)

    const hiddenInText = structuredClone(base)
    let node = hiddenInText.document.pages[0].root
    while (node.children.default?.length) node = node.children.default[0]
    node.props.heading = knownPath
    expect(() => validateOfficialTemplateCatalog([hiddenInText])).toThrow(/outside.*asset schema/i)

    const outOfOrder = structuredClone(base)
    outOfOrder.document.assetIds.reverse()
    expect(() => validateOfficialTemplateCatalog([outOfOrder])).toThrow(/canonical first-use order/i)
  })

  it('descriptor-clones without reads and rejects accessors, proxies, sparse arrays, symbols, and cycles', () => {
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
    expect(() => validateOfficialTemplateCatalog([sparse])).toThrow(/non-dense array/i)

    const target = structuredClone(loadOfficialTemplates()[0]!)
    let proxyReads = 0
    const proxy = new Proxy(target, { get() { proxyReads += 1; throw new Error('get trap invoked') } })
    expect(() => validateOfficialTemplateCatalog([proxy])).not.toThrow()
    expect(proxyReads).toBe(0)

    const symbol = structuredClone(target) as any
    symbol.document.dataSources[Symbol('rogue')] = true
    expect(() => validateOfficialTemplateCatalog([symbol])).toThrow(/symbol/i)

    const cyclic = structuredClone(target) as any
    cyclic.document.dataSources.cycle = cyclic.document.dataSources
    expect(() => validateOfficialTemplateCatalog([cyclic])).toThrow(/cycle/i)
  })

  it('returns independently owned snapshots with stable source identifiers and Unicode content', () => {
    const first = loadOfficialTemplates()
    const originalName = first[0]!.name
    expect(Object.isFrozen(first[0])).toBe(true)
    expect(Object.isFrozen(first[0]!.document.pages[0]!.root)).toBe(true)
    expect(() => { (first[0] as { name: string }).name = 'mutated' }).toThrow()

    const second = loadOfficialTemplates()
    expect(second).not.toBe(first)
    expect(second[0]).not.toBe(first[0])
    expect(second[0]!.name).toBe(originalName)
    expect(second.some((template) => /[\u4e00-\u9fff]/u.test(JSON.stringify(template)))).toBe(true)
    expect(second.every((template) => /^[a-z0-9]+(?:-[a-z0-9]+)*-source$/.test(template.document.id))).toBe(true)

    const input = structuredClone(second[0]!)
    const validated = validateOfficialTemplateCatalog([input])
    input.name = 'changed after validation'
    expect(validated[0]!.name).toBe(originalName)
  })

  it('rejects duplicate template and structural identities plus duplicate node effects', () => {
    const templates = loadOfficialTemplates().map((template) => structuredClone(template))
    templates[1]!.id = templates[0]!.id
    expect(() => validateOfficialTemplateCatalog(templates)).toThrow(/template id.*unique/i)

    const identity = structuredClone(loadOfficialTemplates()[0]!) as any
    identity.document.pages[0].id = identity.document.id
    expect(() => validateOfficialTemplateCatalog([identity])).toThrow(/structural id.*unique/i)

    const duplicateEffect = structuredClone(loadOfficialTemplates()[0]!) as any
    const usageNode = duplicateEffect.document.pages[0].root.children.default[0].children.default[0]
    const leaf = (() => { let node = usageNode; while (node.children.default?.length) node = node.children.default[0]; return node })()
    leaf.effects.push(structuredClone(leaf.effects[0]))
    expect(() => validateOfficialTemplateCatalog([duplicateEffect])).toThrow(/duplicate effect/i)
  })

  it('collects components and effects in canonical page/slot/child preorder', () => {
    const template = structuredClone(loadOfficialTemplates()[0]!) as any
    const leaves = collectDocumentUsage(template.document).pages[0]!.components
    expect(leaves.slice(0, 3)).toEqual(['editorial-hero', 'profile-summary', 'project-list'])
    expect(collectDocumentUsage(template.document).pages[0]!.effects.slice(0, 3)).toEqual(['kinetic-heading', 'scroll-reveal', 'depth-tilt'])

    const nodes = new Map<string, any>()
    for (const page of template.document.pages) {
      const work = [page.root]
      while (work.length) {
        const node = work.pop()!
        nodes.set(node.componentType, node)
        for (const children of Object.values(node.children) as any[][]) work.push(...children)
      }
    }
    const branched = structuredClone(template.document) as any
    branched.pages = [branched.pages[0]]
    branched.pages[0].root.children = {
      z: [structuredClone(nodes.get('project-list'))],
      a: [structuredClone(nodes.get('note-list')), structuredClone(nodes.get('case-study'))],
    }
    expect(collectDocumentUsage(branched).components).toEqual(['note-list', 'case-study', 'project-list'])
  })
})
