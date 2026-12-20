type Validator<T> = (value: unknown) => value is T
type Summary = { id: string; title: string; updatedAt: number }
type Row<T> = Summary & { owner: string; revision: number; doc: T }

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('yk-studio-v2-drafts', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('drafts', { keyPath: ['owner', 'id'] })
      // 标题投影进索引，列表只读键，不反序列化含内嵌图片的正文。
      store.createIndex('recent', ['owner', 'updatedAt', 'id', 'title'])
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

async function transaction<R>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<R>) {
  const db = await openDatabase()
  try {
    const tx = db.transaction('drafts', mode)
    // put 请求成功后仍可能因配额等原因回滚，以事务提交为准。
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    const [result] = await Promise.all([run(tx.objectStore('drafts')), committed])
    return result
  } finally {
    db.close()
  }
}

function titleOf(doc: object) {
  return 'title' in doc && typeof doc.title === 'string' ? doc.title : ''
}

async function get<T extends object>(store: IDBObjectStore, owner: string, id: string, valid: Validator<T>) {
  if (!owner.trim() || !id.trim()) throw new Error('缺少草稿所属账号或项目')
  const row = await new Promise<Row<T> | undefined>((resolve, reject) => {
    const request = store.get([owner, id])
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  if (row !== undefined && (
    !Number.isSafeInteger(row.revision) || row.revision < 1 ||
    !Number.isSafeInteger(row.updatedAt) || !valid(row.doc) || row.title !== titleOf(row.doc)
  )) throw new Error('草稿记录损坏')
  return row
}

export function readDraft<T extends object>(owner: string, id: string, valid: Validator<T>) {
  return transaction('readonly', store => get(store, owner, id, valid))
}

export function writeDraft<T extends object>(
  owner: string, id: string, valid: Validator<T>, revision: number, doc: T,
) {
  return transaction('readwrite', async store => {
    // 比较和写入必须在同一事务内，修订号 0 只代表尚无记录。
    const current = await get(store, owner, id, valid)
    if ((current?.revision ?? 0) !== revision) return false
    if (!valid(doc) || !Number.isSafeInteger(revision + 1)) throw new Error('无效草稿')
    store.put({ owner, id, revision: revision + 1, title: titleOf(doc), updatedAt: Date.now(), doc })
    return true
  })
}

export function listDrafts(owner: string): Promise<Summary[]> {
  return transaction('readonly', store => new Promise<Summary[]>((resolve, reject) => {
    const rows: Summary[] = []
    const range = IDBKeyRange.bound([owner], [owner, Infinity])
    const request = store.index('recent').openKeyCursor(range, 'prev')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return resolve(rows)
      const [, updatedAt, id, title] = cursor.key as [string, number, string, string]
      rows.push({ id, title, updatedAt })
      cursor.continue()
    }
  }))
}
