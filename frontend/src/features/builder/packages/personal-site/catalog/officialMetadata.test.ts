import { describe, expect, it } from 'vitest'

import { loadPackageAssets } from './assets'
import {
  buildOfficialTemplateViewMetadata,
  PERSONAL_OFFICIAL_TEMPLATE_METADATA,
  PERSONAL_PACKAGE_ASSET_METADATA,
} from './officialMetadata'
import { loadOfficialTemplates } from './templates'

describe('trusted personal-site view metadata', () => {
  it('derives every trusted card from the manifest-backed canonical templates', () => {
    const canonicalTemplates = loadOfficialTemplates()

    expect(canonicalTemplates).toHaveLength(6)
    expect(PERSONAL_OFFICIAL_TEMPLATE_METADATA).toEqual(
      canonicalTemplates.map(buildOfficialTemplateViewMetadata),
    )
  })

  it('derives package asset cards from the canonical asset manifest', () => {
    expect(PERSONAL_PACKAGE_ASSET_METADATA).toEqual(
      loadPackageAssets().map(({ id, path }) => ({ id, path, kind: 'image' })),
    )
  })
})
