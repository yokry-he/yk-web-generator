import { describe, expect, it } from 'vitest'
import { compareVersions, conversation, createJournal, revisionRequest } from './proposalJournal'
import type { DesignDoc } from './model'

const doc: DesignDoc = { schemaVersion: 2, pages: [] }
function result(value: string) {
  return {
    json: JSON.stringify({ changes: [{ key: 'T1', text: value }] }),
    lines: [{ key: 'T1', label: '仅界面可见的标签', after: value }],
  }
}

describe('创作方案记录', () => {
  it('按快照和有序选区隔离，不跨断点比较，清除当前范围不影响其他方案', () => {
    const journal = createJournal()
    const make = (d = doc, ids = ['a', 'b'], device = 'desktop') => journal.scope(d, ['page', device, ids])
    const a = journal.add(make(), result('一'), '第一次')
    const b = journal.add(make(doc, undefined, 'mobile'), result('二'), '第二次')
    expect(journal.list(make())).toEqual([a])
    expect(journal.list(make({ ...doc }))).toEqual([])
    expect(journal.list(make(doc, ['b', 'a']))).toEqual([])
    expect(() => compareVersions(a, b)).toThrow()
    journal.clear(make())
    expect(journal.list(b.scope)).toEqual([b])
    journal.clear()
    expect(journal.list(b.scope)).toHaveLength(0)
  })

  it('相同提案去重，支持从原版本分支，跨任务总容量有界', () => {
    const journal = createJournal()
    const a = journal.add('a', result('旧'), '初次')
    expect(journal.add('a', result('旧'), '另一次')).toBe(a)
    const b = journal.add('a', result('新'), '调整', a.id)
    const c = journal.add('a', result('其他'), '调整', a.id)
    expect(b.parent).toBe(c.parent)
    expect(conversation(journal.list('a'), c)).toEqual([a,c])
    expect(conversation([b,c], c)).toEqual([c])
    expect(conversation(journal.list('b'), c)).toEqual([])
    for (let i = 0; i < 6; i++) journal.add('b', result(String(i)), '其他任务')
    expect(journal.list('a')).toEqual([c, b])
  })

  it('再次衍生三版时保留最早的同一方案及其编号', () => {
    const journal = createJournal()
    const original = journal.add('a', result('默认'), '初次')
    for (let i = 0; i < 7; i++) journal.add('a', result(String(i)), '其他')
    expect(journal.add('a', result('默认'), '均衡')).toBe(original)
    journal.add('a', result('紧凑'), '凝练')
    journal.add('a', result('宽松'), '舒展')
    expect(journal.list('a')).toHaveLength(8)
    expect(journal.list('a')[2]).toBe(original)
  })

  it('按对象编号对比，保留新增和删除，不按数组下标猜测', () => {
    const journal = createJournal()
    const a = journal.add('w', result('保留'), '初次')
    const extra = { key: 'T2', label: '标题', after: '第二行' }
    const b = journal.add('w', { json: 'B', lines: [extra, ...a.lines] }, '续改', a.id)
    expect(compareVersions(a, b)).toEqual([{ key: 'T2', first: undefined, second: extra }])
    expect(compareVersions(b, a)[0].first).toBe(extra)
  })

  it('续改请求只含指定上一版正文，不携带界面标签或之前的指令，按 UTF-8 限制体积', () => {
    const journal = createJournal()
    const a = journal.add('privateScope', result('新标题'), '先前指令')
    const request = revisionRequest('加一个副标题', a)
    expect(request).toContain(a.json)
    expect(request).not.toMatch(/privateScope|先前指令|仅界面可见/)
    expect(() => revisionRequest('字'.repeat(11000), a)).toThrow(/32 KB/)
  })
})
