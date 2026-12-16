// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { markRaw, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { NModal } from 'naive-ui'

import {
  BuilderRecoveryError,
  MAX_RECOVERY_AGE_MS,
  exportRecovery,
  importRecovery,
  memoryRecoveryStorage,
  type BuilderRecoveryPayload,
} from '../session/recovery'
import type { BuilderConflict } from '../session/types'
import BuilderConflictDialog from './BuilderConflictDialog.vue'
import BuilderVersionDrawer from './BuilderVersionDrawer.vue'
import SavePersonalTemplateDialog from './SavePersonalTemplateDialog.vue'
import BuilderRecoveryDialog from './BuilderRecoveryDialog.vue'
import { createBuilderFixture } from '../core/fixtures'
import { BuilderApiError, type BuilderApiClient, type SitePublication } from '../api/types'

function recovery(overrides: Partial<BuilderRecoveryPayload> = {}): BuilderRecoveryPayload {
  return {
    version: 1,
    actorId: 'actor_fixture',
    documentId: 'builder-fixture-v1',
    sessionId: 'bses_00000000-0000-4000-8000-000000000001',
    baseRevision: 0,
    pageRevisions: { home: 0 },
    batches: [{
      idempotencyKey: 'bses_00000000-0000-4000-8000-000000000002',
      scope: { kind: 'theme' },
      frozen: false,
      commands: [{ type: 'ApplyTheme', themeId: 'theme-midnight' }],
    }],
    timestamp: 1_750_000_000_000,
    ...overrides,
  }
}

const context = {
  actorId: 'actor_fixture',
  documentId: 'builder-fixture-v1',
  now: 1_750_000_000_000,
}

describe('secure recovery import', () => {
  it.each([
    ['another actor', { actorId: 'actor_other' }],
    ['another document', { documentId: 'builder-other' }],
    ['older than 24 hours', { timestamp: context.now - MAX_RECOVERY_AGE_MS - 1 }],
  ])('rejects recovery from %s', (_label, overrides) => {
    expect(() => importRecovery(JSON.stringify(recovery(overrides)), context))
      .toThrowError(BuilderRecoveryError)
  })

  it('checks the UTF-8 byte budget before parsing JSON', () => {
    const oversized = `{"padding":"${'界'.repeat(90_000)}"}`
    expect(() => importRecovery(oversized, context)).toThrowError(
      expect.objectContaining({ code: 'recovery_size_exceeded' }),
    )
  })

  it('rejects unknown token fields and duplicate identifiers', () => {
    const withToken = { ...recovery(), token: 'platform-secret' }
    expect(() => importRecovery(JSON.stringify(withToken), context)).toThrowError(
      expect.objectContaining({ code: 'recovery_invalid_payload' }),
    )
    const duplicate = recovery()
    duplicate.batches[0]!.idempotencyKey = duplicate.sessionId
    expect(() => importRecovery(JSON.stringify(duplicate), context)).toThrowError(
      expect.objectContaining({ code: 'recovery_invalid_payload' }),
    )
  })

  it('returns an owned validated recovery payload', () => {
    const parsed = importRecovery(JSON.stringify(recovery()), context)
    parsed.pageRevisions.home = 8
    expect(importRecovery(JSON.stringify(recovery()), context).pageRevisions.home).toBe(0)
  })

  it('does not touch storage for an invalid explicit import and exports no auth material', () => {
    const storage = memoryRecoveryStorage()
    storage.setItem('unrelated', 'keep')
    expect(() => importRecovery('{broken', context)).toThrowError(
      expect.objectContaining({ code: 'recovery_invalid_payload' }),
    )
    expect([...storage.entries]).toEqual([['unrelated', 'keep']])

    const serialized = exportRecovery(recovery())
    expect(serialized).not.toMatch(/platformToken|accessToken|authorization|platform-secret/i)
    expect(Object.keys(JSON.parse(serialized))).toEqual([
      'version', 'actorId', 'documentId', 'sessionId', 'baseRevision',
      'pageRevisions', 'batches', 'timestamp',
    ])
  })
})

describe('BuilderConflictDialog', () => {
  it('unlocks a synchronous export on the next tick so reload remains available', async () => {
    const wrapper = mount(BuilderConflictDialog, {
      props: {
        show: true,
        conflict: { code: 'document_revision_conflict', requestId: '', serverRevision: 2 },
      },
      global: { stubs: { teleport: true } },
    })
    const action = (label: string) => wrapper.findAll('button').find((button) => button.text().includes(label))!
    await Promise.all([action('导出本地').trigger('click'), action('导出本地').trigger('click')])
    expect(wrapper.emitted('export-recovery')).toHaveLength(1)
    await nextTick()
    await action('重新载入').trigger('click')
    expect(wrapper.emitted('reload')).toHaveLength(1)
    expect(wrapper.emitted('update:show')).toBeUndefined()
  })

  it('keeps an async action locked while pending and unlocks when pending clears', async () => {
    const wrapper = mount(BuilderConflictDialog, {
      props: {
        show: true,
        conflict: { code: 'document_revision_conflict', requestId: '', serverRevision: 2 },
      },
      global: { stubs: { teleport: true } },
    })
    const action = (label: string) => wrapper.findAll('button').find((button) => button.text().includes(label))!
    await action('服务端版本').trigger('click')
    await wrapper.setProps({ pending: true })
    await Promise.all([action('服务端版本').trigger('click'), action('服务端版本').trigger('click')])
    expect(wrapper.emitted('version-server')).toHaveLength(1)
    expect(action('重新载入').attributes('disabled')).toBeDefined()
    await wrapper.setProps({ pending: false })
    await action('重新载入').trigger('click')
    expect(wrapper.emitted('reload')).toHaveLength(1)
    expect(wrapper.emitted('update:show')).toBeUndefined()
  })

  it('offers only explicit non-overwriting actions for a node conflict', async () => {
    const conflict: BuilderConflict = {
      code: 'page_revision_conflict',
      requestId: 'req_conflict',
      serverRevision: 9,
      pageId: 'home',
      nodeId: 'hero',
    }
    const wrapper = mount(BuilderConflictDialog, {
      props: { show: true, conflict },
      global: { stubs: { teleport: true } },
    })

    expect(wrapper.text()).toContain('重新载入最新版本')
    expect(wrapper.text()).toContain('导出本地恢复副本')
    expect(wrapper.text()).toContain('先创建服务端版本')
    expect(wrapper.text()).not.toMatch(/自动覆盖|强制覆盖|使用本地版本/)

    const cases = [
      ['重新载入', 'reload'],
      ['导出本地', 'export-recovery'],
      ['服务端版本', 'version-server'],
    ] as const
    for (const [label, event] of cases) {
      const actionWrapper = mount(BuilderConflictDialog, {
        props: { show: true, conflict },
        global: { stubs: { teleport: true } },
      })
      await actionWrapper.findAll('button').find((button) => button.text().includes(label))!.trigger('click')
      expect(actionWrapper.emitted(event)).toHaveLength(1)
    }
  })

  it('sanitizes the request ID and disables actions while pending', () => {
    const wrapper = mount(BuilderConflictDialog, {
      props: {
        show: true,
        pending: true,
        conflict: {
          code: 'document_revision_conflict',
          requestId: '<script>secret path/token</script>',
          serverRevision: 2,
        },
      },
      global: { stubs: { teleport: true } },
    })
    expect(wrapper.text()).not.toContain('secret path/token')
    expect(wrapper.findAll('button').filter((button) =>
      ['重新载入', '导出本地', '服务端版本'].some((label) => button.text().includes(label)),
    ).every((button) => button.attributes('disabled') !== undefined)).toBe(true)
  })

  it('locks an action immediately, blocks server mutation when read-only, and restores focus', async () => {
    const trigger = document.createElement('button')
    const focus = vi.spyOn(trigger, 'focus')
    const wrapper = mount(BuilderConflictDialog, {
      attachTo: document.body,
      props: {
        show: true,
        readOnly: true,
        returnFocus: trigger,
        conflict: {
          code: 'document_revision_conflict', requestId: '', serverRevision: 2,
        },
      },
      global: { stubs: { teleport: true } },
    })
    const reload = wrapper.findAll('button').find((button) => button.text().includes('重新载入'))!
    await Promise.all([reload.trigger('click'), reload.trigger('click')])
    expect(wrapper.emitted('reload')).toHaveLength(1)
    expect(wrapper.findAll('button').find((button) => button.text().includes('服务端版本'))!.attributes('disabled')).toBeDefined()

    wrapper.getComponent(NModal).vm.$emit('after-leave')
    await nextTick()
    expect(focus).toHaveBeenCalledTimes(1)
  })
})

function version(id: string, sourceRevision = 3) {
  return {
    id,
    documentId: 'builder-fixture-v1',
    versionNumber: Number(id.replace(/\D/g, '')) || 1,
    sourceRevision,
    schemaVersion: 1,
    contentSha256: 'a'.repeat(64),
    createdAt: '2026-07-15T09:00:00Z',
  }
}

function personalTemplateResult(name: string, slug: string, revision = 3) {
  const source = createBuilderFixture()
  source.id = 'builder-fixture-v1'
  source.revision = revision
  source.templatePackageId = 'personal-site'
  return {
    template: {
      id: 'btpl_personal', templatePackageId: 'personal-site', templatePackageVersion: '1.0.0', ownerId: 'actor_fixture',
      kind: 'personal' as const, name, slug, status: 'draft' as const,
      currentVersionNumber: 1, createdAt: '2026-07-15T09:00:00Z', updatedAt: '2026-07-15T09:00:00Z',
    },
    id: 'btplv_personal', templateId: 'btpl_personal', templatePackageVersion: '1.0.0', versionNumber: 1,
    schemaVersion: 2, document: source, contentSha256: 'a'.repeat(64),
    createdBy: 'actor_fixture', createdAt: '2026-07-15T09:00:00Z', requestId: '',
  }
}

describe('BuilderVersionDrawer', () => {
  function mountPublication(publicationClient: Pick<BuilderApiClient, 'getPublication' | 'publishVersion'>, readOnly = false) {
    return mount(BuilderVersionDrawer, {
      props: {
        show: true, documentId: 'builder-fixture-v1', identity: 1, readOnly, publicationClient,
        listVersions: vi.fn(async () => ({ versions: [version('version2'), version('version1')], requestId: '' })),
        flush: vi.fn(), snapshot: () => ({ revision: 3, etag: 'builder-builder-fixture-v1-r3', status: 'saved' }),
        createVersion: vi.fn(), restoreVersion: vi.fn(), reload: vi.fn(),
      },
      global: { stubs: { teleport: true } },
    })
  }

  const live = (n: number) => ({ versionId: 'version' + n, versionNumber: n })

  it('publishes and switches back to a saved version at the same public URL without touching the draft', async () => {
    const publishVersion = vi.fn().mockResolvedValueOnce(live(2)).mockResolvedValueOnce(live(1))
    const wrapper = mountPublication({ getPublication: vi.fn().mockResolvedValue(null), publishVersion })
    await flushPromises()
    expect(wrapper.text()).toContain('尚未发布')
    expect(wrapper.find('[data-published-site]').exists()).toBe(false)
    const latest = wrapper.get('[data-publish-version="version2"]')
    await Promise.all([latest.trigger('click'), latest.trigger('click')])
    await flushPromises()
    expect(publishVersion).toHaveBeenCalledTimes(1)
    expect(publishVersion).toHaveBeenCalledWith('builder-fixture-v1', { versionId: 'version2', expectedVersionId: '' })
    const path = '/s/builder-fixture-v1'
    expect(wrapper.get('[data-published-site]').attributes('href')).toBe(path)
    await wrapper.get('[data-publish-version="version1"]').trigger('click')
    await flushPromises()
    expect(publishVersion).toHaveBeenLastCalledWith('builder-fixture-v1', { versionId: 'version1', expectedVersionId: 'version2' })
    expect(wrapper.text()).toContain('线上版本 v1')
    expect(wrapper.get('[data-published-site]').attributes('href')).toBe(path)
    expect(wrapper.props('restoreVersion')).not.toHaveBeenCalled()
    expect(wrapper.props('flush')).not.toHaveBeenCalled()
  })

  it('reloads the actual live version on a conflict before allowing another explicit publish', async () => {
    const getPublication = vi.fn().mockResolvedValueOnce(live(2)).mockResolvedValueOnce(live(3))
    const publishVersion = vi.fn().mockRejectedValueOnce(new BuilderApiError(409, 'publication_conflict', 'internal details', ''))
      .mockResolvedValueOnce(live(1))
    const wrapper = mountPublication({ getPublication, publishVersion })
    await flushPromises()
    await wrapper.get('[data-publish-version="version1"]').trigger('click')
    await flushPromises()
    expect(getPublication).toHaveBeenCalledTimes(2)
    expect(publishVersion).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('线上版本 v3')
    expect(wrapper.get('[role="alert"]').text()).toContain('线上版本已变更')
    expect(wrapper.text()).not.toContain('internal details')
    await wrapper.get('[data-publish-version="version1"]').trigger('click')
    await flushPromises()
    expect(publishVersion).toHaveBeenLastCalledWith('builder-fixture-v1', { versionId: 'version1', expectedVersionId: 'version3' })
  })

  it('blocks publishing until the live state is available and allows read-only visitors to open the site', async () => {
    const getPublication = vi.fn().mockRejectedValueOnce(new Error('service down')).mockResolvedValueOnce(live(3))
    const publishVersion = vi.fn()
    const wrapper = mountPublication({ getPublication, publishVersion })
    await flushPromises()
    expect(wrapper.get('[data-publish-version="version1"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).not.toContain('尚未发布')
    await wrapper.setProps({ readOnly: true })
    await wrapper.get('[data-refresh-publication]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-published-site]').attributes('href')).toBe('/s/builder-fixture-v1')
    await wrapper.get('[data-publish-version="version1"]').trigger('click')
    expect(publishVersion).not.toHaveBeenCalled()
  })

  it('ignores a late publish when the drawer reopens for a different identity', async () => {
    let resolve!: (publication: SitePublication) => void
    const publishVersion = vi.fn(() => new Promise<SitePublication>(done => { resolve = done }))
    const wrapper = mountPublication({ getPublication: vi.fn().mockResolvedValue(null), publishVersion })
    await flushPromises()
    await wrapper.get('[data-publish-version="version2"]').trigger('click')
    await wrapper.setProps({ identity: 2 })
    await flushPromises()
    resolve(live(2))
    await flushPromises()
    expect(wrapper.find('[data-published-site]').exists()).toBe(false)
    expect(wrapper.text()).toContain('尚未发布')
  })

  it('deduplicates paged versions and fails closed on a cursor cycle', async () => {
    const listVersions = vi.fn()
      .mockResolvedValueOnce({ versions: [version('version1')], nextCursor: 'page-2', requestId: '' })
      .mockResolvedValueOnce({ versions: [version('version1'), version('version2')], nextCursor: 'page-2', requestId: '' })
    const wrapper = mount(BuilderVersionDrawer, {
      props: {
        show: true,
        documentId: 'builder-fixture-v1',
        identity: 1,
        listVersions,
        flush: vi.fn(),
        snapshot: () => ({ revision: 3, etag: 'builder-builder-fixture-v1-r3', status: 'saved' }),
        createVersion: vi.fn(), restoreVersion: vi.fn(), reload: vi.fn(),
      },
      global: { stubs: { teleport: true } },
    })
    await vi.waitFor(() => expect(wrapper.find('[data-version-id="version1"]').exists()).toBe(true))
    await wrapper.findAll('button').find((button) => button.text().includes('加载更多'))!.trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('分页游标无效'))
    expect(wrapper.findAll('[data-version-id]')).toHaveLength(1)
  })

  it('flushes before capturing fresh state and creating an immutable version', async () => {
    let revision = 2
    const calls: string[] = []
    const createVersion = vi.fn(async (_documentId, payload, etag) => {
      calls.push(`create:${payload.baseRevision}:${etag}`)
      return { ...version('version3', 3), document: {}, requestId: '' } as never
    })
    const wrapper = mount(BuilderVersionDrawer, {
      props: {
        show: true, documentId: 'builder-fixture-v1', identity: 1,
        listVersions: vi.fn(async () => ({ versions: [], requestId: '' })),
        flush: vi.fn(async () => { calls.push('flush'); revision = 3 }),
        snapshot: () => ({ revision, etag: `builder-builder-fixture-v1-r${revision}`, status: 'saved' }),
        createVersion, restoreVersion: vi.fn(), reload: vi.fn(),
      },
      global: { stubs: { teleport: true } },
    })
    await vi.waitFor(() => expect(wrapper.text()).toContain('暂无版本'))
    await wrapper.findAll('button').find((button) => button.text().includes('创建版本'))!.trigger('click')
    await vi.waitFor(() => expect(createVersion).toHaveBeenCalledTimes(1))
    expect(calls).toEqual(['flush', 'create:3:builder-builder-fixture-v1-r3'])
  })

  it('restores only after explicit confirmation with current state and then reloads', async () => {
    const restoreVersion = vi.fn(async () => ({} as never))
    const reload = vi.fn(async () => undefined)
    const wrapper = mount(BuilderVersionDrawer, {
      props: {
        show: true, documentId: 'builder-fixture-v1', identity: 1,
        listVersions: vi.fn(async () => ({ versions: [version('version1')], requestId: '' })),
        flush: vi.fn(),
        snapshot: () => ({ revision: 7, etag: 'builder-builder-fixture-v1-r7', status: 'saved' }),
        createVersion: vi.fn(), restoreVersion, reload,
      },
      global: { stubs: { teleport: true } },
    })
    await vi.waitFor(() => expect(wrapper.find('[data-version-id="version1"]').exists()).toBe(true))
    await wrapper.findAll('button').find((button) => button.text() === '恢复到草稿')!.trigger('click')
    expect(restoreVersion).not.toHaveBeenCalled()
    await wrapper.findAll('button').find((button) => button.text().includes('确认恢复'))!.trigger('click')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(restoreVersion).toHaveBeenCalledWith(
      'builder-fixture-v1', 'version1', { baseRevision: 7 }, 'builder-builder-fixture-v1-r7',
    )
  })

  it('ignores a restore response after the drawer closes', async () => {
    let resolveRestore!: (value: never) => void
    const restoreVersion = vi.fn(() => new Promise<never>((resolve) => { resolveRestore = resolve }))
    const reload = vi.fn()
    const wrapper = mount(BuilderVersionDrawer, {
      props: {
        show: true, documentId: 'builder-fixture-v1', identity: 1,
        listVersions: vi.fn(async () => ({ versions: [version('version1')], requestId: '' })),
        flush: vi.fn(), snapshot: () => ({ revision: 3, etag: 'builder-builder-fixture-v1-r3', status: 'saved' }),
        createVersion: vi.fn(), restoreVersion, reload,
      },
      global: { stubs: { teleport: true } },
    })
    await vi.waitFor(() => expect(wrapper.find('[data-version-id="version1"]').exists()).toBe(true))
    await wrapper.findAll('button').find((button) => button.text() === '恢复到草稿')!.trigger('click')
    await wrapper.findAll('button').find((button) => button.text().includes('确认恢复'))!.trigger('click')
    await wrapper.setProps({ show: false })
    resolveRestore({} as never)
    await nextTick()
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('SavePersonalTemplateDialog', () => {
  it('waits for autosave, selects only a matching immutable version, saves with fresh ETag, and navigates', async () => {
    let finishFlush!: () => void
    let revision = 2
    const flush = vi.fn(() => new Promise<void>((resolve) => {
      finishFlush = () => { revision = 3; resolve() }
    }))
    const listVersions = vi.fn(async () => ({
      versions: [version('version1', 2), version('version3', 3)], requestId: '',
    }))
    const createVersion = vi.fn()
    const savePersonalTemplate = vi.fn(async (_id, payload) => ({
      template: {
        id: 'btpl_personal', templatePackageId: 'personal-site', ownerId: 'actor_fixture',
        kind: 'personal', name: payload.name, slug: payload.slug, status: 'draft',
        currentVersionNumber: 1, createdAt: '2026-07-15T09:00:00Z', updatedAt: '2026-07-15T09:00:00Z',
      },
      id: 'btplv_personal', templateId: 'btpl_personal', versionNumber: 1,
      schemaVersion: 1, document: { id: 'builder-fixture-v1', revision: 3, templatePackageId: 'personal-site' },
      contentSha256: 'a'.repeat(64), createdBy: 'actor_fixture', createdAt: '2026-07-15T09:00:00Z', requestId: '',
    } as never))
    const navigate = vi.fn(async () => undefined)
    const wrapper = mount(SavePersonalTemplateDialog, {
      props: {
        show: true, documentId: 'builder-fixture-v1', actorId: 'actor_fixture', identity: 1,
        flush, snapshot: () => ({ revision, etag: `builder-builder-fixture-v1-r${revision}`, status: 'saved' }),
        listVersions, createVersion, savePersonalTemplate, navigate,
      },
      global: { stubs: { teleport: true } },
    })
    const inputs = wrapper.findAll('input')
    await inputs[0]!.setValue('我的模板')
    await inputs[1]!.setValue('my-template')
    await wrapper.find('textarea').setValue('说明')
    await wrapper.get('form').trigger('submit')
    await nextTick()
    expect(listVersions).not.toHaveBeenCalled()
    expect(savePersonalTemplate).not.toHaveBeenCalled()
    finishFlush()
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledTimes(1))

    expect(createVersion).not.toHaveBeenCalled()
    expect(savePersonalTemplate).toHaveBeenCalledWith(
      'builder-fixture-v1',
      { name: '我的模板', slug: 'my-template', description: '说明', baseRevision: 3 },
      'builder-builder-fixture-v1-r3',
    )
  })

  it('creates a version when no immutable version matches and rejects invalid fields before callbacks', async () => {
    const createVersion = vi.fn(async () => ({ ...version('version4', 4), document: {}, requestId: '' } as never))
    const savePersonalTemplate = vi.fn(async () => ({} as never))
    const wrapper = mount(SavePersonalTemplateDialog, {
      props: {
        show: true, documentId: 'builder-fixture-v1', actorId: 'actor_fixture', identity: 1,
        flush: vi.fn(), snapshot: () => ({ revision: 4, etag: 'builder-builder-fixture-v1-r4', status: 'saved' }),
        listVersions: vi.fn(async () => ({ versions: [version('version1', 1)], requestId: '' })),
        createVersion, savePersonalTemplate, navigate: vi.fn(),
      },
      global: { stubs: { teleport: true } },
    })
    const inputs = wrapper.findAll('input')
    await inputs[0]!.setValue('模板')
    await inputs[1]!.setValue('Bad Slug')
    await wrapper.get('form').trigger('submit')
    expect(createVersion).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('slug')

    await inputs[1]!.setValue('valid-slug')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(createVersion).toHaveBeenCalledWith(
      'builder-fixture-v1', { baseRevision: 4 }, 'builder-builder-fixture-v1-r4',
    ))
  })

  it('does not save when the acknowledged revision changes after checkpoint creation', async () => {
    const snapshots = [
      { revision: 4, etag: 'builder-builder-fixture-v1-r4', status: 'saved' as const },
      { revision: 4, etag: 'builder-builder-fixture-v1-r4', status: 'saved' as const },
      { revision: 5, etag: 'builder-builder-fixture-v1-r5', status: 'saved' as const },
    ]
    const savePersonalTemplate = vi.fn()
    const wrapper = mount(SavePersonalTemplateDialog, {
      props: {
        show: true, documentId: 'builder-fixture-v1', actorId: 'actor_fixture', identity: 1,
        flush: vi.fn(), snapshot: () => snapshots.shift() ?? snapshots.at(-1)!,
        listVersions: vi.fn(async () => ({ versions: [], requestId: '' })),
        createVersion: vi.fn(async () => ({ ...version('version4', 4) } as never)),
        savePersonalTemplate, navigate: vi.fn(),
      },
      global: { stubs: { teleport: true } },
    })
    const inputs = wrapper.findAll('input')
    await inputs[0]!.setValue('模板')
    await inputs[1]!.setValue('valid-slug')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(wrapper.text()).toContain('保存个人模板失败'))
    expect(savePersonalTemplate).not.toHaveBeenCalled()
  })

  it('retries only catalog navigation after a template was saved', async () => {
    const flush = vi.fn()
    const listVersions = vi.fn(async () => ({ versions: [version('version3', 3)], requestId: '' }))
    const createVersion = vi.fn()
    const savePersonalTemplate = vi.fn(async (_id, payload) => personalTemplateResult(payload.name, payload.slug))
    const navigate = vi.fn().mockRejectedValueOnce(new Error('duplicate route')).mockResolvedValueOnce(undefined)
    const wrapper = mount(SavePersonalTemplateDialog, {
      props: {
        show: true, documentId: 'builder-fixture-v1', actorId: 'actor_fixture', templatePackageId: 'personal-site', identity: 1,
        flush, snapshot: () => ({ revision: 3, etag: 'builder-builder-fixture-v1-r3', status: 'saved' }),
        listVersions, createVersion, savePersonalTemplate, navigate,
      },
      global: { stubs: { teleport: true } },
    })
    const inputs = wrapper.findAll('input')
    await inputs[0]!.setValue('我的模板')
    await inputs[1]!.setValue('my-template')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(wrapper.text()).toContain('模板已保存，但跳转'))
    expect(savePersonalTemplate).toHaveBeenCalledTimes(1)
    await wrapper.findAll('button').find((button) => button.text().includes('重试跳转'))!.trigger('click')
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledTimes(2))
    expect(flush).toHaveBeenCalledTimes(1)
    expect(listVersions).toHaveBeenCalledTimes(1)
    expect(createVersion).not.toHaveBeenCalled()
    expect(savePersonalTemplate).toHaveBeenCalledTimes(1)
  })
})

describe('BuilderRecoveryDialog', () => {
  it.each([
    ['another actor', recovery({ actorId: 'actor_other' })],
    ['another document', recovery({ documentId: 'builder-other' })],
    ['expired', recovery({ timestamp: context.now - MAX_RECOVERY_AGE_MS - 1 })],
    ['future', recovery({ timestamp: context.now + 5 * 60 * 1000 + 1 })],
    ['unknown token', { ...recovery(), token: 'platform-secret' }],
    ['oversized', recovery({
      batches: [{
        ...recovery().batches[0]!,
        commands: [{ type: 'ApplyTheme', themeId: 'x'.repeat(257 * 1024) }],
      }],
    })],
  ])('rejects an untrusted %s recovery prop without enabling actions', async (_label, untrusted) => {
    const replay = vi.fn()
    const discard = vi.fn()
    const download = vi.fn()
    const wrapper = mount(BuilderRecoveryDialog, {
      props: {
        show: true, actorId: context.actorId, documentId: context.documentId,
        now: context.now, recovery: untrusted as never, replay, discard, download,
      },
      global: { stubs: { teleport: true } },
    })
    await nextTick()
    expect(wrapper.text()).toContain('恢复副本无效')
    const protectedActions = wrapper.findAll('button').filter((button) =>
      ['重放', '下载', '丢弃'].some((label) => button.text().includes(label)),
    )
    expect(protectedActions.every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    expect(replay).not.toHaveBeenCalled()
    expect(discard).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })

  it('rejects a throwing recovery prop proxy with a generic alert', async () => {
    const secret = 'proxy-secret'
    const recoveryProxy = markRaw(new Proxy(recovery(), { ownKeys() { throw new Error(secret) } }))
    const wrapper = mount(BuilderRecoveryDialog, {
      props: {
        show: true, actorId: context.actorId, documentId: context.documentId,
        now: context.now, recovery: recovery(), replay: vi.fn(), discard: vi.fn(), download: vi.fn(),
      },
      global: { stubs: { teleport: true } },
    })
    await wrapper.setProps({ recovery: recoveryProxy })
    await nextTick()
    expect(wrapper.text()).toContain('恢复副本无效')
    expect(wrapper.text()).not.toContain(secret)
  })

  it('imports only the current recovery context and replays through its callback', async () => {
    const replay = vi.fn(async () => undefined)
    const wrapper = mount(BuilderRecoveryDialog, {
      props: {
        show: true, actorId: context.actorId, documentId: context.documentId,
        now: context.now, replay, discard: vi.fn(), download: vi.fn(),
      },
      global: { stubs: { teleport: true } },
    })
    await wrapper.get('textarea').setValue(JSON.stringify(recovery()))
    await wrapper.findAll('button').find((button) => button.text() === '导入')!.trigger('click')
    expect(wrapper.text()).toContain('恢复副本已验证')
    await wrapper.findAll('button').find((button) => button.text().includes('重放'))!.trigger('click')
    await vi.waitFor(() => expect(replay).toHaveBeenCalledWith(expect.objectContaining({ actorId: context.actorId })))
  })

  it('keeps invalid imports explicit and downloads sanitized recovery JSON', async () => {
    const download = vi.fn()
    const wrapper = mount(BuilderRecoveryDialog, {
      props: {
        show: true, actorId: context.actorId, documentId: context.documentId,
        now: context.now, recovery: recovery(), replay: vi.fn(), discard: vi.fn(), download,
      },
      global: { stubs: { teleport: true } },
    })
    await wrapper.get('textarea').setValue(JSON.stringify(recovery({ actorId: 'other' })))
    await wrapper.findAll('button').find((button) => button.text() === '导入')!.trigger('click')
    expect(wrapper.text()).toContain('无法导入')
    await wrapper.findAll('button').find((button) => button.text().includes('下载'))!.trigger('click')
    expect(download).toHaveBeenCalledTimes(1)
    expect(download.mock.calls[0]![0]).not.toMatch(/token|authorization/i)
  })
})
