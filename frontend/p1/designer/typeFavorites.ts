import { computed, reactive } from 'vue'
import { accountMode } from '../repository'
import { account, session } from '../studio'
import { fonts } from './richText'

export type Family = keyof typeof fonts

export function readFavorites(raw: string): Family[] {
  const list: unknown = JSON.parse(raw)
  if (!Array.isArray(list)) throw Error('常用字体列表无效')
  return [...new Set(list.filter((v): v is Family => typeof v === 'string' && Object.hasOwn(fonts, v)))]
}

// 样式库和局部编辑器使用同一份偏好，不写入项目历史。
export const typeFavorites = computed(() => {
  const owner = accountMode ? account.value?.user.id : session.value.space
  const key = 'yk-type-favorites-v1:' + (accountMode ? 'account:' : 'demo:') + owner
  const state = reactive({ list: [] as Family[], temporary: owner == null })
  try {
    if (!state.temporary) state.list = readFavorites(localStorage.getItem(key) ?? '[]')
  } catch {
    state.temporary = true
  }
  function toggle(value: Family) {
    state.list = state.list.includes(value) ? state.list.filter(v => v !== value) : [value, ...state.list]
    if (state.temporary) return
    try {
      localStorage.setItem(key, JSON.stringify(state.list))
    } catch {
      state.temporary = true
    }
  }
  return { state, toggle }
})
