import { describe, expect, it } from 'vitest'

import { createBuilderFixture } from './fixtures'
import type { BuilderNode } from './types'

function expectNodeDefaults(
  node: BuilderNode,
  expectedProps: Record<string, unknown> = {},
) {
  expect(node.componentVersion).toBe(1)
  expect(node.props).toEqual(expectedProps)
  expect(node.styles).toEqual({})
  expect(node.responsive).toEqual({})
  expect(node.effects).toEqual([])
  expect(node.bindings).toEqual({})
  expect(node.visibility).toEqual({ base: true })
  expect(node.editor.locked).toBe(false)
  expect(node.children).toHaveProperty('default')
}

describe('builder current document contract', () => {
  it('creates the expected page and breakpoint structure', () => {
    const document = createBuilderFixture()

    expect(document).toMatchObject({
      id: 'builder-fixture-v1',
      projectId: 'fixture-project',
      templatePackageId: 'personal-site',
      schemaVersion: 2,
      templatePackageVersion: '1.0.0',
      revision: 0,
    })
    expect(document.dataSources).toEqual({})
    expect(document.assetIds).toEqual([])
    expect(document.globalSettings).toEqual({
      defaultThemeId: 'personal-light',
      breakpoints: [
        { id: 'mobile', minWidth: 0 },
        { id: 'tablet', minWidth: 768 },
        { id: 'desktop', minWidth: 1200 },
      ],
      typography: {
        display: 'Inter',
        body: 'Inter',
        mono: 'JetBrains Mono',
      },
      seoDefaults: {
        titleSuffix: ' | Personal Site',
        description: 'A personal site built with the visual builder.',
      },
    })

    expect(document.pages).toHaveLength(1)
    const page = document.pages[0]!
    expect(page).toMatchObject({
      id: 'home-page',
      key: 'home',
      title: 'Home',
      routePath: '/',
      sortOrder: 0,
      seo: {
        title: 'Home',
        description: 'A personal site home page.',
      },
    })

    const root = page.root
    expect(root).toMatchObject({
      id: 'home-page-root',
      kind: 'page-root',
      componentType: 'layout.page-root',
    })
    expectNodeDefaults(root)
    expect(root.children.default).toHaveLength(1)

    const section = root.children.default![0]!
    expect(section).toMatchObject({
      id: 'home-hero-section',
      kind: 'section',
      componentType: 'layout.section',
    })
    expectNodeDefaults(section)
    expect(section.children.default).toHaveLength(1)

    const container = section.children.default![0]!
    expect(container).toMatchObject({
      id: 'home-hero-container',
      kind: 'container',
      componentType: 'layout.container',
    })
    expectNodeDefaults(container)
    expect(container.children.default).toHaveLength(1)

    const hero = container.children.default![0]!
    expect(hero).toMatchObject({
      id: 'hero-main',
      kind: 'component',
      componentType: 'content.hero',
    })
    expectNodeDefaults(hero, {
      eyebrow: 'Personal site',
      heading: 'Build a memorable personal presence',
    })
    expect(hero.children.default).toEqual([])
  })

  it('returns independent mutable state on every call', () => {
    const first = createBuilderFixture()

    first.globalSettings.breakpoints[0]!.minWidth = 320
    first.pages[0]!.root.children.default![0]!.editor.label = 'Changed section'

    const second = createBuilderFixture()

    expect(second.globalSettings.breakpoints[0]?.minWidth).toBe(0)
    expect(second.pages[0]?.root.children.default?.[0]?.editor.label).toBe(
      'Hero section',
    )
  })
})
