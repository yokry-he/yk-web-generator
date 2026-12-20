// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import CanvasSurface from './CanvasSurface.vue'
import { createHistory } from './engine'
import type { WidgetConfig, WidgetKind } from './model'
import { provideWidgetFocus } from './useWidgetFocus'
import WidgetBlock from './WidgetBlock.vue'
import WidgetEditor from './WidgetEditor.vue'
import { makeWidget } from './widgets'

enableAutoUnmount(afterEach)

const assets = { cabin: '/cabin.webp', museum: '/museum.webp', forest: '/forest.webp' }

// 使用真实的不可变命令，确保引擎复制组件配置后仍能定位到同一编辑项。
function studio(kind: WidgetKind = 'carousel') {
  const history = createHistory({
    schemaVersion: 2,
    pages: [{ id: 'p', name: '首页', nodes: [makeWidget(kind), makeWidget(kind)] }],
  })
  const doc = shallowRef(history.doc)
  const page = ref('p')
  const layer = ref(0)
  const preview = ref(false)
  const inspector = ref(true)
  const surface = computed(() => ({ ...doc.value.pages[0], id: page.value }))
  const selected = computed(() => surface.value.nodes[layer.value])
  const change = (widget: WidgetConfig) => {
    history.dispatch('p', { type: 'patch', id: selected.value.id, patch: { widget } })
    doc.value = history.doc
  }
  const wrapper = mount(
    defineComponent({
      setup() {
        provideWidgetFocus(
          () => page.value,
          () => (preview.value ? undefined : selected.value),
        )
        return () => [
          h(CanvasSurface, {
            page: surface.value,
            selectedId: selected.value.id,
            device: 'desktop',
            assets,
            preview: preview.value,
          }),
          // 关联实例也会以预览模式渲染源配置。
          h('div', { class: 'instance' }, [
            h(WidgetBlock, { config: selected.value.widget!, assets, preview: true }),
          ]),
          inspector.value && !preview.value
            ? h(WidgetEditor, {
                key: selected.value.id,
                config: selected.value.widget!,
                assets,
                onChange: change,
              })
            : null,
        ]
      },
    }),
    { attachTo: document.body },
  )
  const canvas = (index = 0) => wrapper.getComponent(CanvasSurface).findAllComponents(WidgetBlock)[index]
  const instance = () => wrapper.get('.instance')
  const editor = () => wrapper.getComponent(WidgetEditor)
  const choices = () => editor().findAll<HTMLButtonElement>('.widget-editor-choice')
  const action = (label: string) =>
    editor()
      .get('button[aria-label="' + label + '"]')
      .trigger('click')
  const click = (text: string) =>
    editor()
      .findAll('button')
      .find((el) => el.text() === text)!
      .trigger('click')
  const current = () => canvas(layer.value).get('.widget-caption .widget-label').text()
  return {
    history,
    doc,
    page,
    layer,
    preview,
    inspector,
    canvas,
    instance,
    editor,
    choices,
    action,
    click,
    current,
  }
}

describe('组件的临时编辑选择', () => {
  it('只切换当前图层的画布图片，不写历史；更新标题与素材后保留位置', async () => {
    const { canvas, instance, editor, choices, history, action, current } = studio()
    const before = history.doc
    await choices()[1].trigger('click')
    expect(choices()[1].attributes('aria-pressed')).toBe('true')
    expect(current()).toBe('艺术展馆')
    expect(canvas().get('img').attributes('src')).toContain('/museum.webp')
    expect(canvas(1).get('img').attributes('alt')).toBe('山间小屋')
    expect(instance().get('img').attributes('alt')).toBe('山间小屋')
    expect(history.doc).toBe(before)
    expect(history.canUndo).toBe(false)
    expect(editor().emitted('change')).toBeUndefined()

    const title = editor().get('input[aria-label="图片标题 2"]')
    await title.setValue('新展览')
    await title.trigger('keydown', { key: 'Enter' })
    expect(current()).toBe('新展览')
    await action('替换轮播图片 2')
    await action('forest')
    expect(canvas().get('img').attributes('src')).toContain('/forest.webp')
    const original = before.pages[0].nodes[0].widget!
    expect(history.doc.pages[0].nodes[0].widget).toEqual({
      ...original,
      items: original.items.map((item, index) =>
        index === 1 ? { ...item, label: '新展览', asset: 'forest' } : item,
      ),
    })
  })

  it('方向键循环，首尾键跳转；移动、增删与撤销后焦点和画布对应', async () => {
    const { choices, action, click, current, history, doc, editor } = studio()
    await choices()[0].trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(choices()[2].element)
    expect(current()).toBe('森林步道')
    await choices()[2].trigger('keydown', { key: 'Home' })
    expect(current()).toBe('山间小屋')
    await choices()[0].trigger('keydown', { key: 'End' })
    await action('上移第 3 项')
    expect(choices()[1].attributes('aria-pressed')).toBe('true')
    expect(current()).toBe('森林步道')
    history.undo()
    doc.value = history.doc
    await nextTick()
    expect(current()).toBe('森林步道')
    history.redo()
    doc.value = history.doc
    await nextTick()
    expect(current()).toBe('森林步道')
    await action('删除第 1 项')
    await click('确认删除')
    expect(current()).toBe('森林步道')
    await action('删除第 1 项')
    await click('确认删除')
    expect(current()).toBe('艺术展馆')
    await click('添加项目')
    expect(current()).toBe('图片标题 2')
    expect(document.activeElement).toBe(editor().get('input[aria-label="图片标题 2"]').element)
    await action('删除第 2 项')
    await editor().trigger('keydown', { key: 'Escape' })
    expect(current()).toBe('图片标题 2')
    expect(document.activeElement).toBe(editor().get('[aria-label="删除第 2 项"]').element)
    await action('删除第 2 项')
    await click('确认删除')
    expect(current()).toBe('艺术展馆')
  })

  it('长列表仅当前行进入 Tab 顺序，首尾跳转只滚动本列表，多个设计器间不抢焦点', async () => {
    const a = studio()
    const b = studio()
    const list = b.editor().get<HTMLElement>('.widget-editor-list').element
    // happy-dom 不做布局，模拟每行 42px、列表可容纳四行的几何信息。
    Object.defineProperty(list, 'clientHeight', { value: 168 })
    const offset = (row: Element, index: number) => {
      Object.defineProperties(row, { offsetTop: { value: 42 * index }, offsetHeight: { value: 42 } })
    }
    await b.choices()[0].trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(b.choices()[2].element)
    expect(a.current()).toBe('山间小屋')
    await b.click('添加项目')
    await b.click('添加项目')
    Array.from(list.children).forEach(offset)
    await b.choices()[4].trigger('keydown', { key: 'Home' })
    await b.choices()[0].trigger('keydown', { key: 'End' })
    expect(list.scrollTop).toBe(42)
    expect(b.choices().map((choice) => choice.element.tabIndex)).toEqual([-1, -1, -1, -1, 0])
    expect(list.querySelectorAll('button[tabindex="0"]:not(:disabled)')).toHaveLength(3)
    await b.choices()[4].trigger('keydown', { key: 'Home' })
    expect(list.scrollTop).toBe(0)
  })

  it('收起属性不丢选择，切换图层、页面或预览均复位，预览翻页不反写', async () => {
    const { choices, inspector, current, layer, page, preview, canvas } = studio()
    await choices()[2].trigger('click')
    inspector.value = false
    await nextTick()
    expect(current()).toBe('森林步道')
    inspector.value = true
    await nextTick()
    expect(choices()[2].attributes('aria-pressed')).toBe('true')
    layer.value = 1
    await nextTick()
    expect(current()).toBe('山间小屋')
    await choices()[1].trigger('click')
    layer.value = 0
    await nextTick()
    expect(current()).toBe('山间小屋')
    await choices()[1].trigger('click')
    page.value = '另一页'
    await nextTick()
    expect(current()).toBe('山间小屋')
    await choices()[1].trigger('click')
    preview.value = true
    await nextTick()
    expect(current()).toBe('山间小屋')
    await canvas().get('[aria-label="上一张"]').trigger('click')
    expect(current()).toBe('森林步道')
    preview.value = false
    await nextTick()
    expect(current()).toBe('山间小屋')
    expect(choices()[0].attributes('aria-pressed')).toBe('true')
  })

  it.each([
    ['tabs', '[role="tab"][aria-selected="true"]'],
    ['accordion', '[aria-expanded="true"]'],
    ['table', 'tbody .widget-current'],
    ['chart', '.widget-row.widget-current'],
  ] as const)('%s 同步当前项且不会影响其他设计器', async (kind, selector) => {
    const a = studio(kind)
    const b = studio(kind)
    await a.choices()[1].trigger('click')
    const items = a.history.doc.pages[0].nodes[0].widget!.items
    expect(a.canvas().get(selector).text()).toContain(items[1].label)
    expect(b.canvas().get(selector).text()).toContain(items[0].label)
    expect(a.instance().find('.widget-current').exists()).toBe(false)
  })
})
