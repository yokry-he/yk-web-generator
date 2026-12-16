import { computed, inject, watchEffect } from 'vue'
import { businessPreviewKey } from './previewContext'

// 预览组件只在作者上下文读取缓存。画布选区和表单编辑互不干扰，写操作留在发布后的管理页。
export function useProductSample(actionId: () => string | undefined) {
  const preview = inject(businessPreviewKey, null)?.actions
  watchEffect(() => {
    const id = actionId()
    if (id && preview) void preview.load(id)
  })
  const state = computed(() => preview?.states.get(actionId() ?? ''))
  const rows = computed(() => state.value?.status === 'ready' ? state.value.rows : [])
  const message = computed(() => {
    if (!actionId()) return '请在数据面板中绑定商品操作。'
    if (!preview) return '请在编辑器中查看商品数据预览。'
    if (state.value?.status === 'error') return state.value.denied
      ? '没有权限读取商品，请联系管理员授权。' : '商品预览失败，请在数据面板中刷新。'
    if (state.value?.status !== 'ready') return '正在读取商品数据…'
    return rows.value.length ? '' : '当前没有商品。'
  })
  return {rows, message}
}
