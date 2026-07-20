// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import TableActionGroup, { type TableActionItem } from '../../components/TableActionGroup.vue'
import ThemeLibraryPanel from './ThemeLibraryPanel.vue'
import type { ThemeLibraryOption } from './library'

function libraryTheme(overrides: Record<string, unknown> = {}): ThemeLibraryOption {
  return {
    id: 'theme-sky',
    label: 'Sky',
    description: 'Builtin sky theme',
    mode: 'light',
    type: 'builtin',
    ownerId: 'system',
    visibility: 'public',
    version: 1,
    updatedAt: '2026-07-01T00:00:00Z',
    tokens: {
      bg: '#f8fafc',
      surface: '#ffffff',
      ink: '#0f172a',
      accent: '#2563eb',
      accent2: '#1d4ed8',
    },
    tags: ['blue'],
    componentLibraries: ['element-plus'],
    ...overrides,
  } as ThemeLibraryOption
}

function mountPanel(options: {
  themes?: ThemeLibraryOption[]
  status?: 'idle' | 'loading' | 'ready' | 'error'
  error?: string
  currentUserId?: string
  formThemeIds?: string[]
  migrationNoticeVisible?: boolean
} = {}) {
  return mount(ThemeLibraryPanel, {
    props: {
      themes: options.themes ?? [libraryTheme()],
      status: options.status ?? 'ready',
      error: options.error ?? '',
      currentUserId: options.currentUserId ?? 'user-1',
      formThemeIds: options.formThemeIds ?? [],
      migrationNoticeVisible: options.migrationNoticeVisible ?? false,
      t: (key: string) => key,
      lc: (_key: string, fallback: string) => fallback,
      themeTypeLabel: (type: string) => type,
      componentLibraryLabel: (id: string) => id,
    },
  })
}

function actionsForRow(wrapper: ReturnType<typeof mountPanel>, rowIndex = 0): TableActionItem[] {
  const groups = wrapper.findAllComponents(TableActionGroup)
  return (groups[rowIndex].props('actions') ?? []) as TableActionItem[]
}

describe('ThemeLibraryPanel', () => {
  it('renders one row per theme with name, type tag and token chips', () => {
    const wrapper = mountPanel({
      themes: [
        libraryTheme(),
        libraryTheme({ id: 'theme-mine', label: 'Mine', type: 'custom', ownerId: 'user-1' }),
      ],
    })

    const text = wrapper.text()
    expect(text).toContain('Sky')
    expect(text).toContain('Mine')
    expect(text).toContain('builtin')
    expect(text).toContain('custom')
    expect(wrapper.findAll('.theme-token-chip').length).toBeGreaterThan(0)
  })

  it('disables edit/delete for builtin themes but keeps clone and toggle enabled', () => {
    const wrapper = mountPanel({ themes: [libraryTheme()] })

    const actions = actionsForRow(wrapper)
    const byKey = Object.fromEntries(actions.map((action) => [action.key, action]))
    expect(byKey['toggle-project'].disabled).toBeFalsy()
    expect(byKey.clone.disabled).toBeFalsy()
    expect(byKey.edit.disabled).toBe(true)
    expect(byKey.delete.disabled).toBe(true)
  })

  it('enables edit/delete only for own custom themes', () => {
    const own = mountPanel({ themes: [libraryTheme({ id: 'theme-mine', type: 'custom', ownerId: 'user-1' })] })
    const ownActions = Object.fromEntries(actionsForRow(own).map((action) => [action.key, action]))
    expect(ownActions.edit.disabled).toBeFalsy()
    expect(ownActions.delete.disabled).toBeFalsy()
    expect(ownActions.delete.confirm).toBe('confirmDeleteLibraryTheme')

    const foreign = mountPanel({ themes: [libraryTheme({ id: 'theme-theirs', type: 'custom', ownerId: 'user-2' })] })
    const foreignActions = Object.fromEntries(actionsForRow(foreign).map((action) => [action.key, action]))
    expect(foreignActions.edit.disabled).toBe(true)
    expect(foreignActions.delete.disabled).toBe(true)
  })

  it('marks themes already in the project and emits toggle-project', async () => {
    const wrapper = mountPanel({ formThemeIds: ['theme-sky'] })

    expect(wrapper.text()).toContain('selected')
    const actions = actionsForRow(wrapper)
    expect(actions.find((action) => action.key === 'toggle-project')?.label).toBe('removeFromProject')

    await wrapper.findComponent(TableActionGroup).vm.$emit('action', 'toggle-project')
    expect(wrapper.emitted('toggleProject')).toEqual([['theme-sky']])
  })

  it('emits clone/edit/remove with the theme id', async () => {
    const wrapper = mountPanel({
      themes: [libraryTheme({ id: 'theme-mine', type: 'custom', ownerId: 'user-1' })],
    })
    const group = wrapper.findComponent(TableActionGroup)

    await group.vm.$emit('action', 'clone')
    await group.vm.$emit('action', 'edit')
    await group.vm.$emit('action', 'delete')

    expect(wrapper.emitted('clone')).toEqual([['theme-mine']])
    expect(wrapper.emitted('edit')).toEqual([['theme-mine']])
    expect(wrapper.emitted('remove')).toEqual([['theme-mine']])
  })

  it('shows loading, error and empty states', () => {
    const loading = mountPanel({ themes: [], status: 'loading' })
    expect(loading.text()).toContain('themeLibraryLoading')

    const failing = mountPanel({ themes: [], status: 'error', error: 'network down' })
    expect(failing.text()).toContain('network down')
    failing.find('.theme-library-state button').trigger('click')
    expect(failing.emitted('retry')).toBeTruthy()

    const empty = mountPanel({ themes: [], status: 'ready' })
    expect(empty.text()).toContain('themeLibraryEmpty')
    empty.find('.theme-library-state button').trigger('click')
    expect(empty.emitted('createNew')).toBeTruthy()
  })

  it('shows the migration notice only when visible', () => {
    const withNotice = mountPanel({ migrationNoticeVisible: true })
    expect(withNotice.text()).toContain('themeMigrationDone')

    const withoutNotice = mountPanel({ migrationNoticeVisible: false })
    expect(withoutNotice.text()).not.toContain('themeMigrationDone')
  })
})
