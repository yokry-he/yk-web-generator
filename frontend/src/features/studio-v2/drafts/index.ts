import { onScopeDispose, ref, shallowRef, watch, type ShallowRef } from 'vue'
import { readDraft, writeDraft } from './storage'

export { listDrafts } from './storage'

type Status = 'loading' | 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict'

export function useDraft<T extends object>(
  owner: string, id: string, initial: T, valid: (value: unknown) => value is T,
) {
  const doc = shallowRef(initial) as ShallowRef<T>
  const status = ref<Status>('loading')
  let revision: number | undefined
  let dirty = false
  let restoring = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading: Promise<void> | undefined
  let saving: Promise<boolean> | undefined

  function schedule() {
    status.value = 'unsaved'
    clearTimeout(timer)
    timer = setTimeout(flush, 400)
  }

  watch(doc, () => {
    if (restoring) return
    dirty = true
    if (!loading && !saving && revision !== undefined && status.value !== 'conflict') schedule()
  }, { flush: 'sync' })

  async function load(discard: boolean) {
    clearTimeout(timer)
    const before = doc.value
    const replace = discard || !dirty
    if (saving) await saving
    status.value = 'loading'
    try {
      const row = await readDraft(owner, id, valid)
      const current = row?.revision ?? 0
      if (replace && before === doc.value) {
        revision = current
        dirty = false
        restoring = true
        doc.value = row?.doc ?? initial
        restoring = false
        status.value = 'saved'
      } else if (current !== (revision ?? 0)) {
        // 读取期间或首次读取失败后已经编辑，不能把陌生修订当成本地基线。
        status.value = 'conflict'
      } else {
        revision = current
        schedule()
      }
    } catch {
      status.value = 'error'
    } finally {
      loading = undefined
    }
  }

  async function save() {
    try {
      // 一个实例只有一个写入者；提交期间的替换继续沿用刚提交的修订。
      while (dirty && revision !== undefined) {
        const snapshot = doc.value
        status.value = 'saving'
        if (!await writeDraft(owner, id, valid, revision, snapshot)) {
          status.value = 'conflict'
          return false
        }
        revision++
        dirty = doc.value !== snapshot
      }
      status.value = 'saved'
      return true
    } catch {
      status.value = 'error'
      return false
    } finally {
      saving = undefined
    }
  }

  async function flush(): Promise<boolean> {
    if (loading) await loading
    clearTimeout(timer)
    if (revision === undefined || status.value === 'conflict') return false
    if (!dirty) return status.value === 'saved'
    return saving ??= save()
  }

  function reload() {
    return loading ??= load(true)
  }

  async function retry() {
    if (status.value === 'conflict') return
    if (revision === undefined || !dirty) await (loading ??= load(false))
    if (dirty) await flush()
  }

  function beforeUnload(event: BeforeUnloadEvent) {
    if (!dirty) return
    event.preventDefault()
    event.returnValue = true
    void flush()
  }

  function onVisibility() {
    if (document.visibilityState === 'hidden') void flush()
  }

  window.addEventListener('beforeunload', beforeUnload)
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', onVisibility)
  onScopeDispose(() => {
    window.removeEventListener('beforeunload', beforeUnload)
    window.removeEventListener('pagehide', flush)
    document.removeEventListener('visibilitychange', onVisibility)
    void flush()
  })

  void reload()
  return { doc, status, flush, reload, retry }
}
