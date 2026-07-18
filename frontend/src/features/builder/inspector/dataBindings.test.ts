import { describe, expect, it, vi } from 'vitest'

import type { BuilderJsonValue } from '../core/types'
import { dataBindingOptions } from './dataBindings'

describe('dataBindingOptions', () => {
  it('fails closed on wide proxy containers before reading unbounded descriptors', () => {
    let descriptorReads = 0
    const keys = Array.from({ length: 300 }, (_, index) => `field${index}`)
    const wide = new Proxy({}, {
      ownKeys: () => keys,
      getOwnPropertyDescriptor: (_target, key) => {
        descriptorReads += 1
        return { configurable: true, enumerable: true, writable: true, value: String(key) }
      },
    })

    expect(dataBindingOptions({ profile: wide as Record<string, BuilderJsonValue> }, {
      kind: 'text', required: false, maxLength: 100,
    })).toEqual([])
    expect(descriptorReads).toBe(0)
  })

  it('never evaluates getters and rejects the entire hostile container', () => {
    let getterCalls = 0
    const profile = { safe: 'visible' } as Record<string, BuilderJsonValue>
    Object.defineProperty(profile, 'secret', {
      enumerable: true,
      get() { getterCalls += 1; return 'secret' },
    })

    expect(dataBindingOptions({ profile }, {
      kind: 'text', required: false, maxLength: 100,
    })).toEqual([])
    expect(getterCalls).toBe(0)
  })

  it('validates complete primitive, list, and object schemas', () => {
    const dataSources = {
      profile: {
        enumGood: 'calm', enumBad: 'loud',
        textGood: 'Lin', textEmpty: '\uFEFF', textLong: '12345',
        numberGood: 5, numberBad: 11,
        listGood: ['a', 'b'], listTooLong: ['a', 'b', 'c'], listBadItem: ['a', 2],
        objectGood: { title: 'Hello', enabled: true },
        objectMissing: { enabled: true },
        objectExtra: { title: 'Hello', enabled: true, extra: false },
      },
    } satisfies Record<string, BuilderJsonValue>

    expect(dataBindingOptions(dataSources, { kind: 'enum', values: ['calm'] }).map((entry) => entry.label)).toEqual(['profile.enumGood'])
    expect(dataBindingOptions(dataSources, { kind: 'text', required: true, maxLength: 4 }).map((entry) => entry.label)).toEqual([
      'profile.enumBad', 'profile.enumGood', 'profile.listBadItem.0', 'profile.listGood.0',
      'profile.listGood.1', 'profile.listTooLong.0', 'profile.listTooLong.1',
      'profile.listTooLong.2', 'profile.textGood',
    ])
    expect(dataBindingOptions(dataSources, { kind: 'number', min: 0, max: 10 }).map((entry) => entry.label)).toEqual([
      'profile.listBadItem.1', 'profile.numberGood',
    ])
    expect(dataBindingOptions(dataSources, { kind: 'list', maxItems: 2, item: { kind: 'text', required: true, maxLength: 4 } }).map((entry) => entry.label)).toEqual(['profile.listGood'])
    expect(dataBindingOptions(dataSources, {
      kind: 'object',
      fields: {
        title: { kind: 'text', required: true, maxLength: 10 },
        enabled: { kind: 'boolean' },
      },
    }).map((entry) => entry.label)).toEqual(['profile.objectGood'])
  })

  it('checks an asset kind when a path extension expresses one', () => {
    const dataSources = { assets: { portrait: '/asset/avatar.png', clip: '/asset/intro.mp4', opaque: 'asset_hero' } }
    expect(dataBindingOptions(dataSources, { kind: 'asset', kinds: ['image'] }).map((entry) => entry.label)).toEqual([
      'assets.opaque', 'assets.portrait',
    ])
  })

  it('fails closed for unsafe dot-path segments', () => {
    const profile = { safe: 'value', 'bad.key': 'value' } as Record<string, BuilderJsonValue>
    Object.defineProperty(profile, '__proto__', { enumerable: true, configurable: true, writable: true, value: 'value' })
    expect(dataBindingOptions({ profile }, { kind: 'text', required: false, maxLength: 20 })).toEqual([])
    expect(dataBindingOptions({ 'bad.source': { safe: 'value' } }, { kind: 'text', required: false, maxLength: 20 })).toEqual([])
  })

  it('uses deterministic code-unit ordering without localeCompare', () => {
    const localeCompare = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(() => {
      throw new Error('locale-sensitive comparison is forbidden')
    })
    expect(dataBindingOptions({ profile: { _x: 'second', a: 'third', Z: 'first' } }, {
      kind: 'text', required: false, maxLength: 20,
    }).map((entry) => entry.label)).toEqual(['profile.Z', 'profile._x', 'profile.a'])
    expect(localeCompare).not.toHaveBeenCalled()
  })

  it('fails closed instead of returning a partial result when traversal exceeds pending budget', () => {
    const root: Record<string, BuilderJsonValue> = {}
    for (let index = 0; index < 120; index += 1) {
      root[`branch${index}`] = Object.fromEntries(
        Array.from({ length: 120 }, (_, child) => [`leaf${child}`, `${index}-${child}`]),
      )
    }
    expect(dataBindingOptions({ profile: root }, { kind: 'text', required: false, maxLength: 20 })).toEqual([])
  })
})
