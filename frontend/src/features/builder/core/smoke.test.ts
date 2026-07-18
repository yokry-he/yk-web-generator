import { describe, expect, it } from 'vitest'

import { BUILDER_SCHEMA_VERSION } from './types'

describe('builder core', () => {
  it('uses the current schema version', () => {
    expect(BUILDER_SCHEMA_VERSION).toBe(2)
  })
})
