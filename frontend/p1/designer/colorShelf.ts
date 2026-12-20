import { computed, reactive } from 'vue'
import { accountMode } from '../repository'
import { account, session } from '../studio'
import { normalizeColor } from './inspector'

export const favoriteLimit = 16
const recentLimit = 8

export function readColor(text: string) {
  const hex = text.trim()
  return normalizeColor(hex.startsWith('#') ? hex : '#' + hex)
}

function colors(input: unknown, limit: number) {
  const entries = new Set<string>()
  if (Array.isArray(input)) {
    for (const value of input) {
      const color = typeof value === 'string' && normalizeColor(value)
      if (color) entries.add(color)
      if (entries.size === limit) break
    }
  }
  return [...entries]
}

// 与工作台偏好分开存放，不触发设计稿的保存、跨标签冲突或撤销。
export const colorShelf = computed(() => {
  const owner = accountMode ? account.value?.user.id : session.value.space
  const key = owner == null ? null : 'yk-studio-colors-v1:' + (accountMode ? 'account:' : 'local:') + owner
  const state = reactive({ recent: [] as string[], favorites: [] as string[], temporary: !key })
  if (key) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
      state.recent = colors(saved?.recent, recentLimit)
      state.favorites = colors(saved?.favorites, favoriteLimit)
    } catch {
      // 无法读取时不要用空列表覆盖已有收藏。
      state.temporary = true
    }
  }
  function save() {
    if (!key || state.temporary) return
    try {
      const { recent, favorites } = state
      localStorage.setItem(key, JSON.stringify({ recent, favorites }))
    } catch {
      state.temporary = true
    }
  }
  function remember(value: string) {
    const color = normalizeColor(value)
    if (!color || state.recent[0] === color) return
    state.recent = colors([color, ...state.recent], recentLimit)
    save()
  }
  function toggle(value: string) {
    const color = normalizeColor(value)
    if (!color) return
    const index = state.favorites.indexOf(color)
    if (index >= 0) state.favorites.splice(index, 1)
    else if (state.favorites.length < favoriteLimit) state.favorites.unshift(color)
    else return
    save()
  }
  return { state, remember, toggle }
})
