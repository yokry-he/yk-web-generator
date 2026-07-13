import { describe, expect, it } from 'vitest'

import { createBuilderFixture } from './fixtures'

describe('builder document v1 contract', () => {
  it('creates the expected v1 page and breakpoint structure', () => {
    const document = createBuilderFixture()

    expect(document.schemaVersion).toBe(1)
    expect(document.pages[0]?.routePath).toBe('/')
    expect(document.pages[0]?.root.kind).toBe('page-root')
    expect(document.globalSettings.breakpoints.map(({ id }) => id)).toEqual([
      'mobile',
      'tablet',
      'desktop',
    ])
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
