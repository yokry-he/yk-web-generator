// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AppearanceControls from './AppearanceControls.vue'
import GradientPreview from './GradientPreview.vue'
import type { NodeStyle } from './model'

enableAutoUnmount(afterEach)
async function inspect(inherited: NodeStyle, local: NodeStyle = {}, button = false) {
  const wrapper = mount(AppearanceControls, {
    attachTo: document.body,
    props: { panel: 'gradient', context: 'a:mobile', button, inherited, local, values: { ...inherited, ...local } },
  })
  await wrapper.get('[aria-label="渐变细节"]').trigger('click')
  const surface = wrapper.get<HTMLElement>('.gradient-surface')
  vi.spyOn(surface.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 200, 100))
  surface.element.setPointerCapture = vi.fn()
  surface.element.hasPointerCapture = vi.fn(() => true)
  surface.element.releasePointerCapture = vi.fn()
  const pointer = (type: string, clientX: number, clientY: number, shiftKey = false) =>
    surface.trigger(type, { pointerId: 7, button: 0, clientX, clientY, shiftKey })
  return { wrapper, surface, pointer }
}

describe('可视化渐变', () => {
  it('从合并样式交换端点，一次提交，保留本端中间色标和其他样式', async () => {
    const source = { background: '#113355', gradientEnd: '#ffffee', gradientMiddle: '#234567', gradientAngle: 27 }
    const local = { gradientStop: 0, padding: 3 }
    const { wrapper } = await inspect(source, local)
    await wrapper.get('[aria-label="交换起止色"]').trigger('click')
    expect(wrapper.emitted('change')).toEqual([[{ ...local, background: '#ffffee', gradientEnd: '#113355' }]])
    expect(source.background).toBe('#113355')
    expect(local).toEqual({ gradientStop: 0, padding: 3 })
  })

  it.each([
    [true, undefined, '#1d293d'],
    [false, 'hero', '#1d293d'],
    [false, undefined, '#ffffff'],
  ] as const)('未指定背景时采用原来的渐变起色：%s / %s', async (button, backgroundImage, start) => {
    const { wrapper } = await inspect({ gradientEnd: '#0f1214', backgroundImage }, {}, button)
    expect(wrapper.getComponent(GradientPreview).props('start')).toBe(start)
    await wrapper.get('[aria-label="交换起止色"]').trigger('click')
    expect(wrapper.emitted('change')).toEqual([[{ background: '#0f1214', gradientEnd: start }]])
  })

  it('线性角度按 CSS 顺时针计算，拖动预览，松手只写一次，取消不修改', async () => {
    const { wrapper, surface, pointer } = await inspect({ gradientEnd: '#123456' }, { radius: 6 })
    expect(surface.attributes('aria-valuenow')).toBe('135')
    await pointer('pointerdown', 110, 10)
    expect(surface.attributes('aria-valuenow')).toBe('0')
    await pointer('pointermove', 200, 60)
    expect(surface.attributes('aria-valuenow')).toBe('90')
    expect(wrapper.emitted('change')).toBeUndefined()
    await pointer('pointerup', 200, 60)
    expect(wrapper.emitted('change')).toEqual([[{ radius: 6, gradientAngle: 90 }, undefined]])
    await pointer('pointerdown', 65, 12, true)
    expect(surface.attributes('aria-valuenow')).toBe('315')
    await surface.trigger('keydown', { key: 'Escape' })
    await pointer('pointerup', 110, 110)
    expect(surface.attributes('aria-valuenow')).toBe('135')
    expect(wrapper.emitted('change')).toHaveLength(1)
    await pointer('pointerdown', 110, 60)
    await pointer('pointerup', 110, 60)
    expect(wrapper.emitted('change')).toHaveLength(1)
  })

  it('方向按钮和键盘支持边界值，不为相同值新增覆盖', async () => {
    const { wrapper, surface } = await inspect({ gradientEnd: '#112233', gradientAngle: 0 })
    await wrapper.get('[aria-label="渐变方向 0°"]').trigger('click')
    await surface.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.emitted('change')).toBeUndefined()
    await surface.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    await surface.trigger('keydown', { key: 'End' })
    expect(wrapper.emitted('change')).toEqual([
      [{ gradientAngle: 10 }, 'gradientAngle'], [{ gradientAngle: 360 }, 'gradientAngle'],
    ])
  })

  it('径向支持越界限幅、单轴继承、居中和键盘微调，保留隐藏的角度', async () => {
    const { wrapper, surface, pointer } = await inspect({
      gradientType: 'radial', gradientEnd: '#123456', gradientX: 0, gradientY: 50,
    }, { gradientAngle: 45 })
    await pointer('pointerdown', 100, 70)
    await pointer('pointerup', -100, 300)
    await surface.trigger('keydown', { key: 'ArrowRight' })
    await wrapper.get('[aria-label="渐变居中"]').trigger('click')
    expect(wrapper.emitted('change')).toEqual([
      [{ gradientAngle: 45, gradientY: 100 }, undefined],
      [{ gradientAngle: 45, gradientX: 1 }, 'gradientX'],
      [{ gradientAngle: 45, gradientX: 50 }, undefined],
    ])
  })
})
