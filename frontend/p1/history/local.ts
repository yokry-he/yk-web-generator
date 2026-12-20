import type { Project, Space } from '../studio'
import type { Revision } from '../repository'

export const historyLimit = 8
const storeName = 'revisions'
type Key = [Space, string, number, number]

// 与主保存的 localStorage 完全分离。时间放在复合键尾部，列版本时无需解码图片和图层。
function openCache() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('yk-p1-history-v1', 1)
    let blocked = false
    request.onblocked = () => {
      blocked = true
      reject(new Error('本机历史缓存暂不可用'))
    }
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
  })
}

async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>) {
  const db = await openCache()
  try {
    const tx = db.transaction(storeName, mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    const [value] = await Promise.all([run(tx.objectStore(storeName)), done])
    return value
  } finally {
    db.close()
  }
}

function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function keys(store: IDBObjectStore, space: Space, id: string) {
  const range = IDBKeyRange.bound([space, id], [space, id, Infinity])
  return (await read(store.getAllKeys(range))) as Key[]
}

// 不延迟设计器保存。打开抽屉时等同项目的最后一次缓存事务结束，失败单独提示。
const pending = new Map<string, Promise<boolean>>()
export function cachePrevious(space: Space, previous: Project) {
  const key = space + ':' + previous.id
  const task = transaction('readwrite', async (store) => {
    const rows = await keys(store, space, previous.id)
    const revision = (rows.at(-1)?.[2] ?? 0) + 1
    store.add(previous, [space, previous.id, revision, previous.updated])
    for (const old of rows.slice(0, Math.max(0, rows.length + 1 - historyLimit))) store.delete(old)
    return true
  }).catch(() => false)
  pending.set(key, task)
}

export async function localRevisions(space: Space, id: string) {
  const missed = (await pending.get(space + ':' + id)) === false
  const rows = await transaction('readonly', (store) => keys(store, space, id))
  return { missed, revisions: rows.reverse().map(([, , revision, updated]) => ({ revision, updated })) }
}

export function localRevision(space: Space, id: string, row: Revision): Promise<Project> {
  return transaction('readonly', (store) => read(store.get([space, id, row.revision, row.updated])))
}
