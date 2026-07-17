import { describe, expect, it } from 'vitest'

import sharedBusinessDescriptorsJson from '../../../../../../../backend/internal/builder/testdata/personal-site-business-descriptors.json?raw'
import {
  PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
  personalSiteBusinessDescriptors,
} from './registry'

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
})
