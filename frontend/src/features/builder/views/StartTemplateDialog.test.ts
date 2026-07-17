// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BuilderApiError, type BuilderApiClient, type TemplateSummary } from '../api/types'
import StartTemplateDialog from './StartTemplateDialog.vue'

function template(id = 'btpl_start'): TemplateSummary {
  return {
    id,
    templatePackageId: 'personal-site',
    kind: 'official',
    name: '个人主页',
    slug: 'personal-home',
    status: 'published',
    currentVersionNumber: 3,
    createdAt: '2026-07-15T09:00:00Z',
    updatedAt: '2026-07-15T09:00:00Z',
  }
}

function cloneResult(documentId = 'bdoc_created') {
  return {
    project: { id: 'project-created' },
    document: { document: { id: documentId } },
    requestId: 'req_clone',
  } as never
}

function mountDialog(options: {
  cloneTemplate?: BuilderApiClient['cloneTemplate']
  keys?: string[]
  selectedTemplate?: TemplateSummary
  returnFocus?: HTMLElement
} = {}) {
  const cloneTemplate = options.cloneTemplate ?? vi.fn(async () => cloneResult())
  const keys = options.keys ?? ['clone-key-1']
  let keyIndex = 0
  const replaceRoute = vi.fn(async () => undefined)
  const wrapper = mount(StartTemplateDialog, {
    attachTo: document.body,
    props: {
      show: true,
      template: options.selectedTemplate ?? template(),
      cloneTemplate,
      replaceRoute,
      createOperationKey: () => keys[keyIndex++] ?? keys.at(-1)!,
      returnFocus: options.returnFocus,
    },
    global: {
      stubs: { teleport: true },
    },
  })
  return { wrapper, cloneTemplate, replaceRoute }
}

function button(wrapper: ReturnType<typeof mount> , label: string) {
  const match = wrapper.findAll('button').find((item) => item.text().includes(label))
  if (match === undefined) throw new Error(`Missing button: ${label}`)
  return match
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('StartTemplateDialog', () => {
  it('clones once, disables both destinations while pending, and replaces the editor route', async () => {
    let resolveClone!: (value: ReturnType<typeof cloneResult>) => void
    const cloneTemplate = vi.fn(() => new Promise<ReturnType<typeof cloneResult>>((resolve) => { resolveClone = resolve }))
    const { wrapper, replaceRoute } = mountDialog({ cloneTemplate })
    await wrapper.get('input').setValue('我的站点')

    await Promise.all([
      button(wrapper, '创建并编辑').trigger('click'),
      button(wrapper, '直接使用').trigger('click'),
    ])

    expect(cloneTemplate).toHaveBeenCalledTimes(1)
    expect(button(wrapper, '创建并编辑').attributes('disabled')).toBeDefined()
    expect(button(wrapper, '直接使用').attributes('disabled')).toBeDefined()
    resolveClone(cloneResult())
    await flushPromises()

    expect(cloneTemplate).toHaveBeenCalledWith(
      'btpl_start',
      { versionNumber: 3, projectName: '我的站点' },
      'clone-key-1',
    )
    expect(replaceRoute).toHaveBeenCalledWith('edit', 'bdoc_created')
  })

  it('uses the same clone operation for direct use and replaces the named projects route', async () => {
    const { wrapper, replaceRoute, cloneTemplate } = mountDialog()
    await wrapper.get('input').setValue('项目中心站点')
    await button(wrapper, '直接使用').trigger('click')
    await flushPromises()

    expect(cloneTemplate).toHaveBeenCalledTimes(1)
    expect(replaceRoute).toHaveBeenCalledWith('projects', 'bdoc_created')
  })

  it('retries with the frozen payload and key, then restarts with editable fields and a new key', async () => {
    const cloneTemplate = vi
      .fn()
      .mockRejectedValueOnce(new BuilderApiError(503, 'unavailable', 'internal sql path', 'req_retry'))
      .mockRejectedValueOnce(new BuilderApiError(503, 'unavailable', 'internal sql path', 'req_retry'))
      .mockRejectedValueOnce(new BuilderApiError(503, 'unavailable', 'internal sql path', 'req_next'))
    const { wrapper } = mountDialog({ cloneTemplate, keys: ['clone-key-1', 'clone-key-2'] })
    await wrapper.get('input').setValue('冻结名称')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()

    expect(wrapper.get('input').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).not.toContain('internal sql path')
    expect(wrapper.text()).toContain('请求编号：req_retry')
    await button(wrapper, '重试').trigger('click')
    await flushPromises()
    expect(cloneTemplate.mock.calls.slice(0, 2)).toEqual([
      ['btpl_start', { versionNumber: 3, projectName: '冻结名称' }, 'clone-key-1'],
      ['btpl_start', { versionNumber: 3, projectName: '冻结名称' }, 'clone-key-1'],
    ])

    await button(wrapper, '修改后重新开始').trigger('click')
    await wrapper.get('input').setValue('新名称')
    await button(wrapper, '直接使用').trigger('click')
    await flushPromises()
    expect(cloneTemplate.mock.calls[2]).toEqual([
      'btpl_start',
      { versionNumber: 3, projectName: '新名称' },
      'clone-key-2',
    ])
  })

  it('ignores late success after close or a template change and returns focus', async () => {
    const resolvers: Array<(value: ReturnType<typeof cloneResult>) => void> = []
    const cloneTemplate = vi.fn(() => new Promise<ReturnType<typeof cloneResult>>((resolve) => resolvers.push(resolve)))
    const trigger = document.createElement('button')
    document.body.append(trigger)
    const { wrapper, replaceRoute } = mountDialog({ cloneTemplate, returnFocus: trigger })
    await wrapper.get('input').setValue('旧操作')
    await button(wrapper, '创建并编辑').trigger('click')
    await wrapper.setProps({ show: false })
    await nextTick()
    expect(document.activeElement).toBe(trigger)
    resolvers[0]!(cloneResult('bdoc_late_close'))
    await flushPromises()
    expect(replaceRoute).not.toHaveBeenCalled()

    await wrapper.setProps({ show: true, template: template('btpl_next') })
    await wrapper.get('input').setValue('新模板操作')
    await button(wrapper, '创建并编辑').trigger('click')
    await wrapper.setProps({ template: template('btpl_third') })
    resolvers[1]!(cloneResult('bdoc_late_template'))
    await flushPromises()
    expect(replaceRoute).not.toHaveBeenCalled()
  })

  it('fails closed without a secure key source and hides unsafe request IDs', async () => {
    const cloneTemplate = vi.fn(async () => cloneResult())
    const { wrapper } = mountDialog({ cloneTemplate })
    await wrapper.setProps({
      createOperationKey: () => { throw new Error('crypto unavailable') },
    })
    await wrapper.get('input').setValue('安全站点')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()
    expect(cloneTemplate).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('无法安全地创建项目')

    await wrapper.setProps({ createOperationKey: () => 'clone-key-2' })
    cloneTemplate.mockRejectedValueOnce(
      new BuilderApiError(503, 'unavailable', 'secret', 'bad/request/id'),
    )
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('bad/request/id')
  })
})
