// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { makeProject, snapshot } from '../studio'
import { makeNode } from '../designer/engine'
import { maxMediaCount, webpPrefix } from '../designer/media'
import { checkProject, copyMedia, mediaBudget, mediaChoices, restoreDraft } from './changes'
import { compareProjects } from './compare'

function project(name = '画册') {
  const p = makeProject(name, 2, 'custom')
  p.pages = ['首页']
  p.design = { schemaVersion: 2, pages: [{ id: 'home', name: '首页', nodes: [makeNode('heading')] }] }
  return p
}

function media(src = 'AAAA') {
  return { id: 'upload-' + crypto.randomUUID(), name: '水面', favorite: true, src: webpPrefix + src }
}

describe('恢复旧稿', () => {
  it('只恢复创作内容，保留最新修订、收藏、归档和访问记录，两个输入不受影响', () => {
    const current = { ...project(), revision: 9, lastOpen: 17 }
    const old = { ...snapshot(current), name: '旧册', revision: 2, lastOpen: 1, favorite: true, archived: true, owner: '外部字段' }
    const restored = restoreDraft(current, old)
    expect(restored).toMatchObject({ name: '旧册', revision: 9, lastOpen: 17, favorite: false, archived: false })
    expect(restored).not.toHaveProperty('owner')
    restored.design!.pages[0].nodes.length = 0
    expect(old.design!.pages[0].nodes).toHaveLength(1)
    expect(current.design!.pages[0].nodes).toHaveLength(1)
  })
  it('允许旧版设计和仅含蓝图的完整项目，不将缺失设计误作保留当前设计', () => {
    const current = project()
    const old = snapshot(current)
    old.design!.schemaVersion = 1
    expect(restoreDraft(current, old).design?.schemaVersion).toBe(1)
    delete old.design
    expect(restoreDraft(current, old).design).toBeUndefined()
    expect(compareProjects(current, old).layers.removed).toBe(1)
  })
  it('拒绝跨项目、摘要、无效蓝图、页面不一致、损坏图层和归档目标', () => {
    const current = project()
    for (const patch of [
      { id: 'other' }, { summaryOnly: true as const }, { cover: 'constructor' as const },
      { name: ' ' }, { pages: ['首页', '首页 '] }, { pages: ['不同页'] }, { data: null },
      { design: null }, { design: { schemaVersion: 3, pages: [] } },
    ]) {
      expect(() => restoreDraft(current, { ...current, ...patch } as typeof current)).toThrow('invalidProject')
    }
    const old = snapshot(current)
    old.design!.pages[0].nodes[0].style.width = -4
    expect(() => restoreDraft(current, old)).toThrow('invalidProject')
    expect(() => restoreDraft({ ...current, archived: true }, current)).toThrow('denied')
  })
})

describe('按恢复方向比较', () => {
  it('稳定 ID 区分改名与删除；插入首项不误报兄弟和祖先变化，能识别图层文案与样式', () => {
    const current = project()
    const node = makeNode('section')
    node.children = [makeNode('text'), makeNode('text')]
    node.children[1].text = '当前文案'
    current.design!.pages[0].nodes = [node]
    const target = snapshot(current)
    const page = target.design!.pages[0]
    target.pages[0] = page.name = '旧首页'
    const children = page.nodes[0].children
    children[1].text = '旧文案'
    children[1].mobile = { width: 50 }
    children.unshift(makeNode('button'))
    const diff = compareProjects(current, target)
    expect(diff.pages).toEqual({ added: 0, removed: 0, changed: 1 })
    expect(diff.layers).toEqual({ added: 1, removed: 0, changed: 1 })
    expect(diff.changes).toContainEqual({
      label: expect.stringContaining('样式、文案'), before: '当前文案', after: '旧文案',
    })
    children.reverse()
    expect(compareProjects(current, target).layers.changed).toBe(2)
  })
  it('忽略键顺序和管理状态，变量、素材、蓝图独立比较，不输出图片正文', () => {
    const current = project()
    current.design!.pages[0].nodes[0].style = { width: 50, radius: 4 }
    const target = snapshot(current)
    target.favorite = true
    target.design!.pages[0].nodes[0].style = { radius: 4, width: 50 }
    expect(compareProjects(current, target).changes).toHaveLength(0)
    target.rules = '只在工作日开放'
    target.design!.variables = [{ key: 'a', value: '新值' }]
    target.design!.media = [media()]
    const { changes } = compareProjects(current, target)
    expect(changes).toHaveLength(3)
    expect(JSON.stringify(changes)).not.toContain(webpPrefix)
  })
})

describe('独立素材副本', () => {
  it('按内容去重，处理同 ID 不同图片，清除收藏，不改变两个原稿', () => {
    const current = project()
    const source = project()
    const item = media()
    current.design!.media = [item]
    source.design!.media = [{ ...item, src: webpPrefix + 'BBBB' }, media('AAAA'), media('BBBB')]
    expect(mediaChoices(current, source).map((c) => c.duplicate)).toEqual([false, true, true])
    const copy = copyMedia(current, source, [item.id], true)
    const added = copy.design!.media![0]
    expect(added).toMatchObject({ name: '水面', src: webpPrefix + 'BBBB', favorite: false })
    expect(added.id).not.toBe(item.id)
    expect(source.design!.media[0].favorite).toBe(true)
    expect(current.design!.media).toEqual([item])
    expect(() => copyMedia(copy, source, [item.id], true)).toThrow('invalidProject')
    expect(() => copyMedia(current, source, [item.id, item.id], true)).toThrow('invalidProject')
    expect(() => copyMedia(current, source, ['missing'], true)).toThrow('invalidProject')
    expect(() => copyMedia(current, current, [item.id], true)).toThrow('denied')
    expect(() => copyMedia(current, { ...source, archived: true }, [item.id], true)).toThrow('denied')
  })
  it('检查张数、编码长度、账号 UTF-8 预算和异常来源，整批失败不部分复制', () => {
    const current = project()
    const source = project()
    const item = media('ABCD')
    source.design!.media = [item]
    current.design!.media = Array.from({ length: maxMediaCount }, () => media())
    expect(() => copyMedia(current, source, [item.id], false)).toThrow('tooLarge')
    current.design!.media = [media('AAAA'.repeat(174994))]
    expect(() => copyMedia(current, source, [item.id], false)).toThrow('tooLarge')
    current.design!.media = []
    current.rules = '中'.repeat(350000)
    expect(mediaBudget(current, true).length).toBe(0)
    expect(() => copyMedia(current, source, [item.id], true)).toThrow('tooLarge')
    expect(copyMedia(current, source, [item.id], false).design?.media).toHaveLength(1)
    source.design!.media[0].src = 'https://example.com/image'
    expect(() => checkProject(source, source.id)).toThrow('invalidProject')
    expect(current.design!.media).toHaveLength(0)
  })
})
