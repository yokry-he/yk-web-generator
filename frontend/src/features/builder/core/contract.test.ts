import { describe, expect, expectTypeOf, it } from 'vitest'

import canonicalDocument from '../../../../../backend/internal/builder/testdata/document-v1.json'
import { createBuilderFixture } from './fixtures'
import { createFixtureRegistry } from './registry'
import type { BuilderDocument } from './types'
import type { BuilderCommand } from './commands'
import { validateBuilderDocument } from './validation'

describe('builder current shared contract', () => {
  it('loads the canonical JSON as a valid, statically typed document', () => {
    const fixture = createBuilderFixture()

    expectTypeOf(fixture).toEqualTypeOf<BuilderDocument>()
    expect(fixture).toEqual(canonicalDocument)
    expect(fixture.schemaVersion).toBe(2)
    expect(fixture.pages.length).toBeGreaterThan(0)
    expect(validateBuilderDocument(fixture, createFixtureRegistry())).toEqual([])
  })

  it('returns independent documents after a caller mutates nested state', () => {
    const first = createBuilderFixture()
    first.globalSettings.breakpoints[0]!.minWidth = 999
    first.pages[0]!.root.children.default![0]!.children.default = []
    first.pages[0]!.root.props.injected = true

    const second = createBuilderFixture()

    expect(second).toEqual(canonicalDocument)
    expect(second).not.toBe(first)
    expect(second.pages[0]!.root).not.toBe(first.pages[0]!.root)
  })

  it('keeps editor command payloads canonical across JSON round trips', () => {
    const page = structuredClone(createBuilderFixture().pages[0]!)
    page.id = 'page-notes'
    page.key = 'notes'
    page.title = 'Notebook'
    page.routePath = '/notebook'
    page.sortOrder = 1
    const stack = [page.root]
    while (stack.length > 0) {
      const node = stack.pop()!
      node.id = `notes-${node.id}`
      for (const children of Object.values(node.children))
        stack.push(...children)
    }
    const commands: BuilderCommand[] = [
      { type: 'AddPage', page },
      { type: 'UpdatePage', pageId: 'page-notes', patch: { title: 'Notes', routePath: '/notes', seo: { title: 'Notes', description: 'Description' } } },
      { type: 'MovePage', pageId: 'page-notes', index: 0 },
      { type: 'RemovePage', pageId: 'page-notes' },
      { type: 'UpdateVisibility', nodeId: 'hero-main', visibility: { base: false, tablet: true } },
      { type: 'UpdateEffects', nodeId: 'hero-main', effects: [{ id: 'scroll-reveal', enabled: true, intensity: 'medium', options: { delay: 120, once: true } }] },
      { type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'gap', breakpoint: 'tablet', clear: true },
    ]
    for (const command of commands) expect(JSON.parse(JSON.stringify(command))).toEqual(command)
  })
})
