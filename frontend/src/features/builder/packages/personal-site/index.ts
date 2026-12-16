import { defineComponent, h } from 'vue'

import type { ComponentDescriptor } from '../../core/registry'
import type { EditorComponentDescriptor, InspectorField, PackageEffectRuntime, TemplatePackage } from '../types'
import { getOfficialTemplateViewMetadata, getTrustedOfficialTemplateViewMetadata, PERSONAL_OFFICIAL_TEMPLATE_METADATA, PERSONAL_PACKAGE_ASSET_METADATA } from './catalog/officialMetadata'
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
import { primitiveEditorDescriptor } from './components/primitives/descriptors'
import { createPersonalEffectRegistry } from './effects/registry'
import type { EffectEnvironment, PersonalEffectId } from './effects/types'
import { applyTheme, createVisitorThemePreference } from './runtime/theme'
import './runtime/themes.css'

const PACKAGE_ID = 'personal-site' as const
const PACKAGE_VERSION = '1.0.0'

function gridInspector(): InspectorField[] {
  return [
    {
      key: 'grid-flow', group: 'layout', capability: 'layout', kind: 'select', label: '排列方式',
      target: { type: 'UpdateProps', property: 'flow' },
      options: [{ label: '纵向堆叠', value: 'stack' }, { label: '响应式分栏', value: 'columns' }],
    },
    {
      key: 'grid-columns', group: 'responsive', capability: 'layout', kind: 'number', label: '列数',
      min: 1, max: 12, step: 1, target: { type: 'UpdateResponsiveValue', property: 'columns' },
    },
    {
      key: 'grid-gap', group: 'responsive', capability: 'layout', kind: 'number', label: '间距（像素）',
      min: 0, max: 160, step: 1, target: { type: 'UpdateResponsiveValue', property: 'gap' },
    },
  ]
}

function coreEditorDescriptor(descriptor: ComponentDescriptor): EditorComponentDescriptor {
  const displayName = descriptor.type
    .split('.')
    .at(-1)!
    .split('-')
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ')
  if (descriptor.type === 'layout.grid') {
    return {
      ...descriptor, displayName: '网格', category: 'layout', inspector: gridInspector(),
      preview: () => import('./components/primitives/LayoutGrid.vue').then(m => m.default),
    }
  }
  const layoutPreview = defineComponent({
    name: 'PersonalSiteLayoutPreview',
    setup: (_props, { slots }) => () => h('div', {
      class: ['personal-layout', `personal-layout--${descriptor.nodeKind}`],
      'data-personal-layout': '', 'data-static-fallback': '',
    }, slots.default?.()),
  })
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
      business.get(descriptor.type) ?? primitiveEditorDescriptor(descriptor) ?? coreEditorDescriptor(descriptor),
    )
  }
  const catalog = buildCatalog()
  return {
    id: PACKAGE_ID,
    version: PACKAGE_VERSION,
    components,
    editorComponents,
    themeIds: PERSONAL_THEMES.map((theme) => theme.id),
    catalog: {
      pages: catalog.pages,
      presets: catalog.presets,
      themes: catalog.themes,
      effects: catalog.effects,
      assets: PERSONAL_PACKAGE_ASSET_METADATA,
      output: {
        routes: PERSONAL_PAGES.map((page) => page.route),
        entry: 'src/main.ts',
        minimumViewportWidth: 320,
        horizontalOverflow: 'contained',
      },
      migrations: [],
    },
    runtime: {
      themes: {
        apply: (root, themeId) => applyTheme(root, themeId as never),
        createPreference: (options) => createVisitorThemePreference(options),
      },
      effects: createPackageEffectRuntime(),
    },
  }
}

function browserEffectEnvironment(): EffectEnvironment {
  const view = window
  const NoopIntersectionObserver = class {
    observe() {}
    disconnect() {}
  }
  return {
    IntersectionObserver: (view.IntersectionObserver ?? NoopIntersectionObserver) as EffectEnvironment['IntersectionObserver'],
    ...(view.ResizeObserver === undefined ? {} : { ResizeObserver: view.ResizeObserver }),
    requestAnimationFrame: view.requestAnimationFrame.bind(view),
    cancelAnimationFrame: view.cancelAnimationFrame.bind(view),
    setTimeout: (callback, delay) => view.setTimeout(callback, delay),
    clearTimeout: (handle) => view.clearTimeout(handle),
    addEventListener: (target, type, listener, options) => target.addEventListener(type, listener, options),
    removeEventListener: (target, type, listener, options) => target.removeEventListener(type, listener, options),
  }
}

function createPackageEffectRuntime(): PackageEffectRuntime {
  const registry = createPersonalEffectRegistry()
  return {
    resolve(componentId, effectIds, capabilities) {
      return registry.resolve(componentId, [...effectIds] as PersonalEffectId[], capabilities).map((effect) => ({
        id: effect.id,
        mode: effect.mode,
        fallback: effect.fallback,
        async create() {
          const factory = await effect.load()
          return factory({ environment: browserEffectEnvironment() })
        },
      }))
    },
  }
}

function buildCatalog(): PersonalSiteCatalog {
  const components = personalSiteComponentRegistry().list()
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

export { getOfficialTemplateViewMetadata, getTrustedOfficialTemplateViewMetadata }
