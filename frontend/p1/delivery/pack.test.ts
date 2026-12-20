import { expect, it } from 'vitest'
import { posix } from 'node:path'
import { parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { makeNode } from '../designer/engine'
import { makeProject } from '../studio'
import { planDelivery } from './manifest'
import { runtime } from './pack'
import { archive } from './archive'
import { retryKey } from '../designer/visitor'

it('访客端的 Vue、类型与样式依赖都随源码交付，排除工作台和测试', () => {
  for (const [key, source] of Object.entries(runtime)) {
    expect(key).not.toMatch(/\.test\.|Designer\.vue|InspectorPanel|repository\.ts/)
    if (key.endsWith('.css')) continue
    const script = key.endsWith('.vue') ? parse(source).descriptor.scriptSetup!.content : source
    for (const imported of ts.preProcessFile(script, true, true).importedFiles) {
      const name = imported.fileName
      if (!name.startsWith('.')) continue
      const target = posix.join(posix.dirname(key), name)
      expect(runtime[target] ?? runtime[target + '.ts'], key + ' 依赖 ' + target).toBeTruthy()
    }
  }
})
it('交付只使用已保存文档，识别服务类型、未使用资源与空白页', () => {
  const source = makeProject('工作室', 2, 'form')
  expect(() => planDelivery(source)).toThrow(/已保存/)
  const root = makeNode('section')
  source.design = {
    schemaVersion: 2,
    pages: [
      { name: '主页', id: 'home', nodes: [] },
      { name: '次页', id: 'extra', nodes: [] },
    ],
  }
  expect(() => planDelivery(source)).toThrow(/首页/)
  source.design.pages[0]!.nodes.push(root)
  expect(planDelivery(source)).toMatchObject({ dynamic: false, empty: ['次页'] })
  root.children.push(makeNode('form'), makeNode('booking'), makeNode('image'))
  const records = { name: '客户咨询', access: 'owner', workflow: 'review' } as const
  root.children[0]!.form!.records = records
  const previous = JSON.stringify(source)
  expect(planDelivery(source)).toMatchObject({
    dynamic: true,
    bookings: 1,
    site: { builtins: ['forest'] },
    forms: [{ id: root.children[0]!.id, records }],
  })
  expect(JSON.stringify(source)).toBe(previous)
  Object.assign(root.children[0]!.form!.records!, { access: 'public' })
  expect(() => planDelivery(source)).toThrow(/权限/)
  source.archived = true
  expect(() => planDelivery(source)).toThrow()
})
it('交付提示能区分孤立业务页、普通导航和跨页成功流程', () => {
  const source = makeProject('工作室', 2, 'form')
  const link = makeNode('button'),
    form = makeNode('form')
  source.design = {
    schemaVersion: 2,
    pages: [
      { name: '首页', id: 'home', nodes: [link] },
      { name: '咨询', id: 'contact', nodes: [form] },
      { name: '预约', id: 'book', nodes: [makeNode('booking')] },
    ],
  }
  expect(planDelivery(source).unlinked).toEqual(['咨询', '预约'])
  link.href = '#contact'
  expect(planDelivery(source).unlinked).toEqual(['预约'])
  form.steps = [{ action: 'navigate', target: 'book' }]
  expect(planDelivery(source).unlinked).toEqual([])
})
it('对不安全文件路径拒绝打包', async () => {
  await expect(archive(new Map([['../data', 'bad']]))).rejects.toThrow()
})
it('同一表单内容重试不重复创建，修改与再次填写会重新生成请求标识', () => {
  const key = retryKey()
  const value = { a: 'one' }
  const first = key(value)
  expect(key({ ...value })).toBe(first)
  expect(key({ a: 'two' })).not.toBe(first)
  const next = key(value)
  key()
  expect(key(value)).not.toBe(next)
})
