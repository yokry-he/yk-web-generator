import { describe, expect, it } from 'vitest'

import { capabilityFor, EDITOR_CAPABILITIES } from './capabilities'

describe('builder editor capabilities', () => {
  it('disables nested moves outside desktop', () => {
    expect(capabilityFor('tablet').nestedMove).toBe(false)
    expect(capabilityFor('mobile').nestedMove).toBe(false)
  })

  it('exposes the stable policy for every breakpoint', () => {
    expect(EDITOR_CAPABILITIES).toEqual({
      desktop: {
        nestedMove: true,
        reorder: true,
        content: true,
        layout: true,
        theme: true,
        history: true,
        version: true,
      },
      tablet: {
        nestedMove: false,
        reorder: true,
        content: true,
        layout: 'limited',
        theme: true,
        history: true,
        version: true,
      },
      mobile: {
        nestedMove: false,
        reorder: false,
        content: true,
        layout: false,
        theme: true,
        history: false,
        version: true,
      },
    })
  })

  it('fails closed for unknown runtime device values', () => {
    expect(() => capabilityFor('wide' as never)).toThrow(
      'builder_capability_forbidden',
    )
  })

  it('cannot be mutated through returned or exported policies', () => {
    expect(Object.isFrozen(EDITOR_CAPABILITIES)).toBe(true)
    expect(Object.isFrozen(capabilityFor('desktop'))).toBe(true)
    expect(() => {
      ;(capabilityFor('desktop') as { nestedMove: boolean }).nestedMove = false
    }).toThrow(TypeError)
    expect(() => {
      ;(
        EDITOR_CAPABILITIES.tablet as { layout: boolean | 'limited' }
      ).layout = true
    }).toThrow(TypeError)
    expect(capabilityFor('desktop').nestedMove).toBe(true)
    expect(capabilityFor('tablet').layout).toBe('limited')
  })
})
