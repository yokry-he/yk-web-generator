// @vitest-environment happy-dom
import { enableAutoUnmount, mount, type DOMWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GradientLayers from './GradientLayers.vue'
import ShadowLayers from './ShadowLayers.vue'
import type { NodeStyle, ShadowLayer } from './model'

enableAutoUnmount(afterEach)

function pointers(handle: Pick<DOMWrapper<HTMLElement>, 'element' | 'trigger'>, surface = handle) {
  vi.spyOn(surface.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 200, 200))
  handle.element.setPointerCapture = vi.fn()
  handle.element.hasPointerCapture = vi.fn(() => true)
  handle.element.releasePointerCapture = vi.fn()
  return (type: string, clientX: number, clientY = 90, pointerId = 1) =>
    handle.trigger(type, { button: 0, isPrimary: true, clientX, clientY, pointerId })
}

function gradient() {
  const values: NodeStyle = {
    gradientMiddle: '#aa1122', gradientEnd: '#112233',
    gradientStops: [{ color: '#112222', position: 15.25 }, { color: '#223333', position: 75 }],
  }
  const local: NodeStyle = { radius: 4, backgroundBlendMode: 'multiply' }
  const panel = mount(GradientLayers, {
    attachTo: document.body, props: { values, local, inherited: true, start: '#ffffff' },
  })
  const handle = panel.get<HTMLElement>('[aria-label="附加色标 1 位置"]')
  const strip = panel.get<HTMLElement>('.stop-strip')
  return { panel, handle, values, local, pointer: pointers(handle, strip) }
}

const layers: ShadowLayer[] = [
  { x: 0, y: 6, blur: 12, spread: 1, opacity: 25, color: '#224466', inset: false },
  { x: -5, y: 2, blur: 8, spread: -2, opacity: 40, color: '#cc2244', inset: true },
]
function shadows() {
  const panel = mount(ShadowLayers, { attachTo: document.body, props: { layers } })
  const pad = panel.get<HTMLElement>('.shadow-pad')
  return { panel, pad, pointer: pointers(pad) }
}

describe('精细调整外观', () => {
  it('选择不舍入原始位置，拖动只预演，松手可与相邻色标重合，保留本端混合模式', async () => {
    const { panel, handle, values, local, pointer } = gradient()
    await pointer('pointerdown', 40)
    await pointer('pointerup', 40)
    expect(panel.emitted('change')).toBeUndefined()
    await pointer('pointerdown', 40)
    await pointer('pointermove', 400)
    expect(handle.attributes('aria-valuenow')).toBe('75')
    expect(panel.emitted('change')).toBeUndefined()
    await pointer('pointerup', -10, 90, 2)
    expect(panel.emitted('change')).toBeUndefined()
    await pointer('pointerup', 400)
    expect(panel.emitted('change')).toEqual([[{
      ...local, gradientStops: [{ color: '#112222', position: 75 }, values.gradientStops![1]],
    }, undefined]])
    expect(panel.emitted('preview')?.at(-1)).toEqual([undefined])
    expect(values.gradientStops![0].position).toBe(15.25)
  })

  it('键盘按色标编号合并，原中间色独立跨过附加位置，不写附加数组', async () => {
    const { panel, handle, local } = gradient()
    await handle.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    await handle.trigger('keydown', { key: 'End' })
    const middle = panel.get('[aria-label="渐变中间色位置"]')
    await middle.trigger('keydown', { key: 'ArrowLeft' })
    await middle.trigger('keydown', { key: 'End' })
    const changes = panel.emitted('change')!
    expect(changes[0]).toMatchObject([{ gradientStops: [{ position: 25.25 }, {}] }, 'gradientStops:0:position'])
    expect(changes[1]).toMatchObject([{ gradientStops: [{ position: 75 }, {}] }, 'gradientStops:0:position'])
    expect(changes.slice(2)).toEqual([
      [{ ...local, gradientStop: 49 }, 'gradientStop'], [{ ...local, gradientStop: 100 }, 'gradientStop'],
    ])
  })

  it.each(['Escape', 'blur', 'pointercancel', 'lostpointercapture', '改稿'])('%s 丢弃色标草稿并忽略迟到的松手', async (reason) => {
    const { panel, handle, pointer, values } = gradient()
    await pointer('pointerdown', 40)
    await pointer('pointermove', -10)
    expect(handle.attributes('aria-valuenow')).toBe('0')
    if (reason === 'Escape') await handle.trigger('keydown', { key: reason })
    else if (reason === '改稿') await panel.setProps({ values: { ...values } })
    else await pointer(reason, -10)
    await pointer('pointerup', -10)
    expect(handle.attributes('aria-valuenow')).toBe('15.25')
    expect(panel.emitted('change')).toBeUndefined()
  })

  it('阴影方向双轴限幅，松手只修改选中层，一并保留颜色、顺序和内阴影', async () => {
    const { panel, pointer } = shadows()
    await panel.get('[aria-label="第 2 层内阴影"]').trigger('click')
    await pointer('pointerdown', 110, 110)
    await pointer('pointermove', 900, -300)
    expect(panel.get('.shadow-readout').text()).toContain('X 200 · Y -200')
    expect(panel.emitted('change')).toBeUndefined()
    await pointer('pointerup', 130, 85)
    expect(panel.emitted('change')).toEqual([[[layers[0], { ...layers[1], x: 40, y: -50 }], undefined]])
    expect(layers[1].x).toBe(-5)
  })

  it('改选阴影取消草稿，键盘微调按层和轴隔离，居中为单独操作', async () => {
    const { panel, pointer, pad } = shadows()
    await pointer('pointerdown', 20, 20)
    await panel.get('[aria-label="第 2 层内阴影"]').trigger('click')
    await pointer('pointerup', 100)
    expect(panel.emitted('change')).toBeUndefined()
    await pad.trigger('keydown', { key: 'ArrowLeft' })
    await pad.trigger('keydown', { key: 'ArrowDown', shiftKey: true })
    await pad.trigger('keydown', { key: 'Home' })
    expect(panel.emitted('change')).toEqual([
      [[layers[0], { ...layers[1], x: -6 }], 'shadows:1:x'],
      [[layers[0], { ...layers[1], y: 12 }], 'shadows:1:y'],
      [[layers[0], { ...layers[1], x: 0, y: 0 }], undefined],
    ])
  })
})
