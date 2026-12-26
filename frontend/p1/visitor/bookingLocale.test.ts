// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BookingPreview from '../designer/BookingPreview.vue'
import { siteLocaleKey, type SiteLocale } from '../designer/presentation'
import Booking from './Booking.vue'
import { error, feedback, state } from './reservations'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  state.value = undefined
  error.value = feedback.value = ''
})

const props = { device: 'mobile' } as const
const date = '2026-01-01'
const time = '10:00'
const name = '到店预约'
const slots = [
  { date, time, remaining: 1, capacity: 2 },
  { date, time: '11:00', remaining: 0, capacity: 2 },
]
const bookings = ['pending', 'confirmed', 'completed', 'cancelled'].map((status) => ({
  id: status, status, date, time, name,
}))

describe('预约预览语言', () => {
  it('未注入时沿用简体中文和原校验提示', async () => {
    const view = mount(BookingPreview, { props })
    expect(view.get('.booking-title').text()).toBe('到店预约')
    expect(view.get('.booking-submit').text()).toBe('确认预约')
    await view.get('form').trigger('submit')
    expect(view.get('[role="alert"]').text()).toBe('请选择可预约的时段。')
  })

  it('切换语言保留输入、冲突、成功与取消的时段', async () => {
    const locale = ref<SiteLocale>('en')
    const view = mount(BookingPreview, { props, global: { provide: { [siteLocaleKey]: locale } } })
    const submit = () => view.get('form').trigger('submit')
    expect(view.text()).toContain('Sample data')
    expect(view.text()).toContain('1 left')
    await submit()
    expect(view.get('[role="alert"]').text()).toBe('Choose an available time.')
    await view.get('input[value="14:00"]').setValue(true)
    await submit()
    expect(view.get('[role="alert"]').text()).toBe('Enter your name.')
    const input = view.get<HTMLInputElement>('input[type="text"]')
    await input.setValue(name)
    await submit()
    expect(view.get('[role="alert"]').text()).toContain('14:00 just filled up')
    locale.value = 'zh-TW'
    await nextTick()
    expect(view.get('[role="alert"]').text()).toContain('14:00 剛剛額滿')
    expect(input.element.value).toBe(name)
    await view.get('input[value="10:00"]').setValue(true)
    await submit()
    expect(view.get('.booking-chosen').text()).toContain('已預約')
    expect(view.get('[role="status"]').text()).toContain('明天 10:00')
    await view.get('.booking-cancel').trigger('click')
    locale.value = 'en'
    await nextTick()
    expect(view.get('[role="status"]').text()).toContain('tomorrow at 10:00 has been cancelled')
  })
})

describe('独立项目访客预约语言', () => {
  it('只格式化营业日和界面文案，切换语言不重载、不改姓名、选中值和请求体', async () => {
    const locale = ref<SiteLocale>('zh-CN')
    const fetch = vi.fn(async (_url: string, init: RequestInit) =>
      Response.json(init.method === 'POST' ? { booking: bookings[0] } : { slots, bookings, paused: false }),
    )
    vi.stubGlobal('fetch', fetch)
    const view = mount(Booking, { props, global: { provide: { [siteLocaleKey]: locale } } })
    await flushPromises()
    expect(view.get('.slot-title').text()).toBe('2026-01-01 · 北京时间')
    expect(view.get('.time-option').text()).toContain('余1位')
    await view.get('input[type="radio"]').setValue(true)
    await view.get('input[type="text"]').setValue(name)
    locale.value = 'en'
    await nextTick()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(view.get('.slot-title').text()).toBe('Jan 1, 2026 · Beijing time')
    expect(view.get('.picked').text()).toContain('10:00 · 1 left')
    expect(view.get('.record').text()).toContain('Jan 1, 2026 10:00 · 到店预约')
    expect(view.findAll('.record strong').map((el) => el.text())).toEqual(['Pending', 'Confirmed', 'Completed', 'Cancelled'])
    expect(view.get('[aria-label="Refresh bookings"]').attributes('title')).toBe('Refresh bookings')
    await view.get('form').trigger('submit')
    await flushPromises()
    const [url, init] = fetch.mock.calls[1]
    expect(url).toBe('/api/bookings')
    expect(JSON.parse(String(init.body))).toEqual({ date, time, name })
    expect(view.get('[role="status"]').text()).toContain('Jan 1, 2026 at 10:00')
    locale.value = 'zh-TW'
    await nextTick()
    expect(view.get('.slot-title').text()).toBe('2026年1月1日 · 北京時間')
    expect(view.get('[role="status"]').text()).toBe('2026年1月1日 10:00 已送出，等待門市確認。')
    expect(view.get('.record').text()).toContain('取消預約')
    expect(feedback.value).toBe('2026-01-01 10:00 已提交，等待门店确认。')
  })

  it('暂停、加载失败、校验和取消反馈随语言切换，未知提示不替换', async () => {
    const locale = ref<SiteLocale>('en')
    const fetch = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json({ paused: true, slots, bookings: [] }))
    vi.stubGlobal('fetch', fetch)
    const view = mount(Booking, { props, global: { provide: { [siteLocaleKey]: locale } } })
    await flushPromises()
    expect(view.get('[role="alert"]').text()).toContain('Could not update bookings')
    await view.get('[aria-label="Refresh bookings"]').trigger('click')
    await flushPromises()
    expect(view.get('[role="status"]').text()).toBe('The store has paused new bookings.')
    error.value = '请填写 1 至 24 字的预约姓名。'
    await nextTick()
    expect(view.get('[role="alert"]').text()).toContain('1 and 24 characters')
    locale.value = 'zh-TW'
    feedback.value = '预约已取消。'
    error.value = '该时段已约满，请选择其他时段。'
    await nextTick()
    expect(view.get('[role="alert"]').text()).toContain('該時段已額滿')
    expect(view.text()).toContain('預約已取消。')
    error.value = '自定义提示：预约已取消。'
    await nextTick()
    expect(view.get('[role="alert"]').text()).toBe(error.value)
  })
})
