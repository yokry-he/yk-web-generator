import { defineComponent, h, type Component } from 'vue'

import type { ComponentDescriptor } from '../../core/registry'
import type { EditorComponentDescriptor, TemplatePackage } from '../types'
import { getOfficialTemplateViewMetadata, PERSONAL_OFFICIAL_TEMPLATE_METADATA } from './catalog/officialMetadata'
import { PERSONAL_PAGES } from './catalog/pages'
import { PERSONAL_PRESETS } from './catalog/presets'
import { safeDeepFreezeCatalogValue } from './catalog/safeValue'
import { PERSONAL_THEMES } from './catalog/themes'
import { validatePersonalSiteCatalog, type PersonalSiteCatalog } from './catalog/types'
import {
  PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
  personalSiteBusinessDescriptors,
  personalSiteComponentRegistry,
} from './components/registry'
import { createPersonalEffectRegistry } from './effects/registry'

const PACKAGE_ID = 'personal-site' as const
const PACKAGE_VERSION = '1.0.0'

const layoutPreview: Component = defineComponent({
  name: 'PersonalSiteLayoutPreview',
  setup: (_props, { slots }) => () => h(
    'div',
    { 'data-personal-layout': '', 'data-static-fallback': '' },
    slots.default?.(),
  ),
})

function coreEditorDescriptor(descriptor: ComponentDescriptor): EditorComponentDescriptor {
  const displayName = descriptor.type
    .split('.')
    .at(-1)!
    .split('-')
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ')
  return {
    ...descriptor,
    displayName,
    category: descriptor.type.startsWith('layout.') ? 'layout' : 'content',
    inspector: [],
    preview: async () => layoutPreview,
  }
}

function businessEditorDescriptor(descriptor: ReturnType<typeof personalSiteBusinessDescriptors>[number]): EditorComponentDescriptor {
  return {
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
    displayName: descriptor.displayName,
    category: descriptor.category,
    inspector: descriptor.inspector,
    preview: descriptor.preview,
  }
}

function buildPackage(): TemplatePackage {
  const components = personalSiteComponentRegistry()
  const business = new Map(
    personalSiteBusinessDescriptors().map((descriptor) => [
      descriptor.type,
      businessEditorDescriptor(descriptor),
    ]),
  )
  const editorComponents = new Map<string, EditorComponentDescriptor>()
  for (const descriptor of components.list()) {
    editorComponents.set(
      descriptor.type,
      business.get(descriptor.type) ?? coreEditorDescriptor(descriptor),
    )
  }
  return {
    id: PACKAGE_ID,
    version: PACKAGE_VERSION,
    components,
    editorComponents,
    themeIds: PERSONAL_THEMES.map((theme) => theme.id),
  }
}

function buildCatalog(): PersonalSiteCatalog {
  const components = personalSiteBusinessDescriptors()
  const effects = createPersonalEffectRegistry().list()
  const catalog: PersonalSiteCatalog = {
    packageId: PACKAGE_ID,
    packageVersion: PACKAGE_VERSION,
    presets: PERSONAL_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      content: structuredClone(preset.content),
    })),
    pages: PERSONAL_PAGES.map((page) => ({ ...page })),
    themes: PERSONAL_THEMES.map((theme) => ({
      ...theme,
      tokens: { ...theme.tokens },
    })),
    effects: effects.map((effect) => ({
      id: effect.id,
      runtime: effect.runtime,
      compatibleComponents: [...effect.compatibleComponents],
      conflicts: [...effect.conflicts],
      fallback: effect.fallback,
      performanceTier: effect.performanceTier,
    })),
  }
  validatePersonalSiteCatalog(catalog, {
    knownComponentIds: new Set(components.map((component) => component.type)),
    allowedEffectsByComponent: new Map(
      components.map((component) => [component.type, component.allowedEffects]),
    ),
  })
  return catalog
}

/** Creates a fully independent, provider-ready package for one editor boundary. */
export function createPersonalSitePackage(): TemplatePackage {
  return buildPackage()
}

/** Trusted, immutable catalog used to enrich Builder management views. */
export const personalSiteCatalog = safeDeepFreezeCatalogValue({
  ...buildCatalog(),
  templates: PERSONAL_OFFICIAL_TEMPLATE_METADATA,
  businessComponentIds: PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
})

export { getOfficialTemplateViewMetadata }
