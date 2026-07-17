import { TemplatePackageProvider } from './provider'
import { createTestTemplatePackage } from './testPackage'

export interface DefaultBuilderPackageProviderOptions {
  development: boolean
  acceptancePackageEnabled: boolean
}

/**
 * Keeps the deterministic acceptance package unavailable in production and
 * behind a second, explicit development opt-in. Real packages are registered
 * separately as Phase 3B assets.
 */
export function createDefaultBuilderPackageProvider(
  options: DefaultBuilderPackageProviderOptions,
): TemplatePackageProvider {
  return new TemplatePackageProvider(
    options.development && options.acceptancePackageEnabled
      ? [createTestTemplatePackage()]
      : [],
  )
}
