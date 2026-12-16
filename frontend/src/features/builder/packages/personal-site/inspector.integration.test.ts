// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { NSelect } from 'naive-ui'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { executeBuilderCommand, findBuilderNode, type PublicBuilderCommand } from '../../core/commands'
import type { BuilderDocument, BuilderEffectConfig, BuilderJsonValue } from '../../core/types'
import { validateBuilderDocument } from '../../core/validation'
import BuilderInspector from '../../inspector/BuilderInspector.vue'
import DataBindingField from '../../inspector/DataBindingField.vue'
import InspectorFieldControl from '../../inspector/InspectorField.vue'
import ResponsiveField from '../../inspector/ResponsiveField.vue'
import SchemaValueEditor from '../../inspector/SchemaValueEditor.vue'
import StructuredInspectorField from '../../inspector/StructuredInspectorField.vue'
import { PERSONAL_SITE_BUSINESS_COMPONENT_IDS } from './components/registry'
import { createPersonalSitePackage } from './index'

const representativeTypes = [
  'profile-summary', 'site-header', 'project-list', 'resume-timeline',
  'media-gallery', 'contact-panel', 'split-hero',
] as const
const canonicalTemplateRaw = readFileSync(resolve(
  process.cwd(), '../backend/internal/personalsite/catalog/templates/design-engineer-portfolio.json',
), 'utf8')

describe('personal-site real inspector integration', () => {
  function mountDescriptor(componentType: string) {
    const templatePackage = createPersonalSitePackage()
    const canonical = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    const document = structuredClone(canonical.document)
    const node = findBuilderNode(document, 'design-engineer-portfolio-home-02-profile-summary')!
    const descriptor = templatePackage.editorComponents.get(componentType)!
    node.componentType = componentType
    node.componentVersion = descriptor.version
    node.props = structuredClone(descriptor.defaultProps) as Record<string, BuilderJsonValue>
    node.responsive = { columns: { base: 1, tablet: 2, desktop: 3 } }
    node.effects = []
    node.bindings = {}
    node.visibility = { base: true }
    expect(validateBuilderDocument(document, templatePackage.components)).toEqual([])
    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage, selectedNodeId: node.id, breakpoint: 'desktop' },
    })
    return { descriptor, document, node, templatePackage, wrapper }
  }

  function assertLastCommandValid(context: ReturnType<typeof mountDescriptor>): PublicBuilderCommand {
    const command = context.wrapper.emitted('dispatch')?.at(-1)?.[0] as PublicBuilderCommand
    expect(command).toBeDefined()
    const result = executeBuilderCommand(context.document, context.templatePackage.components, command)
    expect(validateBuilderDocument(result.document, context.templatePackage.components)).toEqual([])
    return command
  }

  it.each(PERSONAL_SITE_BUSINESS_COMPONENT_IDS)('mounts %s and executes a representative schema command', async (componentType) => {
    const context = mountDescriptor(componentType)
    const scalar = context.wrapper.findAllComponents(InspectorFieldControl)
      .find((control) => control.props('field').target.type === 'UpdateProps')
    const structured = context.wrapper.findComponent(StructuredInspectorField)
    if (scalar !== undefined) scalar.vm.$emit('commit', scalar.props('modelValue'))
    else structured.vm.$emit('commit', structured.props('modelValue'))
    await context.wrapper.vm.$nextTick()
    expect(assertLastCommandValid(context).type).toBe('UpdateProps')
    context.wrapper.unmount()
  })

  it('executes every structured inspector category entry across the 20-component matrix', async () => {
    let executed = 0
    const expected = PERSONAL_SITE_BUSINESS_COMPONENT_IDS.reduce((total, componentType) =>
      total + createPersonalSitePackage().editorComponents.get(componentType)!.inspector
        .filter((field) => ['asset', 'object', 'list'].includes(field.kind)).length, 0)
    for (const componentType of PERSONAL_SITE_BUSINESS_COMPONENT_IDS) {
      const context = mountDescriptor(componentType)
      for (const control of context.wrapper.findAllComponents(StructuredInspectorField)) {
        control.vm.$emit('commit', control.props('modelValue'))
        await context.wrapper.vm.$nextTick()
        expect(assertLastCommandValid(context).type).toBe('UpdateProps')
        executed += 1
      }
      context.wrapper.unmount()
    }
    expect(PERSONAL_SITE_BUSINESS_COMPONENT_IDS).toHaveLength(20)
    expect(expected).toBe(23)
    expect(executed).toBe(23)
  })

  it('executes every binding inspector entry with a resolvable identity path', async () => {
    let executed = 0
    for (const componentType of PERSONAL_SITE_BUSINESS_COMPONENT_IDS) {
      const context = mountDescriptor(componentType)
      for (const control of context.wrapper.findAllComponents(DataBindingField)) {
        const option = control.props('options')[0]
        expect(option, `${componentType} binding has no resolvable option`).toBeDefined()
        control.vm.$emit('commit', option!.binding)
        await context.wrapper.vm.$nextTick()
        expect(assertLastCommandValid(context)).toMatchObject({
          type: 'BindDataSource', binding: option!.binding,
        })
        executed += 1
      }
      context.wrapper.unmount()
    }
    expect(executed).toBe(PERSONAL_SITE_BUSINESS_COMPONENT_IDS.length)
  })

  it('executes every declared effect inspector entry with a valid add command', async () => {
    let executed = 0
    const expected = PERSONAL_SITE_BUSINESS_COMPONENT_IDS.reduce((total, componentType) =>
      total + createPersonalSitePackage().editorComponents.get(componentType)!.allowedEffects.length, 0)
    for (const componentType of PERSONAL_SITE_BUSINESS_COMPONENT_IDS) {
      const context = mountDescriptor(componentType)
      const controls = context.wrapper.findAllComponents(InspectorFieldControl).filter((control) =>
        control.props('field').target.type === 'UpdateEffects')
      expect(controls).toHaveLength(context.descriptor.allowedEffects.length)
      for (const control of controls) {
        control.vm.$emit('commit', true)
        await context.wrapper.vm.$nextTick()
        expect(assertLastCommandValid(context).type).toBe('UpdateEffects')
        executed += 1
      }
      context.wrapper.unmount()
    }
    expect(expected).toBe(31)
    expect(executed).toBe(31)
  })

  it('filters direct asset options by canonical kind and rejects untrusted UpdateProps values', async () => {
    const sourcePackage = createPersonalSitePackage()
    const templatePackage = {
      ...sourcePackage,
      catalog: {
        ...sourcePackage.catalog,
        assets: [...sourcePackage.catalog.assets, {
          id: 'intro-video', path: '/personal-site/v1/assets/intro.mp4', kind: 'video' as const,
        }],
      },
    }
    const canonical = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    const document = structuredClone(canonical.document)
    const node = findBuilderNode(document, 'design-engineer-portfolio-home-02-profile-summary')!
    const descriptor = templatePackage.editorComponents.get('profile-summary')!
    node.componentType = descriptor.type
    node.componentVersion = descriptor.version
    node.props = structuredClone(descriptor.defaultProps) as Record<string, BuilderJsonValue>
    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage, selectedNodeId: node.id, breakpoint: 'desktop' },
    })
    const assetEditor = wrapper.findAllComponents(SchemaValueEditor)
      .find((editor) => editor.props('schema').kind === 'asset')!
    const select = assetEditor.findComponent(NSelect)
    expect(select.props('options')).toContainEqual({ label: 'profile-portrait', value: '/personal-site/v1/assets/profile-portrait.svg' })
    expect(select.props('options')).not.toContainEqual({ label: 'intro-video', value: '/personal-site/v1/assets/intro.mp4' })

    select.vm.$emit('update:value', '/personal-site/v1/assets/gallery-map.svg')
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('dispatch')).toHaveLength(1)
    const assetField = wrapper.findComponent(StructuredInspectorField)
    assetField.vm.$emit('commit', '/personal-site/v1/assets/unknown.svg')
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('dispatch')).toHaveLength(1)
  })

  it('filters nested list/object asset selectors by the child schema and validates their command', async () => {
    const sourcePackage = createPersonalSitePackage()
    const templatePackage = {
      ...sourcePackage,
      catalog: {
        ...sourcePackage.catalog,
        assets: [...sourcePackage.catalog.assets, {
          id: 'intro-video', path: '/personal-site/v1/assets/intro.mp4', kind: 'video' as const,
        }],
      },
    }
    const canonical = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    const document = structuredClone(canonical.document)
    const node = findBuilderNode(document, 'design-engineer-portfolio-home-02-profile-summary')!
    const descriptor = templatePackage.editorComponents.get('media-gallery')!
    node.componentType = descriptor.type
    node.componentVersion = descriptor.version
    node.props = {
      heading: 'Gallery',
      items: [{ id: 'one', src: '/personal-site/v1/assets/gallery-map.svg', alt: 'Map', caption: '' }],
    }
    node.effects = []
    node.bindings = {}
    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage, selectedNodeId: node.id, breakpoint: 'desktop' },
    })
    const assetEditor = wrapper.findAllComponents(SchemaValueEditor)
      .find((editor) => editor.props('schema').kind === 'asset')!
    const select = assetEditor.findComponent(NSelect)
    expect(select.props('options')).toContainEqual({ label: 'project-atlas', value: '/personal-site/v1/assets/project-atlas.svg' })
    expect(select.props('options')).not.toContainEqual({ label: 'intro-video', value: '/personal-site/v1/assets/intro.mp4' })

    select.vm.$emit('update:value', '/personal-site/v1/assets/project-atlas.svg')
    await wrapper.vm.$nextTick()
    const command = wrapper.emitted('dispatch')?.at(-1)?.[0] as PublicBuilderCommand
    expect(command).toMatchObject({
      type: 'UpdateProps',
      patch: { items: [{ id: 'one', src: '/personal-site/v1/assets/project-atlas.svg', alt: 'Map', caption: '' }] },
    })
    expect(() => executeBuilderCommand(document, templatePackage.components, command)).not.toThrow()
  })
  it.each(representativeTypes)('mounts and validates property, structured, responsive, visibility, and effect targets for %s', async (componentType) => {
    const templatePackage = createPersonalSitePackage()
    const canonical = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    const document = structuredClone(canonical.document)
    const node = findBuilderNode(document, 'design-engineer-portfolio-home-02-profile-summary')!
    const descriptor = templatePackage.editorComponents.get(componentType)!
    node.componentType = componentType
    node.componentVersion = descriptor.version
    node.props = structuredClone(descriptor.defaultProps) as Record<string, BuilderJsonValue>
    node.responsive = { columns: { base: 1, tablet: 2, desktop: 3 } }
    node.effects = []
    node.bindings = {}
    node.visibility = { base: true }

    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage, selectedNodeId: node.id, breakpoint: 'desktop' },
    })
    const controls = wrapper.findAllComponents(InspectorFieldControl)
    const prop = controls.find((control) => control.props('field').target.type === 'UpdateProps')!
    prop.vm.$emit('commit', prop.props('modelValue'))
    const structured = wrapper.findComponent(StructuredInspectorField)
    structured.vm.$emit('commit', structured.props('modelValue'))
    wrapper.findComponent(ResponsiveField).vm.$emit('commit', 'desktop', 2)
    controls.find((control) => control.props('field').target.type === 'UpdateVisibility')!.vm.$emit('commit', false)
    controls.find((control) => control.props('field').target.type === 'UpdateEffects')!.vm.$emit('commit', true)
    await wrapper.vm.$nextTick()

    expect((wrapper.emitted('dispatch') ?? []).map((event) => (event[0] as { type: string }).type)).toEqual([
      'UpdateProps', 'UpdateProps', 'UpdateResponsiveValue', 'UpdateVisibility', 'UpdateEffects',
    ])
  })

  it.each(['profile-summary', 'site-header', 'split-hero'] as const)('offers a resolvable identity binding for %s', async (componentType) => {
    const templatePackage = createPersonalSitePackage()
    const canonical = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    const document = structuredClone(canonical.document)
    const node = findBuilderNode(document, 'design-engineer-portfolio-home-02-profile-summary')!
    const descriptor = templatePackage.editorComponents.get(componentType)!
    node.componentType = componentType
    node.componentVersion = descriptor.version
    node.props = structuredClone(descriptor.defaultProps) as Record<string, BuilderJsonValue>
    node.bindings = {}

    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage, selectedNodeId: node.id, breakpoint: 'desktop' },
    })
    const binding = wrapper.findComponent(DataBindingField)
    const option = binding.props('options')[0]
    expect(option).toBeDefined()
    expect(option!.binding.sourceId).toBe('identity')
    expect(option!.binding.path.length).toBeGreaterThan(0)
    binding.vm.$emit('commit', option!.binding)
    await wrapper.vm.$nextTick()
    const bindingTarget = binding.props('field').target
    if (bindingTarget.type !== 'BindDataSource') throw new Error('expected binding target')

    expect(wrapper.emitted('dispatch')?.at(-1)?.[0]).toMatchObject({
      type: 'BindDataSource', nodeId: node.id,
      property: bindingTarget.property,
      binding: option!.binding,
    })
  })

  it('adds then removes every declared effect through its own control', async () => {
    const templatePackage = createPersonalSitePackage()
    const canonical = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    let document = structuredClone(canonical.document)
    const nodeId = 'design-engineer-portfolio-home-02-profile-summary'
    const descriptor = templatePackage.editorComponents.get('profile-summary')!
    const allowedEffects = descriptor.allowedEffects
    expect(allowedEffects.length).toBeGreaterThan(1)

    for (const effectId of allowedEffects) {
      const wrapper = mount(BuilderInspector, {
        props: { document, templatePackage, selectedNodeId: nodeId, breakpoint: 'desktop' },
      })
      const control = wrapper.findAllComponents(InspectorFieldControl)
        .find((candidate) => {
          const target = candidate.props('field').target
          return target.type === 'UpdateEffects' && target.effectId === effectId
        })!
      control.vm.$emit('commit', true)
      await wrapper.vm.$nextTick()
      const added = wrapper.emitted('dispatch')?.at(-1)?.[0] as { type: string; effects: BuilderEffectConfig[] }
      expect(added.type).toBe('UpdateEffects')
      expect(added.effects.map((effect) => effect.id)).toContain(effectId)

      document = structuredClone(document)
      findBuilderNode(document, nodeId)!.effects = structuredClone(added.effects)
      await wrapper.setProps({ document })
      control.vm.$emit('commit', false)
      await wrapper.vm.$nextTick()
      const removed = wrapper.emitted('dispatch')?.at(-1)?.[0] as { effects: BuilderEffectConfig[] }
      expect(removed.effects.map((effect) => effect.id)).not.toContain(effectId)
      document = structuredClone(document)
      findBuilderNode(document, nodeId)!.effects = structuredClone(removed.effects)
      wrapper.unmount()
    }
  })

  it('edits a nested media alt and asset path without a JSON textarea or synthetic alt property', async () => {
    const templatePackage = createPersonalSitePackage()
    const canonical = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    const document = structuredClone(canonical.document)
    const nodeId = 'design-engineer-portfolio-gallery-01-media-gallery'
    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage, selectedNodeId: nodeId, breakpoint: 'desktop' },
    })
    expect(wrapper.find('textarea').exists()).toBe(false)
    const editors = wrapper.findAllComponents(SchemaValueEditor)
    const alt = editors.find((editor) => editor.props('label') === 'alt')!
    alt.vm.$emit('update:modelValue', 'Updated project preview')
    await wrapper.vm.$nextTick()
    const altCommand = wrapper.emitted('dispatch')?.at(-1)?.[0] as { patch: { items: Array<Record<string, unknown>> } }
    expect(altCommand.patch.items[0]!.alt).toBe('Updated project preview')

    const src = editors.find((editor) => editor.props('label') === 'src')!
    const assetPath = templatePackage.catalog.assets[0]!.path
    src.vm.$emit('update:modelValue', assetPath)
    await wrapper.vm.$nextTick()
    const assetCommand = wrapper.emitted('dispatch')?.at(-1)?.[0] as { patch: { items: Array<Record<string, unknown>> } }
    expect(assetCommand.patch.items[0]!.src).toBe(assetPath)
  })

  it('moves a project ahead of its sibling in the saved command', async () => {
    const templatePackage = createPersonalSitePackage()
    const { document } = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    const id = 'design-engineer-portfolio-projects-02-project-list'
    const projects = findBuilderNode(document, id)!.props.projects as BuilderJsonValue[]
    const wrapper = mount(BuilderInspector, {props:{document, templatePackage, selectedNodeId:id, breakpoint:'desktop'}})
    const move = wrapper.findAll('button').find(button => button.text() === '下移' && !button.attributes('disabled'))
    await move!.trigger('click')
    const command = wrapper.emitted('dispatch')?.at(-1)?.[0] as PublicBuilderCommand
    expect(command).toMatchObject({ type:'UpdateProps', patch:{ projects:[projects[1], projects[0]] } })
    expect(() => executeBuilderCommand(document, templatePackage.components, command)).not.toThrow()
  })

  it('adds and removes structured list entries without mutating the input document', async () => {
    const templatePackage = createPersonalSitePackage()
    const canonical = JSON.parse(canonicalTemplateRaw) as { document: BuilderDocument }
    const document = structuredClone(canonical.document)
    const original = structuredClone(document)
    const nodeId = 'design-engineer-portfolio-projects-02-project-list'
    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage, selectedNodeId: nodeId, breakpoint: 'desktop' },
    })
    const field = wrapper.findAllComponents(StructuredInspectorField)
      .find((control) => control.props('field').kind === 'list')!
    await field.findAll('button').find((button) => button.text() === '添加')!.trigger('click')
    expect((wrapper.emitted('dispatch')?.at(-1)?.[0] as { patch: Record<string, unknown[]> }).patch.projects).toHaveLength(3)
    expect(document).toEqual(original)
  })
})
