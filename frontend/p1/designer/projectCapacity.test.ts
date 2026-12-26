import { expect, it } from 'vitest'
import { applyCommand, makeNode, validateDesign } from './engine'
import type { DesignDoc } from './model'

it('v2 跨五页编辑，保持单页和全局边界，v1 不扩容', () => {
  const sample = makeNode('heading')
  const pages = Array.from({ length: 5 }, (_, i) => ({
    id: 'page' + i, name: '页面' + i,
    nodes: Array.from({ length: 1000 }, (_, j) => ({ ...sample, id: 'n' + i + '-' + j })),
  }))
  const doc: DesignDoc = { schemaVersion: 2, pages }
  validateDesign(doc)
  expect(() => validateDesign({ ...doc, schemaVersion: 1 })).toThrow(/1000/)
  const updated = applyCommand(doc, 'page4', { type: 'patch', id: 'n4-999', patch: { text: '尾页' } })
  expect(updated.pages[4].nodes[999].text).toBe('尾页')
  const node = makeNode('text')
  expect(() => applyCommand(doc, 'page4', {
    type: 'addPage', page: { id: 'extra', name: '超额', nodes: [node] },
  })).toThrow(/5000/)
  const single = { ...doc, pages: [pages[0]] }
  expect(() => applyCommand(single, 'page0', {
    type: 'insert', node, to: { parentId: null, index: 0 },
  })).toThrow(/1000/)
})
