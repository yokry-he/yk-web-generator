import type { Component } from 'vue'

import {
  assertComponentDescriptor,
  cloneComponentDescriptor,
  type ComponentPropertySchema,
} from '../../../../core/registry'
import type { BuilderJsonValue, ResponsiveValue } from '../../../../core/types'
import type { EditorComponentDescriptor, InspectorField } from '../../../types'

export const SHOWCASE_COMPONENT_IDS = Object.freeze([
  'editorial-hero',
  'split-hero',
  'scene-hero-3d',
  'project-wall-3d',
  'horizontal-case-gallery',
  'bento-project-grid',
  'interactive-career-timeline',
  'skill-constellation',
  'contribution-heatmap',
  'fluid-photo-gallery',
] as const)

export type ShowcaseComponentId = (typeof SHOWCASE_COMPONENT_IDS)[number]

export interface PersonalShowcaseComponentDescriptor extends EditorComponentDescriptor {
  type: ShowcaseComponentId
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
const number = (min: number, max: number): ComponentPropertySchema => ({ kind: 'number', min, max })
const object = (fields: Record<string, ComponentPropertySchema>): ComponentPropertySchema => ({
  kind: 'object',
  fields,
})
const list = (maxItems: number, item: ComponentPropertySchema): ComponentPropertySchema => ({
  kind: 'list',
  maxItems,
  item,
})

function headingInspector(label: string, schema: ComponentPropertySchema): InspectorField[] {
  if (schema.kind !== 'text') throw new Error(`${label} heading must use a text schema`)
  return [{
    kind: 'text',
    key: 'heading',
    label,
    required: schema.required,
    maxLength: schema.maxLength,
    group: 'content',
    capability: 'content',
    target: { type: 'UpdateProps', property: 'heading' },
  }]
}

const loaders = {
  'editorial-hero': () => import('./EditorialHero.vue').then((module) => module.default),
  'split-hero': () => import('./SplitHero.vue').then((module) => module.default),
  'scene-hero-3d': () => import('./SceneHero3d.vue').then((module) => module.default),
  'project-wall-3d': () => import('./ProjectWall3d.vue').then((module) => module.default),
  'horizontal-case-gallery': () => import('./HorizontalCaseGallery.vue').then((module) => module.default),
  'bento-project-grid': () => import('./BentoProjectGrid.vue').then((module) => module.default),
  'interactive-career-timeline': () => import('./InteractiveCareerTimeline.vue').then((module) => module.default),
  'skill-constellation': () => import('./SkillConstellation.vue').then((module) => module.default),
  'contribution-heatmap': () => import('./ContributionHeatmap.vue').then((module) => module.default),
  'fluid-photo-gallery': () => import('./FluidPhotoGallery.vue').then((module) => module.default),
} satisfies Record<ShowcaseComponentId, () => Promise<Component>>

interface ShowcaseDefinition {
  displayName: string
  category: PersonalShowcaseComponentDescriptor['category']
  defaultProps: Record<string, BuilderJsonValue>
  emptyProps: Record<string, BuilderJsonValue>
  fixtureProps: Record<string, BuilderJsonValue>
  propertySchemas: Record<string, ComponentPropertySchema>
  dataProperties: string[]
  maxItems: number
  columns: ResponsiveValue<number>
  effects: string[]
  requiresAltText?: boolean
  performanceTier: 1 | 2 | 3
}

const projectSchema = object({
  id: text(true, 80),
  slug: text(true, 100),
  title: text(true, 140),
  summary: text(true, 500),
  image: asset(),
  imageAlt: text(true, 180),
  year: text(false, 12),
})

const definitions: Record<ShowcaseComponentId, ShowcaseDefinition> = {
  'editorial-hero': {
    displayName: 'Editorial hero',
    category: 'content',
    defaultProps: { heading: 'Designing useful systems', summary: 'A focused introduction to a body of work.', cta: { label: 'View projects', to: '/projects' }, image: '/personal-site/assets/gallery-prototype.svg', imageAlt: 'Interface prototype arranged on a blue canvas' },
    emptyProps: { heading: '', summary: '', cta: { label: '', to: '' }, image: '', imageAlt: '' },
    fixtureProps: { heading: 'Digital products with a point of view', summary: 'I connect product strategy, interaction design, and engineering to make complex tools feel direct.', cta: { label: 'Explore selected work', to: '/projects' }, image: '/personal-site/assets/gallery-prototype.svg', imageAlt: 'Interface prototype arranged on a blue canvas' },
    propertySchemas: { heading: text(false, 140), summary: text(false, 420), cta: object({ label: text(false, 48), to: text(false, 180) }), image: asset(), imageAlt: text(true, 180) },
    dataProperties: ['heading', 'summary'], maxItems: 1,
    columns: { base: 1, tablet: 1, desktop: 1 }, effects: ['kinetic-heading', 'scroll-reveal'], requiresAltText: true, performanceTier: 1,
  },
  'split-hero': {
    displayName: 'Split hero',
    category: 'content',
    defaultProps: { heading: 'Clear thinking, carefully made', summary: 'Introduce the work beside a strong visual.', cta: { label: 'About me', to: '/about' }, image: '/personal-site/assets/gallery-systems-map.svg', imageAlt: 'Connected modules forming a systems map' },
    emptyProps: { heading: '', summary: '', cta: { label: '', to: '' }, image: '', imageAlt: '' },
    fixtureProps: { heading: 'I turn complicated workflows into calm products', summary: 'Research, systems thinking, and frontend craft come together in one hands-on practice.', cta: { label: 'Read my approach', to: '/about' }, image: '/personal-site/assets/gallery-systems-map.svg', imageAlt: 'Connected modules forming a systems map' },
    propertySchemas: { heading: text(false, 140), summary: text(false, 420), cta: object({ label: text(false, 48), to: text(false, 180) }), image: asset(), imageAlt: text(true, 180) },
    dataProperties: ['heading', 'summary'], maxItems: 1,
    columns: { base: 1, tablet: 2, desktop: 2 }, effects: ['scroll-reveal', 'magnetic-pointer'], requiresAltText: true, performanceTier: 1,
  },
  'scene-hero-3d': {
    displayName: 'Scene hero 3D',
    category: 'media',
    defaultProps: { heading: 'Spatial work, accessible first', summary: 'A poster remains visible before any optional scene loads.', poster: '/personal-site/assets/gallery-systems-map.svg', posterAlt: 'Layered spatial grid with connected project markers', hotspots: [] },
    emptyProps: { heading: '', summary: '', poster: '', posterAlt: '', hotspots: [] },
    fixtureProps: { heading: 'Explore a practice built across disciplines', summary: 'The static scene maps research, product design, and implementation as connected parts of the same work.', poster: '/personal-site/assets/gallery-systems-map.svg', posterAlt: 'Layered spatial grid with connected project markers', hotspots: [{ id: 'research', label: 'Research', detail: 'Finding the decision behind the request.' }, { id: 'systems', label: 'Systems', detail: 'Making patterns reusable without flattening the work.' }, { id: 'craft', label: 'Craft', detail: 'Building the final interaction with care.' }] },
    propertySchemas: { heading: text(false, 140), summary: text(false, 420), poster: asset(), posterAlt: text(true, 180), hotspots: list(8, object({ id: text(true, 80), label: text(true, 60), detail: text(true, 240) })) },
    dataProperties: ['hotspots'], maxItems: 8,
    columns: { base: 1, tablet: 1, desktop: 1 }, effects: ['particle-field', 'shader-gradient'], requiresAltText: true, performanceTier: 3,
  },
  'project-wall-3d': {
    displayName: 'Project wall 3D',
    category: 'media',
    defaultProps: { heading: 'Project wall', projects: [] },
    emptyProps: { heading: '', projects: [] },
    fixtureProps: { heading: 'A wall of selected work', projects: [
      { id: 'atlas', slug: 'atlas-platform', title: 'Atlas platform', summary: 'An investigation workspace for infrastructure teams.', image: '/personal-site/assets/gallery-prototype.svg', imageAlt: 'Atlas product interface prototype', year: '2026' },
      { id: 'signal', slug: 'signal-studio', title: 'Signal studio', summary: 'A shared canvas for understanding live systems.', image: '/personal-site/assets/gallery-systems-map.svg', imageAlt: 'Signal studio systems canvas', year: '2025' },
      { id: 'relay', slug: 'relay-research', title: 'Relay research', summary: 'A durable home for field observations and decisions.', image: '/personal-site/assets/gallery-prototype.svg', imageAlt: 'Relay research workspace', year: '2024' },
    ] },
    propertySchemas: { heading: text(false, 120), projects: list(18, projectSchema) },
    dataProperties: ['projects'], maxItems: 18,
    columns: { base: 1, tablet: 2, desktop: 3 }, effects: ['project-orbit', 'depth-tilt'], requiresAltText: true, performanceTier: 3,
  },
  'horizontal-case-gallery': {
    displayName: 'Horizontal case gallery',
    category: 'media',
    defaultProps: { heading: 'Case studies', cases: [] },
    emptyProps: { heading: '', cases: [] },
    fixtureProps: { heading: 'Case studies in sequence', cases: [
      { id: 'systems', slug: 'systems-at-scale', title: 'Systems at scale', summary: 'A component model that kept local product character intact.', image: '/personal-site/assets/gallery-systems-map.svg', imageAlt: 'Component system map', year: '2026' },
      { id: 'operations', slug: 'calmer-operations', title: 'Calmer operations', summary: 'A console designed around investigation instead of infrastructure.', image: '/personal-site/assets/gallery-prototype.svg', imageAlt: 'Operational product prototype', year: '2025' },
    ] },
    propertySchemas: { heading: text(false, 120), cases: list(16, projectSchema) },
    dataProperties: ['cases'], maxItems: 16,
    columns: { base: 1, tablet: 2, desktop: 2 }, effects: ['scroll-reveal'], requiresAltText: true, performanceTier: 2,
  },
  'bento-project-grid': {
    displayName: 'Bento project grid',
    category: 'content',
    defaultProps: { heading: 'Selected projects', projects: [] },
    emptyProps: { heading: '', projects: [] },
    fixtureProps: { heading: 'Selected projects', projects: [
      { id: 'atlas', slug: 'atlas-platform', title: 'Atlas platform', summary: 'Making infrastructure investigations easier to begin.', image: '/personal-site/assets/gallery-prototype.svg', imageAlt: 'Atlas investigation interface', year: '2026' },
      { id: 'signal', slug: 'signal-studio', title: 'Signal studio', summary: 'Seeing the whole system without losing the details.', image: '/personal-site/assets/gallery-systems-map.svg', imageAlt: 'Signal system map', year: '2025' },
      { id: 'relay', slug: 'relay-research', title: 'Relay research', summary: 'Connecting evidence to decisions across a product team.', image: '/personal-site/assets/gallery-prototype.svg', imageAlt: 'Relay research interface', year: '2024' },
    ] },
    propertySchemas: { heading: text(false, 120), projects: list(12, projectSchema) },
    dataProperties: ['projects'], maxItems: 12,
    columns: { base: 1, tablet: 2, desktop: 3 }, effects: ['spotlight-surface', 'depth-tilt'], requiresAltText: true, performanceTier: 2,
  },
  'interactive-career-timeline': {
    displayName: 'Interactive career timeline',
    category: 'interaction',
    defaultProps: { heading: 'Career timeline', entries: [] },
    emptyProps: { heading: '', entries: [] },
    fixtureProps: { heading: 'Experience shaped by building', entries: [
      { id: 'northstar', period: '2023-Now', role: 'Staff design engineer', company: 'Northstar Systems', summary: 'Leading product foundations while staying close to implementation.' },
      { id: 'fieldwork', period: '2020-2023', role: 'Senior product engineer', company: 'Fieldwork Collective', summary: 'Built research tools for distributed product teams.' },
      { id: 'independent', period: '2017-2020', role: 'Independent designer', company: 'Studio practice', summary: 'Partnered with small teams on early products and design systems.' },
    ] },
    propertySchemas: { heading: text(false, 120), entries: list(32, object({ id: text(true, 80), period: text(true, 40), role: text(true, 120), company: text(true, 120), summary: text(true, 500) })) },
    dataProperties: ['entries'], maxItems: 32,
    columns: { base: 1, tablet: 1, desktop: 1 }, effects: ['scroll-reveal'], performanceTier: 1,
  },
  'skill-constellation': {
    displayName: 'Skill constellation',
    category: 'interaction',
    defaultProps: { heading: 'Skill constellation', summary: 'A connected view of practical capabilities.', skills: [] },
    emptyProps: { heading: '', summary: '', skills: [] },
    fixtureProps: { heading: 'Capabilities that reinforce each other', summary: 'The useful work happens where strategy, interaction, and implementation overlap.', skills: [{ id: 'strategy', name: 'Product strategy', group: 'Direction' }, { id: 'systems', name: 'Design systems', group: 'Structure' }, { id: 'prototyping', name: 'Prototyping', group: 'Learning' }, { id: 'vue', name: 'Vue and TypeScript', group: 'Delivery' }, { id: 'accessibility', name: 'Accessibility', group: 'Quality' }] },
    propertySchemas: { heading: text(false, 120), summary: text(false, 420), skills: list(24, object({ id: text(true, 80), name: text(true, 100), group: text(true, 80) })) },
    dataProperties: ['skills'], maxItems: 24,
    columns: { base: 1, tablet: 2, desktop: 3 }, effects: ['spotlight-surface', 'magnetic-pointer'], performanceTier: 2,
  },
  'contribution-heatmap': {
    displayName: 'Contribution heatmap',
    category: 'content',
    defaultProps: { heading: 'Contribution rhythm', summary: 'A readable summary of work over time.', weeks: [] },
    emptyProps: { heading: '', summary: '', weeks: [] },
    fixtureProps: { heading: 'A steady practice, seen over time', summary: 'Each cell is labeled in text, so color is never the only way to understand the pattern.', weeks: [{ id: 'week-1', label: 'Week of June 1: 3 contributions', count: 3 }, { id: 'week-2', label: 'Week of June 8: 7 contributions', count: 7 }, { id: 'week-3', label: 'Week of June 15: 5 contributions', count: 5 }, { id: 'week-4', label: 'Week of June 22: 9 contributions', count: 9 }, { id: 'week-5', label: 'Week of June 29: 4 contributions', count: 4 }] },
    propertySchemas: { heading: text(false, 120), summary: text(false, 420), weeks: list(53, object({ id: text(true, 80), label: text(true, 160), count: number(0, 999) })) },
    dataProperties: ['weeks'], maxItems: 53,
    columns: { base: 4, tablet: 8, desktop: 12 }, effects: ['scroll-reveal'], performanceTier: 1,
  },
  'fluid-photo-gallery': {
    displayName: 'Fluid photo gallery',
    category: 'media',
    defaultProps: { heading: 'Photo gallery', summary: 'Images that keep their natural proportions.', items: [] },
    emptyProps: { heading: '', summary: '', items: [] },
    fixtureProps: { heading: 'Fragments from the process', summary: 'Material studies, interface experiments, and the working context behind finished projects.', items: [
      { id: 'map', src: '/personal-site/assets/gallery-systems-map.svg', alt: 'Systems map showing connected product modules', width: 1200, height: 900, caption: 'Mapping the relationships before changing the interface.' },
      { id: 'prototype', src: '/personal-site/assets/gallery-prototype.svg', alt: 'High-fidelity interface prototype on a blue canvas', width: 960, height: 1200, caption: 'Testing hierarchy with a working prototype.' },
      { id: 'details', src: '/personal-site/assets/profile-placeholder.svg', alt: 'Portrait placeholder beside a profile composition', width: 900, height: 900, caption: 'Checking how identity and project context share a page.' },
    ] },
    propertySchemas: { heading: text(false, 120), summary: text(false, 420), items: list(30, object({ id: text(true, 80), src: asset(), alt: text(true, 180), width: number(1, 10000), height: number(1, 10000), caption: text(false, 320) })) },
    dataProperties: ['items'], maxItems: 30,
    columns: { base: 1, tablet: 2, desktop: 3 }, effects: ['image-distortion'], requiresAltText: true, performanceTier: 2,
  },
}

const descriptorMap = new Map<ShowcaseComponentId, PersonalShowcaseComponentDescriptor>()

for (const id of SHOWCASE_COMPONENT_IDS) {
  const definition = definitions[id]
  const loader = loaders[id]
  const descriptor: PersonalShowcaseComponentDescriptor = {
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
    performanceTier: definition.performanceTier,
    displayName: definition.displayName,
    category: definition.category,
    inspector: headingInspector(definition.displayName, definition.propertySchemas.heading!),
    preview: () => loader(),
    output: () => loader(),
    emptyProps: definition.emptyProps,
    fixtureProps: definition.fixtureProps,
    responsiveDefaults: { visibility: { base: true }, columns: definition.columns },
    dataInput: { acceptsBindings: true, properties: [...definition.dataProperties], maxItems: definition.maxItems },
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

export function showcaseDescriptor(id: ShowcaseComponentId): PersonalShowcaseComponentDescriptor {
  const descriptor = descriptorMap.get(id)
  if (descriptor === undefined) throw new Error(`Unknown personal-site showcase component ${id}`)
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
export function personalShowcaseDescriptors(): PersonalShowcaseComponentDescriptor[] {
  return SHOWCASE_COMPONENT_IDS.map(showcaseDescriptor)
}
