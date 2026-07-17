import { describe, expect, it } from 'vitest'

import sharedBusinessIdsJson from '../../../../../../../backend/internal/builder/testdata/personal-site-business-component-ids.json?raw'
import {
  PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
  personalSiteBusinessDescriptors,
} from './registry'

describe('personal-site TypeScript and Go component registry parity', () => {
  it('shares the exact twenty business component IDs in stable order', () => {
    const sharedIds = JSON.parse(sharedBusinessIdsJson) as string[]
    expect(PERSONAL_SITE_BUSINESS_COMPONENT_IDS).toEqual(sharedIds)
    expect(personalSiteBusinessDescriptors().map((descriptor) => descriptor.type)).toEqual(sharedIds)
    expect(new Set(sharedIds).size).toBe(20)
  })
})
