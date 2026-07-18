import { describe, expect, it } from 'vitest'

import sharedBusinessDescriptorsJson from '../../../../../../../backend/internal/builder/testdata/personal-site-business-descriptors.json?raw'
import {
  PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
  personalSiteBusinessDescriptors,
} from './registry'
import type { ComponentPropertySchema } from '../../../core/registry'

function containsAlt(schema: ComponentPropertySchema, key = ''): boolean {
  if (/alt/i.test(key)) return true
  if (schema.kind === 'object') return Object.entries(schema.fields).some(([childKey, child]) => containsAlt(child, childKey))
  return schema.kind === 'list' && containsAlt(schema.item)
}

describe('personal-site TypeScript and Go component registry parity', () => {
  it('shares all twenty normalized business descriptor contracts', () => {
    const sharedDescriptors = JSON.parse(sharedBusinessDescriptorsJson) as Array<Record<string, unknown>>
    const frontendDescriptors = personalSiteBusinessDescriptors().map((descriptor) => ({
      type: descriptor.type,
      version: descriptor.version,
      nodeKind: descriptor.nodeKind,
      allowedParents: descriptor.allowedParents,
      slots: descriptor.slots,
      defaultProps: descriptor.defaultProps,
      propertySchemas: descriptor.propertySchemas,
      allowedEffects: descriptor.allowedEffects,
      accessibility: descriptor.accessibility,
      performanceTier: descriptor.performanceTier,
    }))

    expect(sharedDescriptors).toHaveLength(20)
    expect(frontendDescriptors).toEqual(sharedDescriptors)
    expect(PERSONAL_SITE_BUSINESS_COMPONENT_IDS).toEqual(
      sharedDescriptors.map((descriptor) => descriptor.type),
    )
  })

  it('gives every business component a real multi-field editing surface', () => {
    for (const descriptor of personalSiteBusinessDescriptors()) {
      expect(descriptor.inspector.length, descriptor.type).toBeGreaterThanOrEqual(6)
      const targets = new Set(descriptor.inspector.map((field) => field.target.type))
      expect([...targets], descriptor.type).toEqual(expect.arrayContaining([
        'UpdateProps', 'BindDataSource', 'UpdateResponsiveValue',
        'UpdateVisibility', 'UpdateEffects',
      ]))
      expect(
        descriptor.inspector.some((field) => ['list', 'object', 'asset'].includes(field.kind)),
        descriptor.type,
      ).toBe(true)
      if (descriptor.accessibility.requiresAltText) {
        expect(descriptor.inspector.some((field) => {
          if (field.target.type !== 'UpdateProps') return false
          const schema = descriptor.propertySchemas[field.target.property]
          return schema !== undefined && containsAlt(schema, field.target.property)
        }), descriptor.type).toBe(true)
      }
    }
  })
})
