import { expect, it } from 'vitest'
import { makeNode } from '../designer/engine'
import type { DesignNode } from '../designer/model'
import { makeProject } from '../studio'
import { planDelivery } from './manifest'
import { preflight } from './preflight'
import { runtimeExample } from './runtimeOptions'

function table(feed?: string, value = '在库') {
  const node = makeNode('widget')
  node.widget = {
    kind: 'table', items: [{ label: '设备', value }],
    dataset: { feed, label: '名称', value: '状态', pageSize: 5, searchable: true, sortable: true },
  }
  return node
}

function plan(...nodes: DesignNode[]) {
  const group = makeNode('section')
  group.children = nodes
  return planDelivery({
    ...makeProject('公开数据示例', 1, 'custom'),
    design: { schemaVersion: 2, pages: [{ name: '台账', id: 'home', nodes: [group] }] },
  })
}

it('仅投影具名数据集的绑定两列，同名同内容只交付一份，不携带其他组件、表单或图片字段', () => {
  const first = table('devices')
  first.widget!.items[0].asset = 'forest'
  const form = makeNode('form')
  form.form!.records = { name: '借用单', access: 'owner', workflow: 'review' }
  const result = plan(first, table('devices'), table(undefined, '不属于该接口'), form)
  expect(result.snapshots).toEqual([{
    feed: 'devices', page: '台账', uses: 2, rows: [{ 名称: '设备', 状态: '在库' }],
  }])
  expect(preflight(result).findings.filter(item => item.category === '运行环境')).toMatchObject([
    { title: '核对公开快照 · 1 行', location: '台账 等 2 处 · /api/public/datasets/devices' },
  ])
})

it('冲突、列名空白和按 UTF-8 编码超限仅允许外部反代，不影响其他数据源', () => {
  const spaced = table('spaced')
  spaced.widget!.dataset!.label += ' '
  const large = table('large')
  large.widget!.items = Array.from({ length: 100 }, () => ({ label: '设备', value: '\u0001'.repeat(500) }))
  const result = plan(table('devices'), table('devices', '检修'), spaced, large, table('ok'))
  expect(result.snapshots.map(item => item.reason)).toEqual([
    '同名数据源的列或内容不一致', '列名首尾有空白', '对象数组超过 256 KiB', undefined,
  ])
  for (const feed of ['devices', 'spaced', 'large', 'missing', 'ok\nEVIL=1']) {
    expect(() => runtimeExample(result.snapshots, { port: 8080, feeds: [feed] })).toThrow()
  }
  expect(runtimeExample(result.snapshots, { port: 9001, feeds: ['ok'] }))
    .toBe('STUDIO_ADDR=127.0.0.1:9001\nSTUDIO_PUBLIC_DATASETS=ok\n')
})

it('默认不启用公开接口，拒绝错误端口和非法数据源', () => {
  expect(runtimeExample(plan(table('devices')).snapshots))
    .toBe('STUDIO_ADDR=127.0.0.1:8080\nSTUDIO_PUBLIC_DATASETS=\n')
  for (const port of [0, 1.5, 65536, NaN]) expect(() => runtimeExample([], { port, feeds: [] })).toThrow()
  expect(() => plan(table('../devices'))).toThrow(/标识/)
})
