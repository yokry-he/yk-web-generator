// @vitest-environment happy-dom

import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it } from 'vitest'

import {
  CORE_COMPONENT_IDS,
  coreDescriptor,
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
    expect(header.findAll('a').at(-1)?.attributes('href')).toBe('/')
  })
})
