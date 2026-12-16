// @vitest-environment happy-dom

import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'

import editorialHeroSource from './EditorialHero.vue?raw'
import sceneHeroSource from './SceneHero3d.vue?raw'
import splitHeroSource from './SplitHero.vue?raw'
import {
  PERSONAL_SITE_BUSINESS_COMPONENT_IDS,
  personalSiteBusinessDescriptors,
} from '../registry'
import {
  SHOWCASE_COMPONENT_IDS,
  personalShowcaseDescriptors,
  showcaseDescriptor,
} from './descriptors'
import { safeProjectRoute } from './content'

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

function tagHierarchyFingerprint(element: Element): string {
  const children = Array.from(element.children).map(tagHierarchyFingerprint).join(',')
  return `${element.tagName.toLowerCase()}[${children}]`
}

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

  it('renders ten genuinely distinct semantic tag hierarchies', async () => {
    const fingerprints = await Promise.all(EXPECTED_SHOWCASE_IDS.map(async (id) => {
      const descriptor = showcaseDescriptor(id)
      const wrapper = mount(await descriptor.output(), { props: descriptor.fixtureProps })
      return tagHierarchyFingerprint(wrapper.get('[data-showcase-component]').element)
    }))

    expect(new Set(fingerprints).size).toBe(EXPECTED_SHOWCASE_IDS.length)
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

  it('centralizes safe project routes and treats malformed slugs as non-interactive text', async () => {
    expect(safeProjectRoute('atlas platform')).toBe('/projects/atlas%20platform')
    expect(safeProjectRoute('\uD800')).toBeUndefined()

    for (const [id, property] of [
      ['project-wall-3d', 'projects'],
      ['horizontal-case-gallery', 'cases'],
      ['bento-project-grid', 'projects'],
    ] as const) {
      const descriptor = showcaseDescriptor(id)
      const source = (descriptor.fixtureProps[property] as Array<Record<string, unknown>>)[0]!
      const component = await descriptor.output()
      let wrapper: ReturnType<typeof mount> | undefined
      expect(() => {
        wrapper = mount(component, {
          props: {
            heading: 'Safe projects',
            [property]: [{ ...source, slug: '\uD800' }],
          },
        })
      }).not.toThrow()
      expect(wrapper!.find('a').exists()).toBe(false)
      expect(wrapper!.text()).toContain(source.title)
    }
  })

  it('uses neutral text for arbitrary career periods instead of false time semantics', async () => {
    const descriptor = showcaseDescriptor('interactive-career-timeline')
    const wrapper = mount(await descriptor.output(), {
      props: {
        heading: 'Career',
        entries: [{
          id: 'ongoing', period: 'Recently and ongoing', role: 'Design engineer',
          company: 'Independent practice', summary: 'Building accessible product systems.',
        }],
      },
    })

    expect(wrapper.find('time').exists()).toBe(false)
    expect(wrapper.get('.career-timeline__period').element.tagName).toBe('SPAN')
  })

  it('keeps maximum scene hotspot content in normal flow on narrow viewports', async () => {
    const descriptor = showcaseDescriptor('scene-hero-3d')
    const hotspots = Array.from({ length: 8 }, (_, index) => ({
      id: `hotspot-${index}`,
      label: `Capability ${index}`,
      detail: `${index}`.repeat(240),
    }))
    const wrapper = mount(await descriptor.output(), {
      props: { ...descriptor.fixtureProps, hotspots },
    })

    expect(wrapper.findAll('.scene-hero__hotspot')).toHaveLength(8)
    expect(wrapper.text()).toContain(hotspots[7]!.detail)
    expect(sceneHeroSource).toMatch(/\.scene-hero__legend\s*\{[^}]*position:\s*static/s)
    expect(sceneHeroSource).toMatch(/@container site-page \(min-width:\s*64rem\)[\s\S]*\.scene-hero__legend\s*\{[^}]*position:\s*absolute/s)
    expect(sceneHeroSource).toMatch(/\.scene-hero__legend\s*\{[^}]*overflow-y:\s*auto/s)
  })

  it('makes a scrollable scene legend keyboard reachable without adding an empty tab stop', async () => {
    const descriptor = showcaseDescriptor('scene-hero-3d')
    const component = await descriptor.output()
    const populated = mount(component, {
      props: {
        ...descriptor.fixtureProps,
        hotspots: [{ id: 'detail', label: 'Detail', detail: 'A long scene detail.' }],
      },
    })
    const legend = populated.get('.scene-hero__legend')

    expect(legend.attributes('tabindex')).toBe('0')
    expect(legend.attributes('role')).toBe('region')
    expect(legend.attributes('aria-label')).toBe('Scene details')
    expect(sceneHeroSource).toMatch(/\.scene-hero__legend:focus-visible\s*\{[^}]*outline:/s)

    const empty = mount(component, {
      props: { ...descriptor.fixtureProps, hotspots: [] },
    })
    expect(empty.find('.scene-hero__legend').exists()).toBe(false)
    expect(empty.find('[tabindex="0"]').exists()).toBe(false)
  })

  it.each([
    ['editorial', editorialHeroSource, '.editorial-hero__link'],
    ['split', splitHeroSource, '.split-hero__link'],
  ])('allows a 48-character unbroken %s CTA to wrap at 320px', async (_name, source, selector) => {
    expect(source).toMatch(new RegExp(`\\${selector}\\s*\\{[^}]*max-width:\\s*100%`, 's'))
    expect(source).toMatch(new RegExp(`\\${selector}\\s*\\{[^}]*box-sizing:\\s*border-box`, 's'))
    expect(source).toMatch(new RegExp(`\\${selector}\\s*\\{[^}]*white-space:\\s*normal`, 's'))
    expect(source).toMatch(new RegExp(`\\${selector}\\s*\\{[^}]*overflow-wrap:\\s*anywhere`, 's'))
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
