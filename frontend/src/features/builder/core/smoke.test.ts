import { describe, expect, it } from 'vitest'

import { BUILDER_SCHEMA_VERSION } from './types'

describe('builder core', () => {
  it('starts with schema version 1', () => {
    expect(BUILDER_SCHEMA_VERSION).toBe(1)
  })
})
