import { computed, onScopeDispose, reactive, ref, watch } from 'vue'
import { draftFromRow, priceInCents, ProductRequestError, readProducts, saveProduct, type ProductCatalog, type ProductDraft } from './products'

function sameOperation(a: ProductCatalog, b: ProductCatalog) {
  return a.actionId === b.actionId && a.canEdit === b.canEdit
}

function appendBatch(current: ProductCatalog, next: ProductCatalog, after: string): ProductCatalog {
  if (next.nextCursor !== undefined && BigInt(next.nextCursor) <= BigInt(after)) throw new Error('商品游标没有前进')
  const known = new Set(current.rows.map(row => row.id))
  const rows = [...current.rows]
  for (const row of next.rows) {
    if (known.has(row.id)) continue
    known.add(row.id)
    rows.push(row)
  }
  return { ...next, rows }
}

export function useProductCatalog(documentId: () => string) {
  const catalog = ref<ProductCatalog | null>(null)
  const loading = ref(false)
  const saving = ref(false)
  const loadError = ref('')
  const notice = ref('')
  const selectedId = ref('')
  const revealIndex = ref(0)
  let loadedBatches = 0
  const drafts = reactive(new Map<string, ProductDraft>())
  const selected = computed(() => catalog.value?.rows.find(row => row.id === selectedId.value))
  const draft = computed(() => selected.value && drafts.get(selected.value.id))
  let current: AbortController | undefined

  // 文档切换、重新读取及卸载都使上一次请求失效，包括已经收到但仍在解析的响应。
  function nextRequest() {
    current?.abort()
    current = new AbortController()
    return current.signal
  }

  function select(id: string) {
    if (!catalog.value || saving.value || loading.value) return
    const row = catalog.value.rows.find(item => item.id === id)
    if (!row) return
    if (!drafts.has(id)) drafts.set(id, draftFromRow(row))
    selectedId.value = id
    notice.value = ''
  }

  function clearCatalog() {
    catalog.value = null
    selectedId.value = ''
    revealIndex.value = 0
    loadedBatches = 0
    drafts.clear()
  }

  function readFailure(error: unknown, fallback: string) {
    const status = error instanceof ProductRequestError ? error.status : 0
    if ([401,403,404].includes(status)) clearCatalog()
    loadError.value = status === 403 ? '此账号没有查看商品的权限。'
      : status === 404 ? '当前站点没有已发布的商品管理页。' : fallback
  }

  async function load() {
    if (saving.value) return
    const signal = nextRequest()
    loading.value = true
    loadError.value = ''
    notice.value = ''
    try {
      const doc = documentId()
      let next = await readProducts(doc, signal)
      if (signal.aborted) return
      let batches = 1
      const previous = catalog.value
      const target = selectedId.value ? BigInt(selectedId.value) : null
      // 并发插入可能把所选记录推到后一批；至少读回原批次数，并继续沿主键读到该记录的位置。
      while (previous && sameOperation(previous, next) && next.nextCursor &&
        (batches < loadedBatches || (target !== null && BigInt(next.nextCursor) < target))) {
        const after = next.nextCursor
        const batch = await readProducts(doc, signal, after)
        if (signal.aborted) return
        if (!sameOperation(next, batch)) {
          next = await readProducts(doc, signal)
          if (signal.aborted) return
          batches = 1
          break
        }
        next = appendBatch(next, batch, after)
        batches++
      }
      if (!previous || !sameOperation(previous, next) || !next.canEdit) drafts.clear()
      loadedBatches = batches
      drafts.delete(selectedId.value)
      catalog.value = next
      loading.value = false
      const row = next.rows.find(item => item.id === selectedId.value) ?? next.rows[0]
      selectedId.value = ''
      if (row) {
        select(row.id)
        revealIndex.value = next.rows.indexOf(row)
      }
    } catch (error) {
      if (!signal.aborted) readFailure(error, '暂时无法读取商品，请稍后重试。')
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  async function loadMore() {
    const data = catalog.value
    const after = data?.nextCursor
    if (!data || after === undefined || loading.value || saving.value) return
    const signal = nextRequest()
    loading.value = true
    loadError.value = ''
    try {
      const batch = await readProducts(documentId(), signal, after)
      if (signal.aborted) return
      if (!sameOperation(data, batch)) {
        // 旧动作的游标不适用于新动作；切换读取权限时也重新从第一页开始。
        clearCatalog()
        await load()
        return
      }
      const next = appendBatch(data, batch, after)
      catalog.value = next
      loadedBatches++
      if (next.rows.length > data.rows.length) revealIndex.value = data.rows.length
    } catch (error) {
      if (!signal.aborted) readFailure(error, '暂时无法载入下一批商品，请重试。')
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  async function save() {
    const row = selected.value
    const data = catalog.value
    const edit = draft.value
    if (!data?.canEdit || !row || !edit || edit.conflict || saving.value || loading.value) return
    const cents = priceInCents(edit.price)
    if (cents === null || (cents === row.priceCents && edit.listed === row.listed)) return
    const signal = nextRequest()
    saving.value = true
    notice.value = ''
    edit.error = ''
    try {
      const updated = await saveProduct(documentId(), row.id, signal, {
        actionId: data.actionId, expectedRevision: edit.revision, priceCents: cents, listed: edit.listed,
      })
      if (signal.aborted) return
      data.rows = data.rows.map(item => item.id === row.id ? updated : item)
      drafts.set(row.id, draftFromRow(updated))
      notice.value = '已保存商品更改。'
    } catch (error) {
      if (signal.aborted) return
      const status = error instanceof ProductRequestError ? error.status : 0
      if (status === 409) {
        edit.conflict = true
        edit.error = '商品或管理操作已更新。草稿已保留，重新读取后可继续编辑。'
      } else if (status === 403 || status === 404) {
        edit.conflict = true
        edit.error = '商品或操作已不可用，请重新读取以确认访问权限。'
      } else {
        edit.error = status === 400 ? '提交值超出此商品允许的范围，请核对价格后重试。' : '保存失败，草稿已保留，可以重试。'
      }
    } finally {
      if (!signal.aborted) saving.value = false
    }
  }

  watch(documentId, () => {
    clearCatalog()
    saving.value = false
    void load()
  }, { immediate: true })
  onScopeDispose(() => current?.abort())
  return { catalog, loading, saving, loadError, notice, selectedId, selected, draft, revealIndex, select, load, loadMore, save }
}
