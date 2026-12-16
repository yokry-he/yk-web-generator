// @vitest-environment happy-dom
import { DOMWrapper, enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import type { Window as HappyWindow } from 'happy-dom'
import { i18n, messages, setI18nLanguage, type LanguageId } from '../../i18n'
import AppearanceDrawer from './AppearanceDrawer.vue'
import type { Appearance } from './useAppearance'

const defaults: Appearance = { style: 'paper', layout: 'sidebar', density: 'comfortable' }
enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.replaceChildren()
  setI18nLanguage('zh-CN')
})

async function render(locale: LanguageId = 'zh-CN') {
  setI18nLanguage(locale)
  const trigger = document.createElement('button')
  document.body.append(trigger)
  const wrapper = mount(AppearanceDrawer, {
    attachTo: document.body, props: { value: defaults, show: false },
    // 保留真实过渡的 DOM 结构，否则测试替身包裹面板会改变焦点约束的边界。
    global: { plugins: [i18n], stubs: { transition: false } },
  })
  trigger.focus()
  await wrapper.setProps({ show: true })
  const page = new DOMWrapper(document.body)
  return { wrapper, trigger, page, dialog: page.get('[role="dialog"]') }
}

describe('工作台外观抽屉', () => {
  it('所有风格和布局都显示完整预设名，直接点击缩略图也能选择', async () => {
    const { wrapper, dialog } = await render()
    const groups = dialog.findAll('[role="radiogroup"]')
    const expected = [
      ['纸白工作室', '薄荷图册', '精密控制台'],
      ['分组侧栏', '顶栏分区', '窄图标栏'],
    ]
    for (const [index, field] of (['style', 'layout'] as const).entries()) {
      const cards = groups[index].findAll('label')
      expect(cards.map(card => card.text())).toEqual(expected[index].map(name => expect.stringContaining(name)))
      for (const card of cards) {
        const input = card.get<HTMLInputElement>('input')
        const thumbnail = card.get('[aria-hidden="true"].appearance-thumb')
        if (!input.element.checked) {
          await thumbnail.trigger('click')
          expect(wrapper.emitted('update')?.at(-1)).toEqual([{ [field]: input.element.value }])
        }
      }
    }
  })

  it('选择标识使用当前草稿的品牌色，三张风格缩略图始终预览各自的品牌色', async () => {
    const { wrapper, dialog } = await render()
    for (const [style, color] of [['paper', '#254ec6'], ['mint', '#09687a'], ['precision', '#16499d']] as const) {
      await wrapper.setProps({ value: { ...defaults, style } })
      expect(dialog.get<HTMLElement>('.appearance-groups').element.style.getPropertyValue('--appearance-accent')).toBe(color)
      expect(dialog.get<HTMLElement>(`.appearance-thumb--${style}`).element.style.getPropertyValue('--thumb-accent')).toBe(color)
    }
  })

  it('宽屏 380px，窄屏全宽，改变宽度不丢失当前面板', async () => {
    const { dialog, page } = await render()
    const viewport = (window as unknown as HappyWindow).happyDOM
    const before = window.innerWidth
    try {
      viewport.setViewport({ width: 1000 })
      await nextTick()
      expect((dialog.element as HTMLElement).style.width).toBe('380px')
      expect(page.find('.appearance-preview-scrim .n-drawer-mask').exists()).toBe(true)
      viewport.setViewport({ width: 390 })
      await nextTick()
      expect((dialog.element as HTMLElement).style.width).toBe('100%')
      expect(page.find('.appearance-preview-scrim').exists()).toBe(false)
    } finally {
      viewport.setViewport({ width: before })
    }
  })

  it('三组单选由 value 驱动；每次只发出变更的字段', async () => {
    const { wrapper, dialog } = await render()
    expect(dialog.findAll('[role="radiogroup"]').map((group) => group.findAll('input[type="radio"]').length)).toEqual([3, 3, 2])
    for (const [field, value] of Object.entries({ style: 'precision', layout: 'top', density: 'compact' })) {
      const input = dialog.get<HTMLInputElement>(`input[value="${value}"]`)
      expect(input.element.checked).toBe(false)
      await input.trigger('change')
      expect(wrapper.emitted('update')?.at(-1)).toEqual([{ [field]: value }])
      await wrapper.setProps({ value: { ...wrapper.props('value'), [field]: value } })
      expect(input.element.checked).toBe(true)
    }
    expect(wrapper.emitted('apply')).toBeUndefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()
  })

  it.each(['reset', 'cancel', 'apply'] as const)('操作按钮仅发出 %s', async (action) => {
    const { wrapper, dialog } = await render()
    const button = dialog.findAll('button').find((item) => item.text() === i18n.global.t(`appearance.${action}`))
    expect(button).toBeDefined()
    await button!.trigger('click')
    expect(wrapper.emitted(action)).toEqual([[]])
    expect(wrapper.emitted('update')).toBeUndefined()
    for (const other of ['reset', 'cancel', 'apply'].filter(name => name !== action)) expect(wrapper.emitted(other)).toBeUndefined()
  })

  it.each(['Escape', 'mask'])('%s 只取消，并将焦点返回打开抽屉的按钮', async (method) => {
    const { wrapper, page, dialog, trigger } = await render()
    expect(dialog.element.contains(document.activeElement)).toBe(true)
    trigger.focus()
    expect(dialog.element.contains(document.activeElement)).toBe(true)
    if (method === 'Escape') {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
      await nextTick()
    } else {
      await page.get('.n-drawer-mask').trigger('click')
    }
    expect(wrapper.emitted('cancel')).toEqual([[]])
    expect(wrapper.emitted('apply')).toBeUndefined()
    await wrapper.setProps({ show: false })
    expect(document.activeElement).toBe(trigger)
  })

  it.each(['zh-CN', 'en', 'ja'] as const)('%s 显示该语言的标题、分组、选项与操作', async (locale) => {
    const { dialog } = await render(locale)
    const dictionary: Record<string, string> = messages[locale]
    expect(dialog.attributes('aria-label')).toBe(dictionary['appearance.title'])
    for (const suffix of ['title', 'style', 'style.paper', 'style.mint', 'style.precision', 'layout', 'layout.sidebar',
      'layout.top', 'layout.rail', 'density', 'density.comfortable', 'density.compact', 'reset', 'cancel', 'apply']) {
      const label = dictionary[`appearance.${suffix}`]
      expect(label).toBeTruthy()
      expect(dialog.text()).toContain(label)
    }
  })
})
