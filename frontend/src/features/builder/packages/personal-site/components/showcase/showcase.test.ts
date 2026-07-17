// @vitest-environment happy-dom

import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'

import {
  PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
  personalSiteBusinessDescriptors,
} from '../registry'
import {
  SHOWCASE_COMPONENT_IDS,
  personalShowcaseDescriptors,
  showcaseDescriptor,
} from './descriptors'

const EXPECTED_SHOWCASE_IDS = [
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
] as const

describe('personal-site showcase component catalog', () => {
  it('locks the ten public showcase IDs', () => {
    expect(SHOWCASE_COMPONENT_IDS).toEqual(EXPECTED_SHOWCASE_IDS)
    expect(Object.isFrozen(SHOWCASE_COMPONENT_IDS)).toBe(true)
  })

  it.each(EXPECTED_SHOWCASE_IDS)(
    '%s owns the complete personal component contract and a static fallback',
    async (id) => {
      const descriptor = showcaseDescriptor(id)

      expect(descriptor).toMatchObject({
        type: id,
        version: 1,
        nodeKind: 'component',
        accessibility: { keyboardOperable: true },
        theme: { usesSemanticTokens: true },
        effects: { staticFallback: true },
        responsiveDefaults: { visibility: { base: true } },
        dataInput: { acceptsBindings: true },
      })
      expect(descriptor.allowedParents).toEqual([
        'layout.container',
        'layout.stack',
        'layout.slot',
      ])
      expect(descriptor.slots).toEqual({})
      expect(Object.keys(descriptor.defaultProps).sort()).toEqual(
        Object.keys(descriptor.propertySchemas).sort(),
      )
      expect(descriptor.inspector.length).toBeGreaterThan(0)
      expect(descriptor.allowedEffects.length).toBeGreaterThan(0)
      expect(descriptor.accessibility.label.trim()).not.toBe('')
      expect([1, 2, 3]).toContain(descriptor.performanceTier)
      expect(descriptor.preview).not.toBe(descriptor.output)

      const [preview, output] = await Promise.all([
        descriptor.preview(),
        descriptor.output(),
      ])
      expect(preview).toBe(output)

      const fixture = mount(preview, {
        props: descriptor.fixtureProps,
        global: { provide: { effectsEnabled: false } },
      })
      expect(fixture.text().trim().length).toBeGreaterThan(20)
      expect(fixture.get('[data-static-fallback]').attributes('data-showcase-component')).toBe(id)
      expect(fixture.find('canvas').exists()).toBe(false)
      expect(fixture.find('[data-empty-state]').exists()).toBe(false)

      const empty = mount(output, {
        props: descriptor.emptyProps,
        global: { provide: { effectsEnabled: false } },
      })
      expect(empty.get('[data-empty-state]').text().trim().length).toBeGreaterThan(10)
      expect(empty.get('[data-showcase-component]').attributes('aria-label')).toBe(
        descriptor.accessibility.label,
      )
    },
  )

  it('uses typed structured schemas for every repeatable showcase data set', () => {
    expect(showcaseDescriptor('project-wall-3d').propertySchemas.projects).toMatchObject({
      kind: 'list',
      item: { kind: 'object', fields: { imageAlt: { kind: 'text', required: true } } },
    })
    expect(showcaseDescriptor('interactive-career-timeline').propertySchemas.entries).toMatchObject({
      kind: 'list',
      item: { kind: 'object', fields: { role: { kind: 'text', required: true } } },
    })
    expect(showcaseDescriptor('contribution-heatmap').propertySchemas.weeks).toMatchObject({
      kind: 'list',
      item: { kind: 'object', fields: { count: { kind: 'number', min: 0 } } },
    })
  })

  it.each(EXPECTED_SHOWCASE_IDS)('%s provides a unique accessible name per instance', async (id) => {
    const descriptor = showcaseDescriptor(id)
    const component = await descriptor.output()
    const host = mount(defineComponent({
      setup: () => () => h('div', [
        h(component, descriptor.fixtureProps),
        h(component, descriptor.fixtureProps),
      ]),
    }), { global: { provide: { effectsEnabled: false } } })
    const [first, second] = host.findAll(`[data-showcase-component="${id}"]`)
    const firstTitle = first.attributes('aria-labelledby')
    const secondTitle = second.attributes('aria-labelledby')

    expect(firstTitle).toBeTruthy()
    expect(host.find(`#${CSS.escape(firstTitle!)}`).exists()).toBe(true)
    expect(secondTitle).toBeTruthy()
    expect(secondTitle).not.toBe(firstTitle)
  })

  it('keeps links, media, empty headings, and long content safe and accessible', async () => {
    const editorial = mount(await showcaseDescriptor('editorial-hero').output(), {
      props: {
        ...showcaseDescriptor('editorial-hero').fixtureProps,
        heading: '',
        cta: { label: 'Unsafe action', to: 'javascript:alert(1)' },
      },
    })
    expect(editorial.get('[data-showcase-component]').attributes('aria-label')).toBe('Editorial hero')
    expect(editorial.find('a').exists()).toBe(false)

    const gallery = mount(await showcaseDescriptor('fluid-photo-gallery').output(), {
      props: {
        ...showcaseDescriptor('fluid-photo-gallery').fixtureProps,
        heading: 'A heading that stays readable '.repeat(12),
        items: [{
          id: 'safe-photo',
          src: 'javascript:alert(1)',
          alt: 'Detailed workshop wall with sketches and material studies',
          width: 1200,
          height: 900,
          caption: 'A caption that can wrap without changing document semantics. '.repeat(8),
        }],
      },
    })
    expect(gallery.find('img').exists()).toBe(false)
    expect(gallery.find('[data-empty-state]').exists()).toBe(true)

    const safeGallery = mount(await showcaseDescriptor('fluid-photo-gallery').output(), {
      props: showcaseDescriptor('fluid-photo-gallery').fixtureProps,
    })
    for (const image of safeGallery.findAll('img')) {
      expect(image.attributes('alt')?.trim()).not.toBe('')
      expect(Number(image.attributes('width'))).toBeGreaterThan(0)
      expect(Number(image.attributes('height'))).toBeGreaterThan(0)
      expect(image.attributes('loading')).toBe('lazy')
      expect(image.attributes('decoding')).toBe('async')
    }

    const wallDescriptor = showcaseDescriptor('project-wall-3d')
    const wall = mount(await wallDescriptor.output(), {
      props: {
        ...wallDescriptor.fixtureProps,
        projects: [{
          id: 'missing-alt', slug: 'missing-alt', title: 'Readable project',
          summary: 'The project copy remains available.',
          image: '/personal-site/assets/gallery-prototype.svg', imageAlt: '', year: '2026',
        }],
      },
    })
    expect(wall.find('img').exists()).toBe(false)
    expect(wall.text()).toContain('Readable project')
  })

  it('returns independent descriptor snapshots and exactly twenty business component IDs with core', async () => {
    const first = showcaseDescriptor('bento-project-grid')
    const second = showcaseDescriptor('bento-project-grid')
    const firstList = personalShowcaseDescriptors()
    const secondList = personalShowcaseDescriptors()

    ;(first.defaultProps.projects as unknown[]).push({ polluted: true })
    first.allowedParents.push('layout.polluted')
    first.inspector[0]!.label = 'Polluted'
    first.fixtureProps.heading = 'Polluted'
    first.responsiveDefaults.columns.base = 99
    first.dataInput.properties.push('polluted')
    ;(first.theme as { usesSemanticTokens: boolean }).usesSemanticTokens = false
    ;(first.effects as { staticFallback: boolean }).staticFallback = false
    firstList[0]!.emptyProps.heading = 'Polluted'

    expect(second.defaultProps.projects).toEqual([])
    expect(second.allowedParents).not.toContain('layout.polluted')
    expect(second.inspector[0]!.label).not.toBe('Polluted')
    expect(second.fixtureProps.heading).toBe('Selected projects')
    expect(second.responsiveDefaults.columns.base).toBe(1)
    expect(second.dataInput.properties).not.toContain('polluted')
    expect(second.theme.usesSemanticTokens).toBe(true)
    expect(second.effects.staticFallback).toBe(true)
    expect(secondList[0]!.emptyProps.heading).toBe('')
    expect(firstList).not.toBe(secondList)
    expect(firstList[0]).not.toBe(secondList[0])

    expect(PERSONAL_SITE_BUSINESS_COMPONENT_IDS).toHaveLength(20)
    expect(new Set(PERSONAL_SITE_BUSINESS_COMPONENT_IDS).size).toBe(20)
    expect(personalSiteBusinessDescriptors().map((descriptor) => descriptor.type)).toEqual(
      PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
    )
  })
})
