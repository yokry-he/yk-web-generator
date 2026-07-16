// @vitest-environment happy-dom

import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NSelect, NSwitch } from 'naive-ui'

import { createBuilderFixture } from '../core/fixtures'
import { findBuilderNode } from '../core/commands'
import { createTestTemplatePackage } from '../packages/testPackage'
import type { InspectorField, TemplatePackage } from '../packages/types'
import BuilderInspector from './BuilderInspector.vue'
import InspectorFieldControl from './InspectorField.vue'
import ResponsiveField from './ResponsiveField.vue'
import {
  formatInspectorValue,
  inspectorValuesEqual,
  parseInspectorDraft,
  resolveResponsiveValue,
} from './value'

const numberField = {
  kind: 'number',
  key: 'gap',
  label: '间距',
  min: 0,
  max: 64,
  step: 0.1,
  group: 'layout',
  capability: 'layout',
  target: { type: 'UpdateProps', property: 'gap' },
} as const satisfies InspectorField

const textField = {
  kind: 'text',
  key: 'heading',
  label: '标题',
  required: true,
  maxLength: 120,
  group: 'content',
  capability: 'content',
  target: { type: 'UpdateProps', property: 'heading' },
} as const satisfies InspectorField

afterEach(() => {
  vi.useRealTimers()
})

describe('inspector value helpers', () => {
  it('strictly parses finite stepped numbers and rejects partial input', () => {
    expect(parseInspectorDraft(numberField, '0.3')).toEqual({ ok: true, value: 0.3 })
    expect(parseInspectorDraft(numberField, '12px')).toMatchObject({ ok: false })
    expect(parseInspectorDraft(numberField, '')).toMatchObject({ ok: false })
    expect(parseInspectorDraft(numberField, 'NaN')).toMatchObject({ ok: false })
    expect(parseInspectorDraft(numberField, 'Infinity')).toMatchObject({ ok: false })
    expect(parseInspectorDraft(numberField, '64.1')).toMatchObject({ ok: false })
  })

  it('parses text, select, and boolean values without mutating schemas', () => {
    const before = structuredClone(textField)
    expect(parseInspectorDraft(textField, '')).toMatchObject({ ok: false })
    expect(parseInspectorDraft(textField, '你好')).toEqual({ ok: true, value: '你好' })
    expect(formatInspectorValue(textField, '你好')).toBe('你好')
    expect(inspectorValuesEqual({ a: [1, true] }, { a: [1, true] })).toBe(true)
    expect(textField).toEqual(before)
  })

  it('resolves mobile, tablet, and desktop inheritance in order', () => {
    expect(resolveResponsiveValue({ base: 1, desktop: 3 }, 'tablet')).toEqual({
      value: 1,
      source: 'mobile',
      inherited: true,
    })
    expect(resolveResponsiveValue({ base: 1, tablet: 2 }, 'desktop')).toEqual({
      value: 2,
      source: 'tablet',
      inherited: true,
    })
    expect(resolveResponsiveValue({ base: 1 }, 'mobile')).toEqual({
      value: 1,
      source: 'mobile',
      inherited: false,
    })
  })
})

describe('InspectorField', () => {
  it('keeps invalid numeric input visible and emits no command', async () => {
    const wrapper = mount(InspectorFieldControl, { props: { field: numberField, modelValue: 16 } })
    const input = wrapper.get('input')
    await input.setValue('999')
    await input.trigger('blur')
    expect((input.element as HTMLInputElement).value).toBe('999')
    expect(wrapper.get('[role="alert"]').text()).toContain('0-64')
    expect(wrapper.emitted('commit')).toBeUndefined()
  })

  it('debounces text for 300ms and blur flushes without double emission', async () => {
    vi.useFakeTimers()
    const wrapper = mount(InspectorFieldControl, { props: { field: textField, modelValue: '旧标题' } })
    const input = wrapper.get('input')
    await input.setValue('新标题')
    await vi.advanceTimersByTimeAsync(299)
    expect(wrapper.emitted('commit')).toBeUndefined()
    await input.trigger('blur')
    expect(wrapper.emitted('commit')).toEqual([['新标题']])
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.emitted('commit')).toHaveLength(1)
  })

  it('does not emit again when blur follows a completed debounce', async () => {
    vi.useFakeTimers()
    const wrapper = mount(InspectorFieldControl, { props: { field: textField, modelValue: '旧标题' } })
    const input = wrapper.get('input')
    await input.setValue('新标题')
    await vi.advanceTimersByTimeAsync(300)
    expect(wrapper.emitted('commit')).toEqual([['新标题']])
    await input.trigger('blur')
    expect(wrapper.emitted('commit')).toHaveLength(1)
  })

  it('does not commit during IME composition and commits after composition ends', async () => {
    vi.useFakeTimers()
    const wrapper = mount(InspectorFieldControl, { props: { field: textField, modelValue: '旧' } })
    const input = wrapper.get('input')
    await input.trigger('compositionstart')
    await input.setValue('新')
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('commit')).toBeUndefined()
    await input.trigger('compositionend')
    await vi.advanceTimersByTimeAsync(300)
    expect(wrapper.emitted('commit')).toEqual([['新']])
  })

  it('commits select and boolean controls immediately', async () => {
    const select = mount(InspectorFieldControl, {
      props: {
        field: {
          kind: 'select', key: 'tone', label: '语气', options: [
            { label: '平静', value: 'calm' }, { label: '活力', value: 'bold' },
          ], group: 'content', capability: 'content',
          target: { type: 'UpdateProps', property: 'tone' },
        },
        modelValue: 'calm',
      },
    })
    select.findComponent(NSelect).vm.$emit('update:value', 'bold')
    await select.vm.$nextTick()
    expect(select.emitted('commit')).toEqual([['bold']])

    const toggle = mount(InspectorFieldControl, {
      props: {
        field: {
          kind: 'boolean', key: 'visible', label: '可见', group: 'accessibility',
          capability: 'content', target: { type: 'UpdateVisibility' },
        },
        modelValue: true,
      },
    })
    toggle.findComponent(NSwitch).vm.$emit('update:value', false)
    await toggle.vm.$nextTick()
    expect(toggle.emitted('commit')).toEqual([[false]])
  })

  it('uses external updates to safely resolve dirty draft conflicts', async () => {
    const wrapper = mount(InspectorFieldControl, { props: { field: textField, modelValue: '一' } })
    await wrapper.setProps({ modelValue: '二' })
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('二')
    await wrapper.get('input').setValue('本地无效'.repeat(20))
    await wrapper.setProps({ modelValue: '三' })
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('三')
    await wrapper.get('input').trigger('blur')
    expect(wrapper.emitted('commit')).toBeUndefined()
  })

  it('cancels a valid dirty draft when an external value wins the conflict', async () => {
    vi.useFakeTimers()
    const wrapper = mount(InspectorFieldControl, { props: { field: textField, modelValue: '当前' } })
    const input = wrapper.get('input')
    await input.setValue('待提交')
    await wrapper.setProps({ modelValue: '外部撤销值' })
    expect((input.element as HTMLInputElement).value).toBe('外部撤销值')
    await vi.runAllTimersAsync()
    await input.trigger('blur')
    expect(wrapper.emitted('commit')).toBeUndefined()
  })

  it('syncs focused clean drafts to external undo values without committing on blur', async () => {
    const wrapper = mount(InspectorFieldControl, { props: { field: textField, modelValue: '当前' } })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await wrapper.setProps({ modelValue: '撤销后' })
    expect((input.element as HTMLInputElement).value).toBe('撤销后')
    await input.trigger('blur')
    expect(wrapper.emitted('commit')).toBeUndefined()
  })

  it('clears pending timers on unmount', async () => {
    vi.useFakeTimers()
    const wrapper = mount(InspectorFieldControl, { props: { field: textField, modelValue: '旧' } })
    await wrapper.get('input').setValue('新')
    wrapper.unmount()
    await vi.runAllTimersAsync()
    expect(wrapper.emitted('commit')).toBeUndefined()
  })
})

describe('ResponsiveField', () => {
  it('labels inherited tablet values and clears an override semantically', async () => {
    const wrapper = mount(ResponsiveField, {
      props: { breakpoint: 'tablet', value: { base: 1, desktop: 3 }, field: numberField },
    })
    expect(wrapper.text()).toContain('继承移动端：1')
    await wrapper.get('[data-action="override"]').trigger('click')
    expect(wrapper.emitted('commit')).toEqual([['tablet', 1]])
    await wrapper.setProps({ value: { base: 1, tablet: 2, desktop: 3 } })
    await wrapper.get('[data-action="inherit"]').trigger('click')
    expect(wrapper.emitted('clear')).toEqual([['tablet']])
  })

  it('labels inherited desktop values from tablet', () => {
    const wrapper = mount(ResponsiveField, {
      props: { breakpoint: 'desktop', value: { base: 1, tablet: 2 }, field: numberField },
    })
    expect(wrapper.text()).toContain('继承平板：2')
  })
})

function packageWithInspector(fields: InspectorField[]): TemplatePackage {
  const templatePackage = createTestTemplatePackage()
  templatePackage.editorComponents.get('content.hero')!.inspector = fields
  return templatePackage
}

describe('BuilderInspector', () => {
  it('does not carry dirty drafts or timers across selected node identities', async () => {
    vi.useFakeTimers()
    const document = createBuilderFixture()
    const hero = findBuilderNode(document, 'hero-main')!
    const second = structuredClone(hero)
    second.id = 'hero-second'
    second.props.heading = '第二个标题'
    document.pages[0]!.root.children.default![0]!.children.default![0]!.children.default!.push(second)
    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage: packageWithInspector([textField]), selectedNodeId: 'hero-main', breakpoint: 'desktop' },
    })
    await wrapper.get('input').setValue('第一个草稿')
    await wrapper.setProps({ selectedNodeId: 'hero-second' })
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('第二个标题')
    await vi.runAllTimersAsync()
    expect(wrapper.emitted('dispatch')).toBeUndefined()

    await wrapper.get('input').setValue('无效'.repeat(100))
    await wrapper.setProps({ selectedNodeId: 'hero-main' })
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe(hero.props.heading)
    await wrapper.get('input').trigger('blur')
    expect(wrapper.emitted('dispatch')).toBeUndefined()
  })

  it('resets responsive drafts when breakpoint identity changes', async () => {
    vi.useFakeTimers()
    const document = createBuilderFixture()
    findBuilderNode(document, 'hero-main')!.responsive.gap = { base: 8, tablet: 10, desktop: 20 }
    const responsive = { ...numberField, key: 'responsive-gap', group: 'responsive', target: { type: 'UpdateResponsiveValue', property: 'gap' } } as const satisfies InspectorField
    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage: packageWithInspector([responsive]), selectedNodeId: 'hero-main', breakpoint: 'tablet' },
    })
    await wrapper.get('input').setValue('11')
    await wrapper.setProps({ breakpoint: 'desktop' })
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('20')
    await vi.runAllTimersAsync()
    await wrapper.get('input').trigger('blur')
    expect(wrapper.emitted('dispatch')).toBeUndefined()
  })

  it('groups fields and emits only prevalidated UpdateProps commands', async () => {
    const document = createBuilderFixture()
    const original = structuredClone(document)
    const wrapper = mount(BuilderInspector, {
      props: {
        document,
        templatePackage: packageWithInspector([textField, numberField]),
        selectedNodeId: 'hero-main',
        breakpoint: 'desktop',
      },
    })
    expect(wrapper.text()).toContain('内容')
    expect(wrapper.text()).toContain('布局')
    wrapper.findAllComponents(InspectorFieldControl)[0]!.vm.$emit('commit', '新标题')
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('dispatch')?.[0]?.[0]).toEqual({
      type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: '新标题' },
    })
    expect(document).toEqual(original)
  })

  it('maps all five declared targets and rejects commands that fail prevalidation', async () => {
    const document = createBuilderFixture()
    const hero = findBuilderNode(document, 'hero-main')!
    hero.responsive.gap = { base: 8, tablet: 10 }
    hero.effects = [{ id: 'reveal', enabled: true, intensity: 'low', options: {} }]
    const fields: InspectorField[] = [
      textField,
      { ...numberField, key: 'responsive-gap', group: 'responsive', target: { type: 'UpdateResponsiveValue', property: 'gap' } },
      { ...textField, key: 'binding', label: '绑定路径', group: 'data', required: false, target: { type: 'BindDataSource', property: 'heading', sourceId: 'profile' } },
      { kind: 'boolean', key: 'visible', label: '可见', group: 'accessibility', capability: 'content', target: { type: 'UpdateVisibility' } },
      { kind: 'select', key: 'intensity', label: '强度', group: 'motion', capability: 'content', options: [
        { label: '弱', value: 'low' }, { label: '中', value: 'medium' }, { label: '强', value: 'high' },
      ], target: { type: 'UpdateEffects', effectId: 'reveal', property: 'intensity' } },
    ]
    const wrapper = mount(BuilderInspector, {
      props: { document, templatePackage: packageWithInspector(fields), selectedNodeId: 'hero-main', breakpoint: 'tablet' },
    })
    const controls = wrapper.findAllComponents(InspectorFieldControl)
    const control = (label: string) => controls.find((candidate) => candidate.props('field').label === label)!
    control('标题').vm.$emit('commit', '更新')
    wrapper.findComponent(ResponsiveField).vm.$emit('commit', 'tablet', 12)
    control('绑定路径').vm.$emit('commit', 'name')
    control('可见').vm.$emit('commit', false)
    control('强度').vm.$emit('commit', 'medium')
    await wrapper.vm.$nextTick()
    expect((wrapper.emitted('dispatch') ?? []).map((event) => (event[0] as { type: string }).type)).toEqual([
      'UpdateProps', 'UpdateResponsiveValue', 'BindDataSource', 'UpdateVisibility', 'UpdateEffects',
    ])

    wrapper.findComponent(ResponsiveField).vm.$emit('clear', 'tablet')
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('dispatch')?.[5]?.[0]).toEqual({
      type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'gap', breakpoint: 'tablet', clear: true,
    })

    control('绑定路径').vm.$emit('commit', ' ')
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('dispatch')).toHaveLength(6)
    expect(wrapper.get('[role="alert"]').text()).toContain('无法应用')
  })

  it('uses exact descriptors and disables fields forbidden by capability policy', () => {
    const document = createBuilderFixture()
    const mismatch = packageWithInspector([numberField])
    mismatch.editorComponents.get('content.hero')!.version = 2
    const failed = mount(BuilderInspector, {
      props: { document, templatePackage: mismatch, selectedNodeId: 'hero-main', breakpoint: 'desktop' },
    })
    expect(failed.get('[role="alert"]').text()).toContain('组件版本不可用')

    const mobile = mount(BuilderInspector, {
      props: { document, templatePackage: packageWithInspector([numberField]), selectedNodeId: 'hero-main', breakpoint: 'mobile' },
    })
    expect(mobile.findComponent(InspectorFieldControl).props('disabled')).toBe(true)
    expect(mobile.text()).toContain('当前设备不支持布局编辑')
  })

  it('renders an accessible empty state when no node is selected', () => {
    const wrapper = mount(BuilderInspector, {
      props: { document: createBuilderFixture(), templatePackage: createTestTemplatePackage(), selectedNodeId: undefined, breakpoint: 'desktop' },
    })
    expect(wrapper.get('[role="status"]').text()).toContain('选择组件')
  })
})
