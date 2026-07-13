import { describe, expect, expectTypeOf, it } from 'vitest'

import canonicalDocument from '../../../../../backend/internal/builder/testdata/document-v1.json'
import { createBuilderFixture } from './fixtures'
import { createFixtureRegistry } from './registry'
import type { BuilderDocument } from './types'
import { validateBuilderDocument } from './validation'

describe('builder v1 shared contract', () => {
  it('loads the canonical JSON as a valid, statically typed document', () => {
    const fixture = createBuilderFixture()

    expectTypeOf(fixture).toEqualTypeOf<BuilderDocument>()
    expect(fixture).toEqual(canonicalDocument)
    expect(fixture.schemaVersion).toBe(1)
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
})
