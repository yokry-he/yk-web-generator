// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { NSelect } from 'naive-ui'
import { createComponentNode } from '../canvas/createComponentNode'
import { createBuilderFixture } from '../core/fixtures'
import type { PublicBuilderCommand } from '../core/commands'
import { executeBuilderCommand, findBuilderNode } from '../core/commands'
import { createPersonalSitePackage } from '../packages/personal-site'
import { ComponentRegistry } from '../core/registry'
import ProjectDefinitionTree from './ProjectDefinitionTree.vue'
import BuilderResourcePanel from '../views/BuilderResourcePanel.vue'

const pkg = createPersonalSitePackage()

function open(document = createBuilderFixture(), selectedNodeId = 'hero-main') {
  return mount(BuilderResourcePanel, { props: {
    kind: 'components', document, templatePackage: pkg, selectedNodeId,
    selectedPageId: document.pages[0]!.id, createPage: () => document.pages[0]!,
  } })
}


function savedCard() {
  const doc = createBuilderFixture()
  const container = findBuilderNode(doc, 'home-hero-container')!
  const root = createComponentNode(pkg.editorComponents.get('layout.card')!, 'tile')
  const title = createComponentNode(pkg.editorComponents.get('content.heading')!, 'tile-title')
  const body = createComponentNode(pkg.editorComponents.get('content.text')!, 'tile-body')
  root.children.default = [title, body]
  container.children.default.push(root)
  return executeBuilderCommand(doc, pkg.components, {
    type: 'SaveProjectComponent', definitionId: 'tile', sourceNodeId: root.id, definition: { root, name: '作品卡',
      fields: [{ key: 'caption', nodeId: title.id, label: '作品标题', property: 'text' }] },
  }).document
}

describe('项目组件面板', () => {
  it('从页面根节点打开时说明如何选择可保存的区块', () => {
    const panel = open(createBuilderFixture(), 'home-page-root')
    expect(panel.text()).toContain('我的组件')
    expect(panel.get('[data-project-create]').attributes('disabled')).toBeDefined()
  })

  it('从选中区块创建定义，为实例字段命名，插入并选中新实例', async () => {
    const document = createBuilderFixture()
    const panel = open(document)
    expect(panel.find('[data-project-create]').exists()).toBe(true)
    await panel.get('[data-project-create]').trigger('click')
    await panel.get('[data-project-name] input').setValue('简介卡')
    await panel.get('[data-project-field-label="heading"] input').setValue('作品标题')
    await panel.get('[data-project-save]').trigger('click')
    const save = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    expect(save).toMatchObject({ type: 'SaveProjectComponent', sourceNodeId: 'hero-main', definition: {
      name: '简介卡', fields: expect.arrayContaining([expect.objectContaining({ label: '作品标题', nodeId: 'hero-main', property: 'heading' })]),
    } })
    if (save?.type !== 'SaveProjectComponent') throw new Error('缺少保存命令')
    const saved = executeBuilderCommand(document, pkg.components, save).document
    await panel.setProps({ document: saved })
    await panel.get('[data-project-search] input').setValue('未命中')
    expect(panel.find('[data-project-insert]').exists()).toBe(false)
    await panel.get('[data-project-search] input').setValue('简介')
    await panel.get('[data-project-insert]').trigger('click')
    const insert = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    expect(insert).toMatchObject({ type: 'InsertNode', node: { componentType: 'project.instance', props: { definitionId: save.definitionId } } })
    if (insert?.type !== 'InsertNode') throw new Error('缺少插入命令')
    expect(panel.emitted('select-node')).toContainEqual([insert.node.id])
    expect(findBuilderNode(document, 'hero-main')?.componentType).toBe('content.hero')
  })

  it('编辑定义默认值与实例覆盖分别发出独立命令，重置恢复继承', async () => {
    const doc = createBuilderFixture()
    const source = findBuilderNode(doc, 'hero-main')!
    const definition = { name: '简介卡', root: source, fields: [
      { key: 'title', label: '作品标题', nodeId: source.id, property: 'heading' },
    ] }
    doc.projectComponents = { card: definition }
    const panel = open(doc)
    expect(panel.find('[data-project-edit="card"]').exists()).toBe(true)
    await panel.get('[data-project-edit="card"]').trigger('click')
    await panel.get('[data-project-default="heading"] input').setValue('新版标题')
    await panel.get('[data-project-save]').trigger('click')
    const edit = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    expect(edit).toMatchObject({ type: 'SaveProjectComponent', definitionId: 'card', definition: { root: { props: { heading: '新版标题' } } } })
    expect(source.props.heading).not.toBe('新版标题')
    await panel.get('[data-project-insert="card"]').trigger('click')
    const insert = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    if (insert?.type !== 'InsertNode') throw new Error('缺少插入命令')
    const inserted = executeBuilderCommand(doc, pkg.components, insert).document
    await panel.setProps({ document: inserted, selectedNodeId: insert.node.id })
    await panel.get('[data-project-edit-instance]').trigger('click')
    await panel.get('[data-project-override="title"] input').setValue('单独标题')
    await panel.get('[data-project-apply]').trigger('click')
    const update = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    expect(update).toEqual({ type: 'UpdateProps', nodeId: insert.node.id, patch: { values: JSON.stringify({ title: '单独标题' }) } })
    if (update?.type !== 'UpdateProps') throw new Error('缺少实例更新')
    const overridden = executeBuilderCommand(inserted, pkg.components, update).document
    await panel.setProps({ document: overridden })
    await panel.get('[data-project-reset="title"]').trigger('click')
    await panel.get('[data-project-apply]').trigger('click')
    expect(panel.emitted('dispatch')?.at(-1)?.[0]).toMatchObject({ type: 'UpdateProps', patch: { values: '{}' } })
    expect(panel.find('[data-project-raw-toggle]').exists()).toBe(true)
    await panel.get('[data-project-raw-toggle]').trigger('click')
    await panel.get('[data-project-raw-overrides] textarea').setValue('{"typo":"字段不存在"}')
    const before = panel.emitted('dispatch')!.length
    await panel.get('[data-project-apply]').trigger('click')
    expect(panel.emitted('dispatch')).toHaveLength(before)
    expect(panel.get('[role="alert"]').text()).toContain('请检查')
    await panel.get('[data-project-raw-overrides] textarea').setValue('{"title":"直接输入"}')
    await panel.get('[data-project-apply]').trigger('click')
    expect(panel.emitted('dispatch')?.at(-1)?.[0]).toMatchObject({ type: 'UpdateProps', patch: { values: '{"title":"直接输入"}' } })
  })

  it('图片默认值和实例覆盖共享比例选项，并提供本地图片上传', async () => {
    const doc = createBuilderFixture()
    const root = createComponentNode(pkg.editorComponents.get('content.image')!, 'image')
    doc.projectComponents = { photo: { name: '封面', root, fields: [
      { key: 'ratio', label: '封面比例', nodeId: 'image', property: 'aspectRatio' },
      { key: 'cover', label: '封面图', nodeId: 'image', property: 'src' },
    ] } }
    const panel = open(doc)
    await panel.get('[data-project-edit="photo"]').trigger('click')
    const select = panel.get('[data-project-default="aspectRatio"]').getComponent(NSelect)
    expect(select.props('options')).toContainEqual({ label: '原图比例', value: 'natural' })
    select.vm.$emit('update:value', '16:9')
    await panel.get('[data-project-save]').trigger('click')
    expect(panel.emitted('dispatch')?.at(-1)?.[0]).toMatchObject({ definition: { root: { props: { aspectRatio: '16:9' } } } })
    await panel.get('[data-project-insert="photo"]').trigger('click')
    const insert = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    if (insert?.type !== 'InsertNode') throw new Error('缺少插入命令')
    await panel.setProps({ document: executeBuilderCommand(doc, pkg.components, insert).document, selectedNodeId: insert.node.id })
    await panel.get('[data-project-edit-instance]').trigger('click')
    expect(panel.get('[data-project-override="ratio"]').getComponent(NSelect).props('options')).toContainEqual({ label: '原图比例', value: 'natural' })
    expect(panel.find('[data-project-override="cover"] input[type="file"]').exists()).toBe(true)
  })

  it('平板显示结构编辑的设备限制', async () => {
    const panel = open()
    await panel.setProps({ breakpoint: 'tablet' })
    expect(panel.get('[data-project-create]').attributes('disabled')).toBeDefined()
    expect(panel.text()).toContain('桌面编辑器')
  })

  it('用当前内容区分同组内的同类元素，生成独立的可命名实例字段', async () => {
    const doc = createBuilderFixture()
    const container = findBuilderNode(doc, 'home-hero-container')!
    const card = createComponentNode(pkg.editorComponents.get('layout.card')!, 'source-card')
    const description = createComponentNode(pkg.editorComponents.get('content.text')!, 'description')
    const price = createComponentNode(pkg.editorComponents.get('content.text')!, 'price')
    description.props.text = '手作杯'
    price.props.text = '¥128'
    card.children.default = [description, price]
    container.children.default.push(card)
    const panel = open(doc, card.id)
    await panel.get('[data-project-create]').trigger('click')
    expect(panel.text()).toContain('¥128')
    await panel.get('[data-project-save]').trigger('click')
    const save = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    if (save?.type !== 'SaveProjectComponent') throw new Error('缺少保存命令')
    expect(save.definition.fields.map(field => field.key)).toEqual(['text', 'text2'])
    expect(new Set(save.definition.fields.map(field => field.label)).size).toBe(2)
  })

  it('在定义内添加、上移、移除元素，保留已命名的公开字段与原文档', async () => {
    const doc = savedCard()
    const panel = open(doc, 'tile')
    await panel.get('[data-project-edit="tile"]').trigger('click')
    expect(panel.find('[data-project-structure]').exists()).toBe(true)
    await panel.get('[data-project-field-label="text"] input').setValue('卡片标题')
    const select = panel.get('[data-project-add-type]').getComponent(NSelect)
    expect(select.props('options')).not.toContainEqual(expect.objectContaining({ value: 'project.instance' }))
    select.vm.$emit('update:value', 'content.button')
    await panel.get('[data-project-add]').trigger('click')
    expect(panel.find('[data-project-default="label"]').exists()).toBe(true)
    await panel.get('[data-project-move-up]').trigger('click')
    await panel.get('[data-project-structure-node="tile-body"]').trigger('click')
    await panel.get('[data-project-remove]').trigger('click')
    await panel.get('[data-project-save]').trigger('click')
    const cmd = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    if (cmd?.type !== 'SaveProjectComponent') throw new Error('缺少结构更新')
    expect(cmd.definition.root.children.default.map(n => n.componentType)).toEqual(['content.heading','content.button'])
    expect(cmd.definition.fields).toEqual([{ key: 'caption', nodeId: 'tile-title', label: '卡片标题', property: 'text' }])
    expect(doc.projectComponents!.tile!.root.children.default[1]!.id).toBe('tile-body')
  })

  it('保护正在使用的实例覆盖，允许拖动同一插槽的元素', async () => {
    const doc = executeBuilderCommand(savedCard(), pkg.components, {
      type: 'UpdateProps', nodeId: 'tile', patch: { values: '{"caption":"已有标题"}' },
    }).document
    const panel = open(doc, 'tile')
    await panel.get('[data-project-edit="tile"]').trigger('click')
    expect(panel.find('[data-project-structure]').exists()).toBe(true)
    await panel.get('[data-project-structure-node="tile-title"]').trigger('click')
    expect(panel.get('[data-project-remove]').attributes('disabled')).toBeDefined()
    expect(panel.text()).toContain('作品标题')
    expect(panel.text()).toContain('恢复默认')
    await panel.get('[data-project-drag="tile-title"]').trigger('dragstart')
    await panel.get('[data-project-drop="tile-body"]').trigger('drop', { clientY: 20 })
    await panel.get('[data-project-save]').trigger('click')
    const cmd = panel.emitted<[PublicBuilderCommand]>('dispatch')?.at(-1)?.[0]
    if (cmd?.type !== 'SaveProjectComponent') throw new Error('缺少排序更新')
    expect(cmd.definition.root.children.default.map(n => n.id)).toEqual(['tile-body','tile-title'])
  })

  it('在不识别旧主题标识时用组件包主题预览当前草稿', async () => {
    const panel = open(savedCard(), 'tile')
    await panel.get('[data-project-edit="tile"]').trigger('click')
    const details = panel.get('details')
    details.element.open = true
    await details.trigger('toggle')
    await flushPromises()
    expect(panel.get('.project-definition__canvas [data-builder-output]').attributes('data-theme')).toBe(pkg.themeIds[0])
  })

  it('根据槽位容量限制添加与移除', async () => {
    const registry = new ComponentRegistry()
    const card = pkg.components.get('layout.card', 1)!
    card.slots.default = { min: 1, max: 1, accepts: ['content.text'] }
    registry.register(card)
    registry.register(pkg.components.get('content.text', 1)!)
    const root = createComponentNode(pkg.editorComponents.get('layout.card')!, 'single')
    root.children.default = [createComponentNode(pkg.editorComponents.get('content.text')!, 'only')]
    const tree = mount(ProjectDefinitionTree, { props: { root, selectedId: 'single', usedFields: [],
      templatePackage: { ...pkg, components: registry }, prepareChange: () => true } })
    expect(tree.find('[data-project-add]').exists()).toBe(false)
    await tree.setProps({ selectedId: 'only' })
    expect(tree.get('[data-project-remove]').attributes('disabled')).toBeDefined()
    expect(tree.text()).toContain('至少保留 1 个子元素')
  })

  it('编辑中定义发生变化时保留本地草稿，阻止覆盖新定义', async () => {
    const doc = savedCard()
    const panel = open(doc, 'tile')
    await panel.get('[data-project-edit="tile"]').trigger('click')
    await panel.get('[data-project-name] input').setValue('本地草稿')
    const changed = structuredClone(doc)
    changed.projectComponents!.tile!.name = '其他修改'
    await panel.setProps({ document: changed })
    await panel.get('[data-project-save]').trigger('click')
    expect(panel.emitted('dispatch')).toBeUndefined()
    expect(panel.get('[role="alert"]').text()).toContain('重新打开')
    expect(panel.get('[data-project-name] input').element).toHaveProperty('value', '本地草稿')
  })
})
