import { computed, shallowRef } from 'vue'

export const appearanceOptions = {
  style: ['paper', 'mint', 'precision'],
  layout: ['sidebar', 'top', 'rail'],
  density: ['comfortable', 'compact'],
} as const

export type Appearance = { [K in keyof typeof appearanceOptions]: typeof appearanceOptions[K][number] }

const storageKey = 'yk-generator-appearance'
const version = 1
const defaults: Appearance = Object.freeze({ style: 'paper', layout: 'sidebar', density: 'comfortable' })

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function valid<T extends string>(options: readonly T[], value: unknown): value is T {
  return options.some((option) => option === value)
}

function readAppearance(): Appearance {
  try {
    const raw = globalThis.localStorage?.getItem(storageKey)
    if (!raw) return defaults
    const saved: unknown = JSON.parse(raw)
    if (record(saved) && saved.version === version && record(saved.value)) {
      const { style, layout, density } = saved.value
      if (valid(appearanceOptions.style, style) && valid(appearanceOptions.layout, layout) && valid(appearanceOptions.density, density)) {
        return Object.freeze({ style, layout, density })
      }
    }
  } catch {
    // 浏览器可拒绝访问 localStorage，旧记录也可能已损坏；读取不改写本机数据。
  }
  return defaults
}

export function useAppearance() {
  const saved = shallowRef(readAppearance())
  const draft = shallowRef<Appearance | null>(null)
  const opened = computed(() => draft.value !== null)
  const effective = computed(() => draft.value ?? saved.value)

  function open() { draft.value ??= saved.value }
  function cancel() { draft.value = null }
  function reset() { if (draft.value) draft.value = defaults }
  function update(partial: Partial<Appearance>) {
    const current = draft.value
    if (!current) return
    draft.value = Object.freeze({
      style: valid(appearanceOptions.style, partial.style) ? partial.style : current.style,
      layout: valid(appearanceOptions.layout, partial.layout) ? partial.layout : current.layout,
      density: valid(appearanceOptions.density, partial.density) ? partial.density : current.density,
    })
  }
  function apply() {
    if (!draft.value) return
    saved.value = draft.value
    draft.value = null
    try {
      globalThis.localStorage?.setItem(storageKey, JSON.stringify({ version, value: saved.value }))
    } catch {
      // 持久化不可用时保留当前 shell 已应用的偏好。
    }
  }
  return { opened, effective, open, cancel, apply, update, reset }
}
