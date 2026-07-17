import type { Component } from 'vue'

import {
  assertComponentDescriptor,
  cloneComponentDescriptor,
  type ComponentPropertySchema,
} from '../../../../core/registry'
import type { BuilderJsonValue, ResponsiveValue } from '../../../../core/types'
import type { EditorComponentDescriptor, InspectorField } from '../../../types'

export const CORE_COMPONENT_IDS = Object.freeze([
  'site-header',
  'site-footer',
  'profile-summary',
  'project-list',
  'case-study',
  'resume-timeline',
  'skill-matrix',
  'note-list',
  'contact-panel',
  'media-gallery',
] as const)

export type CoreComponentId = (typeof CORE_COMPONENT_IDS)[number]

export interface PersonalCoreComponentDescriptor extends EditorComponentDescriptor {
  type: CoreComponentId
  output: () => Promise<Component>
  emptyProps: Record<string, BuilderJsonValue>
  fixtureProps: Record<string, BuilderJsonValue>
  responsiveDefaults: {
    visibility: ResponsiveValue<boolean>
    columns: ResponsiveValue<number>
  }
  dataInput: {
    acceptsBindings: true
    properties: string[]
    maxItems: number
  }
  theme: { usesSemanticTokens: true }
  effects: { staticFallback: true }
}

const text = (required: boolean, maxLength: number): ComponentPropertySchema => ({
  kind: 'text',
  required,
  maxLength,
})
const asset = (): ComponentPropertySchema => ({ kind: 'asset', kinds: ['image'] })
const object = (fields: Record<string, ComponentPropertySchema>): ComponentPropertySchema => ({
  kind: 'object',
  fields,
})
const list = (maxItems: number, item: ComponentPropertySchema): ComponentPropertySchema => ({
  kind: 'list',
  maxItems,
  item,
})

function contentInspector(
  property: string,
  label: string,
  schema: ComponentPropertySchema,
): InspectorField[] {
  if (schema.kind !== 'text') throw new Error(`Inspector property ${property} must use a text schema`)
  return [{
    kind: 'text',
    key: property,
    label,
    required: schema.required,
    maxLength: schema.maxLength,
    group: 'content',
    capability: 'content',
    target: { type: 'UpdateProps', property },
  }]
}

const loaders = {
  'site-header': () => import('./SiteHeader.vue').then((module) => module.default),
  'site-footer': () => import('./SiteFooter.vue').then((module) => module.default),
  'profile-summary': () => import('./ProfileSummary.vue').then((module) => module.default),
  'project-list': () => import('./ProjectList.vue').then((module) => module.default),
  'case-study': () => import('./CaseStudy.vue').then((module) => module.default),
  'resume-timeline': () => import('./ResumeTimeline.vue').then((module) => module.default),
  'skill-matrix': () => import('./SkillMatrix.vue').then((module) => module.default),
  'note-list': () => import('./NoteList.vue').then((module) => module.default),
  'contact-panel': () => import('./ContactPanel.vue').then((module) => module.default),
  'media-gallery': () => import('./MediaGallery.vue').then((module) => module.default),
} satisfies Record<CoreComponentId, () => Promise<Component>>

interface CoreDefinition {
  displayName: string
  category: PersonalCoreComponentDescriptor['category']
  defaultProps: Record<string, BuilderJsonValue>
  emptyProps: Record<string, BuilderJsonValue>
  fixtureProps: Record<string, BuilderJsonValue>
  propertySchemas: Record<string, ComponentPropertySchema>
  inspectorProperty: string
  dataProperties: string[]
  maxItems: number
  columns: ResponsiveValue<number>
  effects: string[]
  requiresAltText?: boolean
  performanceTier?: 1 | 2 | 3
}

const definitions: Record<CoreComponentId, CoreDefinition> = {
  'site-header': {
    displayName: 'Site header',
    category: 'layout',
    defaultProps: { brand: 'Lin Chen', navItems: [] },
    emptyProps: { brand: '', navItems: [] },
    fixtureProps: {
      brand: 'Lin Chen',
      navItems: [
        { label: 'Home', to: '/' },
        { label: 'Projects', to: '/projects' },
        { label: 'Notes', to: '/notes' },
        { label: 'Contact', to: '/contact' },
      ],
    },
    propertySchemas: {
      brand: text(false, 60),
      navItems: list(8, object({ label: text(true, 32), to: text(true, 120) })),
    },
    inspectorProperty: 'brand',
    dataProperties: ['navItems'],
    maxItems: 8,
    columns: { base: 1, tablet: 2, desktop: 2 },
    effects: ['scroll-reveal'],
  },
  'site-footer': {
    displayName: 'Site footer',
    category: 'layout',
    defaultProps: { copyright: '© 2026 Lin Chen', links: [] },
    emptyProps: { copyright: '', links: [] },
    fixtureProps: {
      copyright: '© 2026 Lin Chen. Built with care.',
      links: [{ label: 'About', to: '/about' }, { label: 'Contact', to: '/contact' }],
    },
    propertySchemas: {
      copyright: text(false, 120),
      links: list(6, object({ label: text(true, 32), to: text(true, 120) })),
    },
    inspectorProperty: 'copyright',
    dataProperties: ['links'],
    maxItems: 6,
    columns: { base: 1, tablet: 2, desktop: 2 },
    effects: ['scroll-reveal'],
  },
  'profile-summary': {
    displayName: 'Profile summary',
    category: 'content',
    defaultProps: { name: 'Lin Chen', role: 'Design engineer', summary: 'I turn complex systems into useful, humane products.', avatar: '/personal-site/assets/profile-placeholder.svg', avatarAlt: 'Portrait of Lin Chen' },
    emptyProps: { name: '', role: '', summary: '', avatar: '', avatarAlt: '' },
    fixtureProps: { name: 'Lin Chen', role: 'Design engineer', summary: 'I design and build durable interfaces for teams working on difficult technical products.', avatar: '/personal-site/assets/profile-placeholder.svg', avatarAlt: 'Portrait of Lin Chen' },
    propertySchemas: { name: text(false, 80), role: text(false, 100), summary: text(false, 500), avatar: asset(), avatarAlt: text(true, 160) },
    inspectorProperty: 'summary',
    dataProperties: ['name', 'role', 'summary'],
    maxItems: 1,
    columns: { base: 1, tablet: 2, desktop: 2 },
    effects: ['scroll-reveal', 'spotlight-surface'],
    requiresAltText: true,
  },
  'project-list': {
    displayName: 'Project list',
    category: 'content',
    defaultProps: { heading: 'Selected work', projects: [] },
    emptyProps: { heading: '', projects: [] },
    fixtureProps: { heading: 'Selected work', projects: [
      { slug: 'atlas-platform', title: 'Atlas platform', summary: 'A calmer operating system for infrastructure teams.', year: '2026' },
      { slug: 'signal-studio', title: 'Signal studio', summary: 'A collaborative workspace for visualizing live systems.', year: '2025' },
    ] },
    propertySchemas: { heading: text(false, 100), projects: list(24, object({ slug: text(true, 80), title: text(true, 100), summary: text(true, 320), year: text(false, 12) })) },
    inspectorProperty: 'heading',
    dataProperties: ['projects'],
    maxItems: 24,
    columns: { base: 1, tablet: 2, desktop: 2 },
    effects: ['scroll-reveal', 'depth-tilt'],
  },
  'case-study': {
    displayName: 'Case study',
    category: 'content',
    defaultProps: { title: 'Project story', summary: 'Add the context behind the work.', outcome: '', sections: [] },
    emptyProps: { title: '', summary: '', outcome: '', sections: [] },
    fixtureProps: { title: 'Atlas platform', summary: 'Reframing an infrastructure console around the decisions operators make under pressure.', outcome: 'Reduced time-to-diagnosis by 38%.', sections: [
      { heading: 'Constraint', body: 'The old console exposed system internals before user intent.' },
      { heading: 'Approach', body: 'We reorganized workflows around investigation, mitigation, and learning.' },
    ] },
    propertySchemas: { title: text(false, 120), summary: text(false, 500), outcome: text(false, 240), sections: list(16, object({ heading: text(true, 100), body: text(true, 1200) })) },
    inspectorProperty: 'title',
    dataProperties: ['sections'],
    maxItems: 16,
    columns: { base: 1, tablet: 1, desktop: 1 },
    effects: ['scroll-reveal'],
  },
  'resume-timeline': {
    displayName: 'Resume timeline',
    category: 'content',
    defaultProps: { heading: 'Experience', entries: [] },
    emptyProps: { heading: '', entries: [] },
    fixtureProps: { heading: 'Experience', entries: [
      { id: 'northstar', period: '2023—Now', role: 'Staff design engineer', company: 'Northstar Systems', summary: 'Led the design-system and product-platform convergence.' },
      { id: 'field-notes', period: '2020—2023', role: 'Senior product engineer', company: 'Field Notes', summary: 'Built research workflows used by distributed product teams.' },
    ] },
    propertySchemas: { heading: text(false, 100), entries: list(32, object({ id: text(true, 80), period: text(true, 40), role: text(true, 100), company: text(true, 100), summary: text(true, 500) })) },
    inspectorProperty: 'heading',
    dataProperties: ['entries'],
    maxItems: 32,
    columns: { base: 1, tablet: 1, desktop: 1 },
    effects: ['scroll-reveal'],
  },
  'skill-matrix': {
    displayName: 'Skill matrix',
    category: 'content',
    defaultProps: { heading: 'Capabilities', groups: [] },
    emptyProps: { heading: '', groups: [] },
    fixtureProps: { heading: 'Capabilities', groups: [
      { name: 'Product craft', skills: ['Interaction systems', 'Prototyping', 'Design critique'] },
      { name: 'Engineering', skills: ['Vue and TypeScript', 'Frontend architecture', 'Performance'] },
    ] },
    propertySchemas: { heading: text(false, 100), groups: list(12, object({ name: text(true, 80), skills: list(20, text(true, 80)) })) },
    inspectorProperty: 'heading',
    dataProperties: ['groups'],
    maxItems: 12,
    columns: { base: 1, tablet: 2, desktop: 3 },
    effects: ['scroll-reveal', 'spotlight-surface'],
  },
  'note-list': {
    displayName: 'Note list',
    category: 'content',
    defaultProps: { heading: 'Notes', notes: [] },
    emptyProps: { heading: '', notes: [] },
    fixtureProps: { heading: 'Field notes', notes: [
      { slug: 'designing-for-recovery', title: 'Designing for recovery', excerpt: 'Reliable products make the next safe action obvious.', date: '2026-06-18' },
      { slug: 'interfaces-as-infrastructure', title: 'Interfaces as infrastructure', excerpt: 'What changes when a design system becomes operational software.', date: '2026-05-02' },
    ] },
    propertySchemas: { heading: text(false, 100), notes: list(40, object({ slug: text(true, 100), title: text(true, 140), excerpt: text(true, 400), date: text(false, 32) })) },
    inspectorProperty: 'heading',
    dataProperties: ['notes'],
    maxItems: 40,
    columns: { base: 1, tablet: 1, desktop: 1 },
    effects: ['scroll-reveal'],
  },
  'contact-panel': {
    displayName: 'Contact panel',
    category: 'interaction',
    defaultProps: { heading: 'Start a conversation', message: 'Tell me what you are working through.', links: [] },
    emptyProps: { heading: '', message: '', links: [] },
    fixtureProps: { heading: 'Start a conversation', message: 'I collaborate with teams on design systems, technical products, and ambitious prototypes.', links: [
      { label: 'Email', href: 'mailto:hello@example.com' },
      { label: 'GitHub', href: 'https://github.com/example' },
    ] },
    propertySchemas: { heading: text(false, 100), message: text(false, 500), links: list(12, object({ label: text(true, 40), href: text(true, 300) })) },
    inspectorProperty: 'heading',
    dataProperties: ['links'],
    maxItems: 12,
    columns: { base: 1, tablet: 2, desktop: 2 },
    effects: ['scroll-reveal', 'magnetic-pointer'],
  },
  'media-gallery': {
    displayName: 'Media gallery',
    category: 'media',
    defaultProps: { heading: 'Gallery', items: [] },
    emptyProps: { heading: '', items: [] },
    fixtureProps: { heading: 'Process gallery', items: [
      { id: 'systems-map', src: '/personal-site/assets/gallery-systems-map.svg', alt: 'Systems map made of connected modules', caption: 'Mapping dependencies before changing the interface.' },
      { id: 'prototype', src: '/personal-site/assets/gallery-prototype.svg', alt: 'Interface prototype on a blue canvas', caption: 'Testing hierarchy with a high-fidelity prototype.' },
    ] },
    propertySchemas: { heading: text(false, 100), items: list(30, object({ id: text(true, 80), src: asset(), alt: text(true, 180), caption: text(false, 300) })) },
    inspectorProperty: 'heading',
    dataProperties: ['items'],
    maxItems: 30,
    columns: { base: 1, tablet: 2, desktop: 3 },
    effects: ['scroll-reveal', 'image-distortion'],
    requiresAltText: true,
    performanceTier: 2,
  },
}

const descriptorMap = new Map<CoreComponentId, PersonalCoreComponentDescriptor>()

for (const id of CORE_COMPONENT_IDS) {
  const definition = definitions[id]
  const loader = loaders[id]
  const descriptor: PersonalCoreComponentDescriptor = {
    type: id,
    version: 1,
    nodeKind: 'component',
    allowedParents: ['layout.container', 'layout.stack', 'layout.slot'],
    slots: {},
    defaultProps: definition.defaultProps,
    propertySchemas: definition.propertySchemas,
    allowedEffects: definition.effects,
    accessibility: {
      label: definition.displayName,
      requiresAltText: definition.requiresAltText ?? false,
      keyboardOperable: true,
    },
    performanceTier: definition.performanceTier ?? 1,
    displayName: definition.displayName,
    category: definition.category,
    inspector: contentInspector(
      definition.inspectorProperty,
      definition.displayName,
      definition.propertySchemas[definition.inspectorProperty]!,
    ),
    preview: () => loader(),
    output: () => loader(),
    emptyProps: definition.emptyProps,
    fixtureProps: definition.fixtureProps,
    responsiveDefaults: { visibility: { base: true }, columns: definition.columns },
    dataInput: {
      acceptsBindings: true,
      properties: [...definition.dataProperties],
      maxItems: definition.maxItems,
    },
    theme: { usesSemanticTokens: true },
    effects: { staticFallback: true },
  }
  assertComponentDescriptor({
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
  descriptorMap.set(id, descriptor)
}

export function coreDescriptor(id: CoreComponentId): PersonalCoreComponentDescriptor {
  const descriptor = descriptorMap.get(id)
  if (descriptor === undefined) throw new Error(`Unknown personal-site core component ${id}`)
  const base = cloneComponentDescriptor({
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
  return {
    ...base,
    type: id,
    displayName: descriptor.displayName,
    category: descriptor.category,
    inspector: structuredClone(descriptor.inspector),
    preview: () => descriptor.preview(),
    output: () => descriptor.output(),
    emptyProps: structuredClone(descriptor.emptyProps),
    fixtureProps: structuredClone(descriptor.fixtureProps),
    responsiveDefaults: structuredClone(descriptor.responsiveDefaults),
    dataInput: structuredClone(descriptor.dataInput),
    theme: structuredClone(descriptor.theme),
    effects: structuredClone(descriptor.effects),
  }
}

/** Returns an independently owned snapshot suitable for package registration. */
export function personalCoreDescriptors(): PersonalCoreComponentDescriptor[] {
  return CORE_COMPONENT_IDS.map(coreDescriptor)
}
