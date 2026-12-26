// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { darkTheme, NConfigProvider } from 'naive-ui'
import { nextTick, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import BookingPreview from './BookingPreview.vue'
import Booking from '../visitor/Booking.vue'
import { state } from '../visitor/reservations'
import { projectSurfaceKey, type projectSurface } from './designSystem'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  state.value = undefined
})

const night = {
  '--yk-theme-scheme': 'dark', '--yk-theme-bg': '#101218', '--yk-theme-surface': '#202530',
  '--yk-theme-text': '#ffffff', '--yk-theme-muted': '#aabbcc', '--yk-theme-line': '#456789',
  '--yk-theme-primary': '#abcdef', '--yk-theme-on': '#001122', '--yk-theme-radius': '0px',
  '--yk-theme-font': 'serif', '--yk-theme-size': '17px',
}

for (const [label, component, selector] of [
  ['设计预览', BookingPreview, '.booking-preview'],
  ['访客站', Booking, '.reservation'],
] as const) {
  it(label + '预约跟随项目明暗和字体，撤销主题保留输入、时段与原有配色', async () => {
    const fetch = vi.fn(async () => Response.json({
      slots: [{ date: '2026-01-01', time: '10:00', remaining: 1, capacity: 2 }], bookings: [], paused: false,
    }))
    vi.stubGlobal('fetch', fetch)
    const surface = shallowRef<ReturnType<typeof projectSurface>>()
    const view = mount(component, {
      props: { device: 'mobile' }, global: { provide: { [projectSurfaceKey]: surface } },
    })
    await flushPromises()
    const config = () => view.findAllComponents(NConfigProvider).at(-1)!.props()
    const legacy = config().themeOverrides
    expect(legacy?.common?.primaryColor).toBe('#285844')
    await view.get('input[type="radio"]').setValue(true)
    await view.get('input[type="text"]').setValue('小林')
    surface.value = night
    await nextTick()
    expect(view.get(selector).attributes('data-scheme')).toBe('dark')
    expect(config().theme?.name).toBe(darkTheme.name)
    expect(config().themeOverrides).toMatchObject({
      common: { fontFamily: 'serif', fontSizeLarge: '17px', borderRadius: '0px', primaryColor: '#abcdef' },
      Input: { colorFocus: '#101218' }, Radio: { textColorDisabled: '#aabbcc' },
      Button: { textColorPrimary: '#001122', textColorFocusPrimary: '#001122' },
    })
    surface.value = { ...night, '--yk-theme-scheme': 'light', '--yk-theme-bg': '#ffffff' }
    await nextTick()
    expect(config().theme).toBeNull()
    expect(config().themeOverrides?.Input?.colorFocus).toBe('#ffffff')
    surface.value = undefined
    await nextTick()
    expect(view.get(selector).attributes('data-scheme')).toBeUndefined()
    expect(config().themeOverrides).toEqual(legacy)
    expect(view.get<HTMLInputElement>('input[type="text"]').element.value).toBe('小林')
    expect(view.get<HTMLInputElement>('input[type="radio"]').element.checked).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(component === Booking ? 1 : 0)
  })
}
