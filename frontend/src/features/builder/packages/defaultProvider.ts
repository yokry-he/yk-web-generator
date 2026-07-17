import { TemplatePackageProvider } from './provider'
import { createPersonalSitePackage } from './personal-site'
import { createTestTemplatePackage } from './testPackage'

export interface DefaultBuilderPackageProviderOptions {
  development: boolean
  acceptancePackageEnabled: boolean
}

/**
 * Keeps the deterministic acceptance package unavailable in production and
 * behind a second, explicit development opt-in. The production personal-site
 * package is always registered once and cannot be shadowed by acceptance data.
 */
export function createDefaultBuilderPackageProvider(
  options: DefaultBuilderPackageProviderOptions,
): TemplatePackageProvider {
  return new TemplatePackageProvider([
    createPersonalSitePackage(),
    ...(options.development && options.acceptancePackageEnabled
      ? [createTestTemplatePackage()]
      : []),
  ])
}
