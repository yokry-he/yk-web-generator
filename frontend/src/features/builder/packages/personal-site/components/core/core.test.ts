// @vitest-environment happy-dom

import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it } from 'vitest'

import {
  CORE_COMPONENT_IDS,
  coreDescriptor,
  personalCoreDescriptors,
} from './descriptors'

const EXPECTED_CORE_IDS = [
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
] as const

function testRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<main />' } },
      { path: '/:pathMatch(.*)*', component: { template: '<main />' } },
    ],
  })
}

describe('personal-site core component catalog', () => {
  it('locks the ten public core IDs', () => {
    expect(CORE_COMPONENT_IDS).toEqual(EXPECTED_CORE_IDS)
    expect(Object.isFrozen(CORE_COMPONENT_IDS)).toBe(true)
  })

  it.each(EXPECTED_CORE_IDS)(
    '%s owns a complete editor, runtime, and fallback contract',
    async (id) => {
      const descriptor = coreDescriptor(id)

      expect(descriptor.type).toBe(id)
      expect(descriptor.version).toBe(1)
      expect(descriptor.nodeKind).toBe('component')
      expect(descriptor.allowedParents.length).toBeGreaterThan(0)
      expect(descriptor.slots).toEqual({})
      expect(Object.keys(descriptor.defaultProps).sort()).toEqual(
        Object.keys(descriptor.propertySchemas).sort(),
      )
      expect(descriptor.inspector.length).toBeGreaterThan(0)
      expect(descriptor.responsiveDefaults).toMatchObject({
        visibility: { base: true },
      })
      expect(descriptor.dataInput).toMatchObject({
        acceptsBindings: true,
        maxItems: expect.any(Number),
      })
      expect(descriptor.theme.usesSemanticTokens).toBe(true)
      expect(descriptor.effects.staticFallback).toBe(true)
      expect(descriptor.allowedEffects.length).toBeGreaterThan(0)
      expect([1, 2, 3]).toContain(descriptor.performanceTier)
      expect(descriptor.accessibility.label).not.toBe('')
      expect(descriptor.accessibility.keyboardOperable).toBe(true)
      expect(descriptor.preview).not.toBe(descriptor.output)

      const [preview, output] = await Promise.all([
        descriptor.preview(),
        descriptor.output(),
      ])
      expect(preview).toBe(output)

      const empty = mount(preview, {
        props: descriptor.emptyProps,
        global: { plugins: [testRouter()] },
      })
      expect(empty.find('[data-empty-state]').exists()).toBe(true)
      expect(empty.text().trim().length).toBeGreaterThan(0)

      const omittedOptionalProps = mount(preview, {
        global: { plugins: [testRouter()] },
      })
      expect(omittedOptionalProps.find('[data-empty-state]').exists()).toBe(true)

      const fixture = mount(output, {
        props: descriptor.fixtureProps,
        global: { plugins: [testRouter()] },
      })
      expect(fixture.text().trim().length).toBeGreaterThan(20)
      expect(fixture.find('[data-empty-state]').exists()).toBe(false)
      expect(fixture.find('[data-core-component]').attributes('data-core-component')).toBe(id)
    },
  )

  it('uses typed structured schemas for repeatable content', () => {
    const projectSchema = coreDescriptor('project-list').propertySchemas.projects
    const timelineSchema = coreDescriptor('resume-timeline').propertySchemas.entries
    const contactSchema = coreDescriptor('contact-panel').propertySchemas.links

    expect(projectSchema).toMatchObject({
      kind: 'list',
      maxItems: 24,
      item: { kind: 'object', fields: { title: { kind: 'text' } } },
    })
    expect(timelineSchema).toMatchObject({ kind: 'list', maxItems: 32 })
    expect(contactSchema).toMatchObject({ kind: 'list', maxItems: 12 })
  })

  it('renders internal navigation with router links and external links safely', async () => {
    const header = mount(await coreDescriptor('site-header').output(), {
      props: coreDescriptor('site-header').fixtureProps,
      global: { plugins: [testRouter()] },
    })
    const contact = mount(await coreDescriptor('contact-panel').output(), {
      props: coreDescriptor('contact-panel').fixtureProps,
      global: { plugins: [testRouter()] },
    })

    expect(header.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/',
      '/',
      '/projects',
      '/notes',
      '/contact',
    ])
    expect(contact.get('a[target="_blank"]').attributes('rel')).toContain('noopener')
    expect(contact.html()).not.toContain('v-html')
  })

  it('drops unsafe contact protocols and normalizes non-route navigation', async () => {
    const contact = mount(await coreDescriptor('contact-panel').output(), {
      props: {
        heading: 'Contact',
        message: 'Use a safe channel.',
        links: [{ label: 'Unsafe', href: 'javascript:alert(1)' }],
      },
      global: { plugins: [testRouter()] },
    })
    const header = mount(await coreDescriptor('site-header').output(), {
      props: { brand: 'Lin Chen', navItems: [{ label: 'External', to: '//example.com' }] },
      global: { plugins: [testRouter()] },
    })

    expect(contact.find('a').exists()).toBe(false)
    expect(contact.find('[data-empty-state]').exists()).toBe(true)
    expect(header.findAll('a').at(-1)?.attributes('href')).toBe('/')
  })

  it('returns fully independent descriptor snapshots and loader wrappers', () => {
    const first = coreDescriptor('project-list')
    const second = coreDescriptor('project-list')
    const firstList = personalCoreDescriptors()
    const secondList = personalCoreDescriptors()
    const firstSchema = first.propertySchemas.projects
    if (firstSchema?.kind !== 'list' || firstSchema.item.kind !== 'object') throw new Error('project schema fixture changed')

    ;(first.defaultProps.projects as unknown[]).push({ polluted: true })
    firstSchema.item.fields.title = { kind: 'boolean' }
    first.inspector[0]!.label = 'Polluted'
    if (first.inspector[0]!.target.type === 'UpdateProps') first.inspector[0]!.target.property = 'polluted'
    first.responsiveDefaults.columns.base = 99
    first.dataInput.properties.push('polluted')
    first.accessibility.label = 'Polluted'
    first.allowedParents.push('layout.polluted')
    first.fixtureProps.heading = 'Polluted'
    ;(first.theme as { usesSemanticTokens: boolean }).usesSemanticTokens = false
    ;(first.effects as { staticFallback: boolean }).staticFallback = false
    firstList[0]!.emptyProps.brand = 'Polluted'

    expect(second.defaultProps.projects).toEqual([])
    expect(second.propertySchemas.projects).toMatchObject({ item: { fields: { title: { kind: 'text' } } } })
    expect(second.inspector[0]!.label).not.toBe('Polluted')
    expect(second.inspector[0]!.target).toMatchObject({ property: 'heading' })
    expect(second.responsiveDefaults.columns.base).toBe(1)
    expect(second.dataInput.properties).not.toContain('polluted')
    expect(second.accessibility.label).toBe('Project list')
    expect(second.allowedParents).not.toContain('layout.polluted')
    expect(second.fixtureProps.heading).toBe('Selected work')
    expect(second.theme.usesSemanticTokens).toBe(true)
    expect(second.effects.staticFallback).toBe(true)
    expect(secondList[0]!.emptyProps.brand).toBe('')
    expect(first).not.toBe(second)
    expect(first.preview).not.toBe(second.preview)
    expect(first.output).not.toBe(second.output)
    expect(firstList).not.toBe(secondList)
    expect(firstList[0]).not.toBe(secondList[0])
  })

  it.each([
    'profile-summary',
    'project-list',
    'case-study',
    'resume-timeline',
    'skill-matrix',
    'note-list',
    'contact-panel',
    'media-gallery',
  ] as const)('%s owns a unique accessible region name', async (id) => {
    const descriptor = coreDescriptor(id)
    const component = await descriptor.output()
    const host = mount(defineComponent({
      setup: () => () => h('div', [
        h(component, descriptor.fixtureProps),
        h(component, descriptor.fixtureProps),
      ]),
    }), { global: { plugins: [testRouter()] } })
    const [firstRegion, secondRegion] = host.findAll(`[data-core-component="${id}"]`)
    const firstTitleId = firstRegion.attributes('aria-labelledby')
    const secondTitleId = secondRegion.attributes('aria-labelledby')

    expect(firstTitleId).toBeTruthy()
    expect(host.find(`#${CSS.escape(firstTitleId!)}`).exists()).toBe(true)
    expect(secondTitleId).toBeTruthy()
    expect(secondTitleId).not.toBe(firstTitleId)

    const empty = mount(component, { props: descriptor.emptyProps, global: { plugins: [testRouter()] } })
    const emptyRegion = empty.get(`[data-core-component="${id}"]`)
    expect(emptyRegion.attributes('aria-labelledby')).toBeUndefined()
    expect(emptyRegion.attributes('aria-label')).toBe(descriptor.accessibility.label)

    const titleProperty = id === 'profile-summary' ? 'name' : id === 'case-study' ? 'title' : 'heading'
    const blankTitle = mount(component, {
      props: { ...descriptor.fixtureProps, [titleProperty]: '' },
      global: { plugins: [testRouter()] },
    })
    const blankTitleRegion = blankTitle.get(`[data-core-component="${id}"]`)
    expect(blankTitleRegion.attributes('aria-labelledby')).toBeUndefined()
    expect(blankTitleRegion.attributes('aria-label')).toBe(descriptor.accessibility.label)
  })

  it('uses machine-readable dates and honest content semantics', async () => {
    const notes = mount(await coreDescriptor('note-list').output(), {
      props: coreDescriptor('note-list').fixtureProps,
      global: { plugins: [testRouter()] },
    })
    const resume = mount(await coreDescriptor('resume-timeline').output(), {
      props: coreDescriptor('resume-timeline').fixtureProps,
      global: { plugins: [testRouter()] },
    })
    const projects = mount(await coreDescriptor('project-list').output(), {
      props: coreDescriptor('project-list').fixtureProps,
      global: { plugins: [testRouter()] },
    })

    expect(notes.get('time').attributes('datetime')).toBe('2026-06-18')
    expect(resume.find('time').exists()).toBe(false)
    expect(projects.findAll('h3')).toHaveLength(2)
  })
})
