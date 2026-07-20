// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h, reactive, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import type { ProjectRequest, ThemeOption } from '../../types'
import { createWorkspaceThemes, type WorkspaceThemesDeps } from './themes'

function themeOption(overrides: Partial<ThemeOption> = {}): ThemeOption {
  return {
    id: 'sky',
    label: 'Sky',
    description: 'Builtin catalog theme',
    mode: 'light',
    type: 'builtin',
    tokens: { accent: '#2563eb' },
    tags: [],
    ...overrides,
  }
}

function makeDeps(libraryThemes: ThemeOption[]): WorkspaceThemesDeps {
  return {
    form: reactive({ themeIds: [] }) as unknown as ProjectRequest,
    router: { push: vi.fn() } as unknown as WorkspaceThemesDeps['router'],
    liveMessage: ref(''),
    t: (key: string) => key,
    lc: (_key: string, fallback: string) => fallback,
    themeTypeLabel: (type: string) => type,
    activeTemplate: computed(() => undefined),
    catalogThemes: computed(() => [themeOption()]),
    libraryThemeOptions: computed(() => libraryThemes),
    colorThemeStackSelectOptions: computed(() => []),
  }
}

function mountThemes(libraryThemes: ThemeOption[]) {
  const deps = makeDeps(libraryThemes)
  let themes: ReturnType<typeof createWorkspaceThemes> | undefined
  const Harness = defineComponent({
    setup() {
      themes = createWorkspaceThemes(deps)
      return () => h('div')
    },
  })
  const wrapper = mount(Harness)
  return { wrapper, themes: themes!, form: deps.form }
}

describe('createWorkspaceThemes availableThemes data source', () => {
  it('falls back to catalog + localStorage themes while the library is empty', async () => {
    const { themes } = mountThemes([])
    await flushPromises()

    const ids = themes.availableThemes.value.map((theme) => theme.id)
    expect(ids).toContain('sky')
  })

  it('prefers library (DB) themes once records are loaded, so form.themeIds carry DB ids', async () => {
    const dbTheme = themeOption({ id: 'theme-db-1', label: 'DB Theme', type: 'custom' })
    const { themes, form } = mountThemes([dbTheme])
    await flushPromises()

    expect(themes.availableThemes.value.map((theme) => theme.id)).toEqual(['theme-db-1'])

    themes.toggleProjectTheme('theme-db-1')
    expect(form.themeIds).toEqual(['theme-db-1'])
  })
})
