// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import BuilderEditorView from './BuilderEditorView.vue'

it('labels the standalone workspace with its document', () => {
  const wrapper = mount(BuilderEditorView, { props: { documentId: 'bdoc_route_test' } })
  expect(wrapper.get('[data-testid="builder-workspace"]').attributes('aria-label')).toBe('页面搭建器')
  expect(wrapper.text()).toContain('bdoc_route_test')
})
