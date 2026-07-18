// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NModal } from 'naive-ui'

import { BuilderApiError, type BuilderApiClient, type TemplateSummary } from '../api/types'
import StartTemplateDialog from './StartTemplateDialog.vue'
import type { StartTemplateCustomization } from './StartTemplateDialog.vue'

function template(id = 'btpl_start'): TemplateSummary {
  return {
    id,
    templatePackageId: 'personal-site',
    templatePackageVersion: '1.0.0',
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
  sessionIdentity?: number
  returnFocus?: HTMLElement
  customization?: StartTemplateCustomization
  replaceRoute?: (destination: 'edit' | 'projects', documentId: string) => void | Promise<void>
} = {}) {
  const cloneTemplate = options.cloneTemplate ?? vi.fn(async () => cloneResult())
  const keys = options.keys ?? ['clone-key-1']
  let keyIndex = 0
  const replaceRoute = vi.fn(options.replaceRoute ?? (async () => undefined))
  const wrapper = mount(StartTemplateDialog, {
    attachTo: document.body,
    props: {
      show: true,
      template: options.selectedTemplate ?? template(),
      customization: options.customization,
      cloneTemplate,
      replaceRoute,
      createOperationKey: () => keys[keyIndex++] ?? keys.at(-1)!,
      returnFocus: options.returnFocus,
      sessionIdentity: options.sessionIdentity ?? 0,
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
  it('includes the trusted default preset and theme in the frozen clone request', async () => {
    const customization: StartTemplateCustomization = {
      presets: [{ id: 'design-engineer', name: '设计工程师' }],
      themes: [{ id: 'lavender-glass', name: 'Lavender Glass' }],
      defaultPresetId: 'design-engineer',
      defaultThemeId: 'lavender-glass',
    }
    const { wrapper, cloneTemplate } = mountDialog({ customization })
    await wrapper.get('input').setValue('定制主页')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()
    expect(cloneTemplate).toHaveBeenCalledWith('btpl_start', {
      versionNumber: 3,
      projectName: '定制主页',
      presetId: 'design-engineer',
      themeId: 'lavender-glass',
    }, 'clone-key-1')
  })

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

  it('retries only navigation after clone succeeds', async () => {
    const cloneTemplate = vi.fn(async () => cloneResult())
    const replaceRoute = vi
      .fn()
      .mockRejectedValueOnce(new Error('router unavailable'))
      .mockResolvedValueOnce(undefined)
    const { wrapper } = mountDialog({ cloneTemplate, replaceRoute })
    await wrapper.get('input').setValue('已创建项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('项目已创建，跳转失败')
    expect(wrapper.text()).not.toContain('修改后重新开始')
    await button(wrapper, '重试跳转').trigger('click')
    await flushPromises()
    expect(cloneTemplate).toHaveBeenCalledTimes(1)
    expect(replaceRoute).toHaveBeenCalledTimes(2)
  })

  it('locks the completed operation when the created document ID is invalid', async () => {
    const cloneTemplate = vi.fn(async () => cloneResult('bad/document'))
    const { wrapper, replaceRoute } = mountDialog({ cloneTemplate })
    await wrapper.get('input').setValue('返回异常项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('项目已创建，但返回的编辑文档地址无效')
    expect(replaceRoute).not.toHaveBeenCalled()
    expect(wrapper.findAll('button').some((item) =>
      ['创建并编辑', '直接使用', '重试', '修改后重新开始'].some((label) => item.text().includes(label))
    )).toBe(false)
  })

  it('closes and reopens the same pending clone without starting another operation', async () => {
    let resolveFirst!: (value: ReturnType<typeof cloneResult>) => void
    const cloneTemplate = vi
      .fn()
      .mockImplementationOnce(() => new Promise<ReturnType<typeof cloneResult>>((resolve) => {
        resolveFirst = resolve
      }))
    const trigger = document.createElement('button')
    const focusSpy = vi.spyOn(trigger, 'focus')
    document.body.append(trigger)
    const { wrapper, replaceRoute } = mountDialog({
      cloneTemplate,
      keys: ['clone-key-1', 'clone-key-2'],
      returnFocus: trigger,
    })
    await wrapper.get('input').setValue('可关闭操作')
    await button(wrapper, '创建并编辑').trigger('click')

    const modal = wrapper.findComponent(NModal)
    expect(modal.props('maskClosable')).toBe(true)
    expect(modal.props('closeOnEsc')).toBe(true)
    const closeControl = wrapper.get('.n-card-header__close')
    await closeControl.trigger('click')
    await closeControl.trigger('click')
    expect(wrapper.emitted('update:show')).toEqual([[false]])
    await wrapper.setProps({ show: false })
    await nextTick()
    expect(document.activeElement).toBe(trigger)
    expect(focusSpy).toHaveBeenCalledTimes(1)
    await wrapper.setProps({ show: true })
    expect(button(wrapper, '创建并编辑').attributes('disabled')).toBeDefined()
    expect(cloneTemplate).toHaveBeenCalledTimes(1)
    expect(cloneTemplate).toHaveBeenCalledWith(
      'btpl_start',
      { versionNumber: 3, projectName: '可关闭操作' },
      'clone-key-1',
    )
    resolveFirst(cloneResult('bdoc_late'))
    await flushPromises()
    expect(replaceRoute).toHaveBeenCalledTimes(1)
  })

  it('caches a hidden clone success and only navigates after reopening', async () => {
    let resolveClone!: (value: ReturnType<typeof cloneResult>) => void
    const cloneTemplate = vi.fn(() => new Promise<ReturnType<typeof cloneResult>>((resolve) => {
      resolveClone = resolve
    }))
    const { wrapper, replaceRoute } = mountDialog({ cloneTemplate })
    await wrapper.get('input').setValue('隐藏成功项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await wrapper.get('.n-card-header__close').trigger('click')
    resolveClone(cloneResult('bdoc_hidden_success'))
    await flushPromises()

    expect(replaceRoute).not.toHaveBeenCalled()
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true })
    expect(button(wrapper, '继续跳转').text()).toContain('继续跳转')
    await button(wrapper, '继续跳转').trigger('click')
    await flushPromises()
    expect(cloneTemplate).toHaveBeenCalledTimes(1)
    expect(replaceRoute).toHaveBeenCalledWith('edit', 'bdoc_hidden_success')
  })

  it('caches a hidden clone failure and retries with the original key after reopening', async () => {
    let rejectClone!: (error: unknown) => void
    const cloneTemplate = vi
      .fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectClone = reject }))
      .mockResolvedValueOnce(cloneResult())
    const { wrapper } = mountDialog({ cloneTemplate, keys: ['clone-key-1', 'clone-key-2'] })
    await wrapper.get('input').setValue('隐藏失败项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await wrapper.get('.n-card-header__close').trigger('click')
    await wrapper.setProps({ show: false })
    rejectClone(new BuilderApiError(503, 'unavailable', 'hidden failure', 'req_hidden'))
    await flushPromises()

    await wrapper.setProps({ show: true })
    expect(wrapper.text()).toContain('Builder 服务暂时不可用')
    await button(wrapper, '重试').trigger('click')
    await flushPromises()
    expect(cloneTemplate.mock.calls.map((call) => call[2])).toEqual(['clone-key-1', 'clone-key-1'])
  })

  it.each(['resolve', 'reject'] as const)(
    'caches a late navigation %s after closing during route pending',
    async (outcome) => {
    let settleRoute!: () => void
    const replaceRoute = vi.fn(() => new Promise<void>((resolve, reject) => {
      settleRoute = () => {
        if (outcome === 'resolve') resolve()
        else reject(new Error('late router failure'))
      }
    }))
    const { wrapper } = mountDialog({ replaceRoute })
    await wrapper.get('input').setValue('导航中项目')
    await button(wrapper, '创建并编辑').trigger('click')
    await Promise.resolve()
    await nextTick()
    expect(replaceRoute).toHaveBeenCalledTimes(1)

    await wrapper.get('.n-card-header__close').trigger('click')
    expect(wrapper.emitted('update:show')).toHaveLength(1)
    settleRoute()
    await flushPromises()
    expect(wrapper.emitted('update:show')).toHaveLength(1)
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true })
    if (outcome === 'resolve') {
      expect(wrapper.text()).toContain('项目已创建并已完成跳转')
    } else {
      expect(wrapper.text()).toContain('项目已创建，跳转失败')
      expect(button(wrapper, '重试跳转').text()).toContain('重试跳转')
    }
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

  it('ignores late success after a session or template identity change and returns focus', async () => {
    const resolvers: Array<(value: ReturnType<typeof cloneResult>) => void> = []
    const cloneTemplate = vi.fn(() => new Promise<ReturnType<typeof cloneResult>>((resolve) => resolvers.push(resolve)))
    const trigger = document.createElement('button')
    document.body.append(trigger)
    const { wrapper, replaceRoute } = mountDialog({ cloneTemplate, returnFocus: trigger })
    await wrapper.get('input').setValue('旧操作')
    await button(wrapper, '创建并编辑').trigger('click')
    await wrapper.setProps({ show: false, sessionIdentity: 1 })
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

  it('associates a stable label, help, and error description with project name', async () => {
    const { wrapper } = mountDialog()
    const input = wrapper.get('input')
    expect(input.attributes('id')).toBe('start-template-project-name')
    expect(wrapper.get('label[for="start-template-project-name"]').text()).toContain('项目名称')
    expect(input.attributes('aria-describedby')).toContain('start-template-project-name-help')
    expect(wrapper.get('#start-template-project-name-help').text()).toContain('创建后')

    await button(wrapper, '创建并编辑').trigger('click')
    await flushPromises()
    expect(input.attributes('aria-describedby')).toContain('start-template-project-name-error')
    expect(wrapper.get('#start-template-project-name-error').text()).toContain('请输入项目名称')
  })
})
