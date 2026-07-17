// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'

import type { BuilderDocument, BuilderNode } from '../../core/types'
import { validateBuilderDocument } from '../../core/validation'
import { TemplatePackageProvider } from '../provider'
import BuilderCanvas from '../../canvas/BuilderCanvas.vue'
import { PERSONAL_THEMES } from './catalog/themes'
import { SEMANTIC_THEME_TOKENS } from './catalog/types'
import { createPersonalSitePackage, personalSiteCatalog } from './index'

interface CanonicalTemplate {
  id: string
  slug: string
  name: string
  description: string
  packageId: 'personal-site'
  packageVersion: string
  templateVersion: number
  defaultPresetId: string
  cover: { alt: string; componentType: string }
  recommendedThemeIds: string[]
  componentTypes: string[]
  effects: string[]
  document: BuilderDocument
}

interface MatrixResult {
  errors: string[]
  routes: string[]
  missingTokens: string[]
  horizontalOverflow: boolean
  renderedNodeIds: string[]
}

const templates = personalSiteCatalog.templates.map((metadata) => JSON.parse(readFileSync(
  resolve(process.cwd(), `../backend/internal/personalsite/catalog/templates/${metadata.slug}.json`),
  'utf8',
)) as CanonicalTemplate)
const requiredRoutes = personalSiteCatalog.pages.map((page) => page.route)

function collectNodeIds(root: BuilderNode): string[] {
  const ids: string[] = []
  const pending = [root]
  while (pending.length > 0) {
    const node = pending.pop()!
    ids.push(node.id)
    for (const children of Object.values(node.children)) pending.push(...children)
  }
  return ids
}

async function renderTemplateMatrixCell(
  template: CanonicalTemplate,
  theme: (typeof PERSONAL_THEMES)[number],
  viewportWidth: number,
): Promise<MatrixResult> {
  localStorage.clear()
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: query.includes('prefers-reduced-motion'),
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  }))
  const templatePackage = createPersonalSitePackage()
  const validationErrors = validateBuilderDocument(template.document, templatePackage.components)
  const Renderer = defineComponent({
    name: 'CanonicalPersonalSiteRenderer',
    setup: () => () => h('div', {
      'data-canonical-template': template.slug,
      style: { width: `${viewportWidth}px` },
    }, template.document.pages.map((page) => h(BuilderCanvas, {
      key: page.id,
      page,
      templatePackage,
      selectedNodeId: null,
      interactive: false,
      themeId: theme.id,
    }))),
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: requiredRoutes.map((path, index) => ({
      path,
      name: `matrix-route-${index}`,
      component: defineComponent({ render: () => null }),
    })),
  })
  await router.push('/')
  await router.isReady()
  const wrapper = mount(Renderer, {
    attachTo: document.body,
    global: { plugins: [router] },
  })
  await flushPromises()
  await nextTick()
  await flushPromises()

  const expectedNodeIds = template.document.pages.flatMap((page) => collectNodeIds(page.root))
  const renderedNodeIds = wrapper.findAll('[data-builder-node-id]').flatMap((node) => {
    const nodeId = node.attributes('data-builder-node-id')
    return nodeId === undefined ? [] : [nodeId]
  })
  const errors = validationErrors.map((error) => `${error.path}: ${error.message}`)
  errors.push(...wrapper.findAll('[role="alert"]').map((node) => node.text()))
  if (wrapper.findAll('[data-builder-output]').some((output) => output.attributes('data-theme') !== theme.id)) {
    errors.push(`theme ${theme.id} was not applied by the package runtime`)
  }
  for (const nodeId of expectedNodeIds) {
    if (!renderedNodeIds.includes(nodeId)) errors.push(`node ${nodeId} was not rendered`)
  }
  const result: MatrixResult = {
    errors,
    routes: template.document.pages.map((page) => page.routePath),
    missingTokens: SEMANTIC_THEME_TOKENS.filter((token) => theme.tokens[token].trim() === ''),
    // happy-dom has no layout engine. This is the explicit package output
    // contract; real scrollWidth measurement remains an OPEN browser gate.
    horizontalOverflow: templatePackage.catalog.output.horizontalOverflow !== 'contained' ||
      viewportWidth < templatePackage.catalog.output.minimumViewportWidth,
    renderedNodeIds,
  }
  wrapper.unmount()
  return result
}

for (const template of templates) {
  for (const theme of PERSONAL_THEMES) {
    it(`${template.slug} renders its complete eight-route tree under ${theme.id}`, async () => {
      const result = await renderTemplateMatrixCell(template, theme, 390)
      expect(result.errors).toEqual([])
      expect(result.routes).toEqual(requiredRoutes)
      expect(result.missingTokens).toEqual([])
      expect(result.horizontalOverflow).toBe(false)
      expect(new Set(result.renderedNodeIds)).toEqual(new Set(
        template.document.pages.flatMap((page) => collectNodeIds(page.root)),
      ))
    })
  }
}

describe('personal-site package integration', () => {
  it('registers once and returns independently owned package snapshots', () => {
    const provider = new TemplatePackageProvider([createPersonalSitePackage()])
    const first = provider.require('personal-site')
    const second = provider.require('personal-site')

    expect(first).not.toBe(second)
    expect(first.components).not.toBe(second.components)
    expect(first.editorComponents).not.toBe(second.editorComponents)
    expect(first.catalog).not.toBe(second.catalog)
    expect(first.catalog.themes[0]!.tokens).not.toBe(second.catalog.themes[0]!.tokens)
    expect(first.themeIds).toEqual(PERSONAL_THEMES.map((theme) => theme.id))
    expect(() => new TemplatePackageProvider([
      createPersonalSitePackage(),
      createPersonalSitePackage(),
    ])).toThrow('Duplicate template package ID personal-site')
  })

  it('exposes the complete package protocol without replacing legacy catalogs', () => {
    const packageSnapshot = createPersonalSitePackage()
    expect(packageSnapshot.catalog.pages.map((page) => page.route)).toEqual(requiredRoutes)
    expect(packageSnapshot.catalog.themes).toHaveLength(8)
    expect(packageSnapshot.catalog.presets).toHaveLength(3)
    expect(packageSnapshot.catalog.effects).toHaveLength(10)
    expect(packageSnapshot.catalog.assets).toHaveLength(8)
    expect(personalSiteCatalog.businessComponentIds).toHaveLength(20)
    expect(packageSnapshot.catalog.output).toEqual({
      routes: requiredRoutes,
      entry: 'src/main.ts',
      minimumViewportWidth: 320,
      horizontalOverflow: 'contained',
    })
  })

  it('mechanically gates trusted view metadata against canonical files', () => {
    for (const template of templates) {
      const metadata = personalSiteCatalog.templates.find((entry) => entry.id === template.id)
      expect(metadata).toMatchObject({
        id: template.id,
        slug: template.slug,
        name: template.name,
        description: template.description,
        packageId: template.packageId,
        packageVersion: template.packageVersion,
        templateVersion: template.templateVersion,
        cover: {
          alt: template.cover.alt,
          componentType: template.cover.componentType,
        },
        defaultPreset: { id: template.defaultPresetId },
        recommendedThemes: template.recommendedThemeIds.map((id) => ({
          id,
          name: PERSONAL_THEMES.find((theme) => theme.id === id)!.name,
        })),
        pages: template.document.pages.map((page) => ({
          key: page.key,
          route: page.routePath,
          title: page.title,
        })),
        componentTypes: template.componentTypes,
        effects: template.effects,
      })
      expect(metadata!.audience.trim()).not.toBe('')
      expect(metadata!.defaultPreset.name.trim()).not.toBe('')
    }
    expect(personalSiteCatalog.templates).toHaveLength(templates.length)
    expect(Object.isFrozen(personalSiteCatalog.themes)).toBe(true)
    expect(Object.isFrozen(personalSiteCatalog.themes[0]!.tokens)).toBe(true)
  })

  it('keeps canonical clone inputs independent for direct-use/edit flows', () => {
    const directUse = structuredClone(templates)
    const edit = structuredClone(templates)
    expect(directUse).toEqual(edit)
    expect(directUse).not.toBe(edit)
    expect(directUse[0]!.document).not.toBe(edit[0]!.document)
  })
})
