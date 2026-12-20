import { expect, it, vi } from 'vitest'
import { makeNode } from '../designer/engine'
import { makeProject, type Project } from '../studio'
import { backupFileLimit, freshProject, nameBudget, readBackup, suggestedName } from './backup'

function sample(): Project {
  return {
    ...makeProject('原稿', 2, 'form'), pages: ['首页'], revision: 9, archived: true, favorite: true, version: 'v2',
    design: { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [makeNode('heading')] }] },
  }
}
const file = (raw: string, name = 'studio-demo.json') => new File([raw], name, { type: 'application/json' })

it('兼容 Designer 两版 JSON 和仅蓝图项目，清除项目身份，内部引用与原对象相互独立', async () => {
  const original = sample()
  original.goal = '时间 09:00，内容："{[\\"name\\":true]}"'
  for (const schemaVersion of [1, 2] as const) {
    original.design!.schemaVersion = schemaVersion
    const source = await readBackup(file(JSON.stringify(original, null, 2)))
    expect(source).toEqual(original)
    const restored = freshProject(source, ' 恢复草稿 ', true)
    expect(restored).toMatchObject({
      name: '恢复草稿', design: original.design, goal: original.goal, archived: false, favorite: false, version: '',
    })
    expect(restored).not.toHaveProperty('revision')
    expect(restored.id).not.toBe(original.id)
    expect(restored.design!.pages[0].nodes).not.toBe(source.design!.pages[0].nodes)
    expect(restored.updated).toBe(restored.lastOpen)
  }
  const blueprint = makeProject('未设计', 0, 'cafe')
  expect(await readBackup(file(JSON.stringify(blueprint)))).toEqual(blueprint)
  const title = suggestedName('𠮷'.repeat(100))
  expect(Array.from(title)).toHaveLength(100)
  expect(title.endsWith(' · 恢复')).toBe(true)
  for (const name of ['  ', '𠮷'.repeat(101)]) expect(() => freshProject(original, name, false)).toThrow(/名称/)
})

it('按文件字节先拒绝超限，再严格解码 UTF-8；格式和读取错误不回显文件内容', async () => {
  const oversized = file('a'.repeat(backupFileLimit + 1))
  const read = vi.spyOn(oversized, 'arrayBuffer')
  await expect(readBackup(oversized)).rejects.toThrow(/4 MiB/)
  expect(read).not.toHaveBeenCalled()
  await expect(readBackup(file('', '空.json'))).rejects.toThrow(/空文件/)
  await expect(readBackup(file('{}', '项目.txt'))).rejects.toThrow(/\.json/)
  await expect(readBackup(new File([new Uint8Array([0xff])], 'bad.json'))).rejects.toThrow(/UTF-8/)
  await expect(readBackup(file('{"name":"未结束'))).rejects.toThrow(/JSON 格式错误/)
  const failed = file('{}')
  vi.spyOn(failed, 'arrayBuffer').mockRejectedValue(new Error('内部异常'))
  await expect(readBackup(failed)).rejects.toThrow(/无法读取/)
})

it('拒绝重名键、深层异常结构、非有限数及不安全字段', async () => {
  const raw = JSON.stringify(sample())
  await expect(readBackup(file(raw.replace('"style":', '"st\\u0079le":{},"style":')))).rejects.toThrow(/重复字段/)
  await expect(readBackup(file('['.repeat(30) + ']'.repeat(30)))).rejects.toThrow(/嵌套/)
  await expect(readBackup(file('{"__proto__":{}}'))).rejects.toThrow(/不允许/)
  await expect(readBackup(file('{"updated":1e999}'))).rejects.toThrow(/数字/)
  await expect(readBackup(file('{"name":"\\ud800"}'))).rejects.toThrow(/Unicode/)
  await expect(readBackup(file(JSON.stringify(Array(1001).fill(''))))).rejects.toThrow(/列表/)
})

it.each([
  { summaryOnly: true }, { summaryOnly: false }, { id: '../other' }, { revision: -1 },
  { updated: '昨天' }, { lastOpen: 1.2 }, { owner: 'another' }, { accountId: 'other' },
  { cover: 'constructor' }, { name: '' }, { favorite: 1 }, { data: [false] }, { pages: ['首页', ' 首页'] },
  { pages: ['其他页面'] }, { design: { schemaVersion: 3 } }, { design: null },
])('拒绝错误元数据或不完整内容 %j', async (patch) => {
  await expect(readBackup(file(JSON.stringify({ ...sample(), ...patch })))).rejects.toThrow()
})

it('引用失效、样式越界和未知配置不进入恢复预览', async () => {
  const project = sample()
  for (const bad of [{ toggleTarget: 'missing' }, { href: 'javascript:void(0)' },
    { style: { opacity: 101 } }, { unexpected: true }]) {
    project.design!.pages[0].nodes = [{ ...makeNode('button'), ...bad }]
    await expect(readBackup(file(JSON.stringify(project)))).rejects.toThrow(/项目内容/)
  }
})

it('账号版以 UTF-8 计量含包装的实际创建请求，演示版仍受文件上限和本机存储保护', async () => {
  const source = sample()
  source.rules = 'x'.repeat(nameBudget(source) + new TextEncoder().encode(source.rules).length - 5)
  expect(nameBudget(source)).toBe(5)
  expect(freshProject(source, '文"', true).name).toBe('文"')
  expect(() => freshProject(source, '文"a', true)).toThrow(/1 MiB/)
  source.rules = '汉'.repeat(350000)
  const parsed = await readBackup(file(JSON.stringify(source, null, 2)))
  expect(() => freshProject(parsed, '新项目', true)).toThrow(/1 MiB/)
  expect(freshProject(parsed, '新项目', false).rules).toBe(source.rules)
  const uuid = vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce(source.id as ReturnType<Crypto['randomUUID']>)
  try {
    expect(() => freshProject(parsed, '新项目', false)).toThrow(/标识冲突/)
  } finally {
    uuid.mockRestore()
  }
})
