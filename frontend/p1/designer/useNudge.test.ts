// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, h, nextTick, ref, shallowRef } from 'vue'
import CanvasSurface from './CanvasSurface.vue'
import { createHistory } from './engine'
import type { Command, DesignNode, Device } from './model'
import { useNudge } from './useNudge'

enableAutoUnmount(afterEach)
afterEach(() => document.body.replaceChildren())

function press(el: HTMLElement, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...init })
  el.dispatchEvent(event)
  return event.defaultPrevented
}

async function setup(percentage = 100, multi = false) {
  const nodes: DesignNode[] = ['图层 "A"]', 'b', 'c'].map((id, i) => ({
    id,
    kind: 'text',
    text: id,
    children: [],
    style: { position: 'absolute', x: i * 25, y: i * 20 },
  }))
  const history = createHistory({ schemaVersion: 2, pages: [{ id: 'p', name: '首页', nodes }] })
  const page = shallowRef(history.doc.pages[0])
  const selectedId = ref(nodes[0].id)
  const multiple = ref(multi ? [selectedId.value, 'b'] : [])
  const selected = computed(() =>
    page.value.nodes.filter((node) =>
      multiple.value.length ? multiple.value.includes(node.id) : node.id === selectedId.value,
    ),
  )
  const viewport = ref<HTMLElement>()
  const zoom = ref(percentage)
  const device = ref<Device>('desktop')
  const preview = ref(false)
  const inline = ref(false)
  const locked = ref(false)
  const blocked = ref(false)
  const sources = shallowRef(new Map<string, DesignNode>())
  const execute = vi.fn((command: Command, key?: string) => {
    history.dispatch('p', command, key)
    page.value = history.doc.pages[0]
    return true
  })
  const host = {
    setup() {
      useNudge({
        viewport,
        selected,
        multiple,
        locked,
        device,
        zoom,
        preview,
        inline,
        sources,
        execute,
        blocked: () => blocked.value,
      })
      return () =>
        h('div', { ref: viewport }, [
          h('div', { class: 'design-sheet' }, [
            h(CanvasSurface, {
              page: page.value,
              selectedId: selectedId.value,
              multiple: multiple.value,
              device: device.value,
              assets: {},
              preview: preview.value,
            }),
            h('button', { class: 'transform-handle' }),
          ]),
        ])
    },
  }
  const wrapper = mount(host, { attachTo: document.body })
  await nextTick()
  const surface = wrapper.get<HTMLElement>('.yk-canvas-design').element
  surface.style.cssText = 'border: 2px solid; padding: 20px'
  surface.dataset.columns = '3'
  const measure = vi.fn(() => new DOMRect(30, -90, (404 * zoom.value) / 100, 0))
  surface.getBoundingClientRect = measure
  const [a, b, c] = wrapper.findAll<HTMLElement>('.yk-canvas-node').map((layer) => layer.element)
  a.focus()
  return {
    a,
    b,
    c,
    surface,
    measure,
    wrapper,
    multiple,
    history,
    execute,
    device,
    inline,
    preview,
    locked,
    blocked,
  }
}

describe('画布方向键作用域与历史', () => {
  it.each([50, 75, 100, 125, 150])('缩放 %i 按父级内边距盒换算；切换断点和宽度后重新测量', async (zoom) => {
    const { a, history, device, measure } = await setup(zoom)
    expect(press(a, 'ArrowRight')).toBe(true)
    expect(press(a, 'ArrowDown', { shiftKey: true })).toBe(true)
    const first = () => history.doc.pages[0].nodes[0]
    expect(first().style).toEqual({ position: 'absolute', x: 0.25, y: 10 })
    device.value = 'mobile'
    measure.mockReturnValue(new DOMRect(0, 0, (204 * zoom) / 100, 0))
    await nextTick()
    press(a, 'ArrowRight', { shiftKey: true })
    press(a, 'ArrowUp')
    expect(first().mobile).toEqual({ x: 5.25, y: 9 })
    history.undo()
    expect(first().mobile).toBeUndefined()
    expect(first().style.x).toBe(0.25)
  })

  it('加选层也可获焦；每键一个批次，触边不写入，连续按键可整体撤销和重做', async () => {
    const { b, history, execute, measure } = await setup(75, true)
    b.focus()
    const original = history.doc
    expect(press(b, 'ArrowLeft')).toBe(true)
    expect(execute).not.toHaveBeenCalled()
    measure.mockClear()
    press(b, 'ArrowRight', { shiftKey: true })
    press(b, 'ArrowRight', { repeat: true })
    expect(measure).toHaveBeenCalledTimes(2)
    expect(execute).toHaveBeenCalledTimes(2)
    expect(execute.mock.calls[0][0].type).toBe('batch')
    const moved = history.doc
    expect(moved.pages[0].nodes.map((node) => node.style.x)).toEqual([2.75, 27.75, 50])
    history.undo()
    expect(history.doc).toBe(original)
    history.redo()
    expect(history.doc).toBe(moved)
  })

  it('父级宽度不能整除时，重复微移仍保持逻辑距离和选区间距', async () => {
    const { a, history, measure } = await setup(100, true)
    measure.mockReturnValue(new DOMRect(0, 0, 394, 0))
    for (let i = 0; i < 10; i++) press(a, 'ArrowRight', { repeat: i > 0 })
    const [first, second] = history.doc.pages[0].nodes
    expect(first.style.x! * 3.9).toBeCloseTo(10, 6)
    expect(second.style.x! - first.style.x!).toBeCloseTo(25, 6)
  })

  it('主选不变但加选集合变化也应拆分历史，挂载结束后移除监听', async () => {
    const { a, history, multiple, wrapper, execute } = await setup()
    press(a, 'ArrowDown')
    const first = history.doc
    multiple.value = [a.dataset.nodeId!, 'b']
    await nextTick()
    press(a, 'ArrowDown')
    history.undo()
    expect(history.doc).toBe(first)
    wrapper.unmount()
    expect(press(a, 'ArrowRight')).toBe(false)
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('放行已有快捷键、组合输入、已处理事件、未选图层、输入框、画布外部及变换手柄', async () => {
    const { a, c, surface, wrapper, execute, measure } = await setup()
    for (const key of ['Escape', 'Enter', ' ', 'Backspace', 'Delete', 'z']) press(a, key)
    for (const init of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }]) {
      expect(press(a, 'ArrowRight', init)).toBe(false)
    }
    a.addEventListener('keydown', (event) => event.preventDefault(), { once: true })
    press(a, 'ArrowRight')
    const input = document.createElement('input')
    const editable = document.createElement('span')
    editable.setAttribute('contenteditable', 'plaintext-only')
    editable.tabIndex = 0
    a.append(input, editable)
    const outside = a.cloneNode(false) as HTMLElement
    document.body.append(outside)
    const handle = wrapper.get<HTMLElement>('.transform-handle').element
    for (const el of [c, surface, input, editable, outside, handle]) {
      el.focus()
      expect(press(el, 'ArrowDown')).toBe(false)
      expect(press(a, 'ArrowDown')).toBe(false)
    }
    expect(execute).not.toHaveBeenCalled()
    expect(measure).not.toHaveBeenCalled()
  })

  it('预览、行内编辑、锁定、浮层和拖动期间，即使焦点仍在图层也不移动', async () => {
    const { a, surface, preview, inline, locked, blocked, execute } = await setup()
    for (const flag of [preview, inline, locked, blocked]) {
      flag.value = true
      expect(press(a, 'ArrowDown')).toBe(false)
      flag.value = false
    }
    for (const role of ['dialog', 'alertdialog', 'menu', 'listbox']) {
      const overlay = document.createElement('div')
      overlay.setAttribute('role', role)
      document.body.append(overlay)
      expect(press(a, 'ArrowDown')).toBe(false)
      overlay.remove()
    }
    for (const marker of ['transform-preview', 'layer-moving']) {
      const el = document.createElement('div')
      el.className = marker
      document.body.append(el)
      expect(press(a, 'ArrowDown')).toBe(false)
      el.remove()
    }
    // happy-dom 的 DragEvent 是 Event 的别名，需要显式提供拖放数据。
    a.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer: new DataTransfer() }))
    await nextTick()
    expect(surface.classList.contains('yk-canvas-dropping')).toBe(true)
    expect(press(a, 'ArrowDown')).toBe(false)
    expect(execute).not.toHaveBeenCalled()
    a.dispatchEvent(new Event('dragend', { bubbles: true }))
    await nextTick()
    expect(press(a, 'ArrowDown')).toBe(true)
  })

  it('菜单保留挂载时只拦截可见浮层，检查自身及外层隐藏状态', async () => {
    const { a } = await setup()
    const host = document.createElement('div')
    const menu = document.createElement('div')
    menu.dataset.canvasKeyScope = ''
    host.append(menu)
    document.body.append(host)
    expect(press(a, 'ArrowDown')).toBe(false)
    host.style.display = 'none'
    expect(press(a, 'ArrowDown')).toBe(true)
    host.style.display = ''
    menu.hidden = true
    expect(press(a, 'ArrowDown')).toBe(true)
    menu.hidden = false
    menu.style.visibility = 'hidden'
    expect(press(a, 'ArrowDown')).toBe(true)
    menu.style.visibility = ''
    expect(press(a, 'ArrowDown')).toBe(false)
    host.setAttribute('aria-hidden', 'true')
    expect(press(a, 'ArrowDown')).toBe(true)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    expect(press(a, 'ArrowDown')).toBe(false)
  })

  it('拒绝不完整、跨父级、编辑中或已锁定的选区，不能移动实例内投影', async () => {
    const { a, b, surface, multiple, execute } = await setup(100, true)
    multiple.value = [...multiple.value, '失效']
    expect(press(a, 'ArrowRight')).toBe(false)
    multiple.value = multiple.value.slice(0, 2)
    surface.dataset.locked = 'true'
    expect(press(a, 'ArrowRight')).toBe(false)
    delete surface.dataset.locked
    b.classList.add('yk-canvas-editing')
    expect(press(a, 'ArrowRight')).toBe(false)
    b.classList.remove('yk-canvas-editing')
    a.append(b)
    expect(press(a, 'ArrowRight')).toBe(false)
    surface.append(b)
    surface.classList.add('yk-instance-scope')
    expect(press(a, 'ArrowRight')).toBe(false)
    expect(execute).not.toHaveBeenCalled()
  })
})
