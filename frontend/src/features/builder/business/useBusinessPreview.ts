import { inject, onScopeDispose, shallowReactive, watch } from 'vue'
import { BusinessRequestError, createBusinessApi } from './api'
import { businessPreviewKey, type BusinessPreview, type PreviewCollection, type PreviewState } from './previewContext'

// 查询与商品操作共享失效规则，但各自的结果严格分开。文档切换、刷新或卸载后丢弃迟到结果。
function previewCollection<Row>(documentId: () => string | undefined,
  read: (documentId: string, id: string) => Promise<{rows: Row[]}>): PreviewCollection<Row> {
  const states = shallowReactive(new Map<string, PreviewState<Row>>())
  const active = new Map<string, symbol>()
  watch(documentId, () => { active.clear(); states.clear() }, {flush:'sync'})
  onScopeDispose(() => active.clear())
  async function load(id: string, refresh = false) {
    const document = documentId()
    if (!document || (!refresh && states.has(id))) return
    const token = Symbol()
    active.set(id, token)
    states.set(id, {status:'loading'})
    try {
      const {rows} = await read(document, id)
      if (!Array.isArray(rows)) throw new Error('预览响应无效')
      if (active.get(id) === token) states.set(id, {status:'ready',rows})
    } catch (err) {
      if (active.get(id) !== token) return
      const denied = err instanceof BusinessRequestError && (err.status === 403 || err.status === 401)
      states.set(id, denied ? {status:'error',denied:true} : {status:'error'})
    }
  }
  return {states,load}
}
export function createBusinessPreview(documentId: () => string | undefined): BusinessPreview {
  const api = createBusinessApi()
  return {...previewCollection(documentId, api.preview), actions:previewCollection(documentId, api.actionPreview)}
}
export function useBusinessPreview(documentId: () => string | undefined) {
  return inject(businessPreviewKey, null) ?? createBusinessPreview(documentId)
}
