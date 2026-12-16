import type { EditorComponentDescriptor } from '../../types'
import { ComponentRegistry, type ComponentDescriptor } from '../../../core/registry'
import { primitiveContracts } from './primitives/descriptors'
import generatedOfficialCatalog from '../catalog/officialTemplates.generated.json'
import {
  CORE_COMPONENT_IDS,
  personalCoreDescriptors,
} from './core/descriptors'
import {
  SHOWCASE_COMPONENT_IDS,
  personalShowcaseDescriptors,
} from './showcase/descriptors'

/** The exact public business-component catalog, excluding builder layout primitives. */
export const PERSONAL_SITE_BUSINESS_COMPONENT_IDS = Object.freeze([
  ...CORE_COMPONENT_IDS,
  ...SHOWCASE_COMPONENT_IDS,
] as const)

/** Returns independently owned editor descriptors in stable catalog order. */
export function personalSiteBusinessDescriptors(): EditorComponentDescriptor[] {
  return [
    ...personalCoreDescriptors(),
    ...personalShowcaseDescriptors(),
  ]
}

/** Builds the complete independently-owned registry used by catalog snapshots. */
export function personalSiteComponentRegistry(): ComponentRegistry {
  const registry = new ComponentRegistry()
  for (const asset of generatedOfficialCatalog.assets) registry.registerAsset(asset)
  for (const id of [
    'scroll-reveal', 'magnetic-pointer', 'spotlight-surface', 'kinetic-heading',
    'depth-tilt', 'particle-field', 'shader-gradient', 'image-distortion',
    'project-orbit', 'terminal-sequence',
  ]) {
    registry.registerEffect({
      id,
      conflicts:
        id === 'particle-field'
          ? ['shader-gradient']
          : id === 'shader-gradient'
            ? ['particle-field']
            : [],
    })
  }

  const businessTypes = [...PERSONAL_SITE_BUSINESS_COMPONENT_IDS]
  const contentTypes = ['layout.grid', 'layout.stack', 'layout.slot', 'content.hero', ...businessTypes]
  const layout = (
    type: string,
    nodeKind: ComponentDescriptor['nodeKind'],
    allowedParents: string[],
    accepts: string[],
    min: number,
    max?: number,
  ): ComponentDescriptor => ({
    type,
    version: 1,
    nodeKind,
    allowedParents,
    slots: { default: {
      accepts: [...accepts, ...primitiveContracts.filter(child => child.allowedParents.includes(type)).map(child => child.type)],
      min, ...(max === undefined ? {} : { max }),
    } },
    defaultProps: {},
    propertySchemas: {},
    allowedEffects: [],
    accessibility: { label: type, requiresAltText: false, keyboardOperable: false },
    performanceTier: 1,
  })

  registry.register(layout('layout.page-root', 'page-root', [], ['layout.section'], 1, 1))
  registry.register(layout('layout.section', 'section', ['layout.page-root'], ['layout.container', 'layout.grid', 'layout.stack', 'layout.slot'], 1))
  registry.register(layout('layout.container', 'container', ['layout.section', 'layout.grid', 'layout.stack'], contentTypes, 0))
  registry.register({
    ...layout('layout.grid', 'grid', ['layout.section', 'layout.container', 'layout.stack'], ['layout.container', 'layout.stack', 'layout.slot'], 0),
    defaultProps: { flow: 'columns' },
    propertySchemas: { flow: { kind: 'enum', values: ['stack', 'columns'] }, gap: { kind: 'number', min: 0, max: 160 } },
  })
  registry.register(layout('layout.stack', 'stack', ['layout.section', 'layout.container', 'layout.grid'], ['layout.container', 'layout.grid', 'layout.slot', 'content.hero', ...businessTypes], 0))
  registry.register(layout('layout.slot', 'slot', ['layout.section', 'layout.container', 'layout.grid', 'layout.stack'], ['content.hero', ...businessTypes], 0))
  registry.register({
    type: 'content.hero', version: 1, nodeKind: 'component',
    allowedParents: ['layout.container', 'layout.stack', 'layout.slot'],
    slots: { default: { accepts: [], min: 0, max: 0 } },
    defaultProps: { eyebrow: 'Personal site', heading: 'Build a memorable personal presence' },
    propertySchemas: {
      eyebrow: { kind: 'text', required: false, maxLength: 60 },
      heading: { kind: 'text', required: true, maxLength: 120 },
    },
    allowedEffects: ['scroll-reveal', 'particle-field', 'shader-gradient'],
    accessibility: { label: 'Hero', requiresAltText: false, keyboardOperable: false },
    performanceTier: 1,
  })
  for (const descriptor of personalSiteBusinessDescriptors()) {
    registry.register({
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
    })
  }
  for (const descriptor of primitiveContracts) registry.register(descriptor)
  registry.validateConfiguration()
  return registry
}
