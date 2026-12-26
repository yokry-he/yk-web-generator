// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import FormBlock from './FormBlock.vue'
import WidgetBlock from './WidgetBlock.vue'
import type { FormConfig, WidgetConfig } from './model'
import { siteLocaleKey, type SiteLocale } from './presentation'
import { liveSite } from './visitor'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

const config: FormConfig = {
  fields: [
    { id: 'name', label: '姓名', kind: 'text', required: true },
    { id: 'email', label: '邮箱', kind: 'email', required: false },
  ],
  submit: '发送申请',
  success: '已收件',
  records: { name: '申请单', access: 'owner', workflow: 'review' },
}
const props = { config, preview: true, formId: 'apply' }

it('未注入语言时沿用简体表单、记录和校验提示', async () => {
  const form = mount(FormBlock, { props })
  expect(form.get('form').attributes('aria-label')).toBe('样例表单')
  expect(form.get('.records-action').text()).toBe('我的记录')
  await form.get('form').trigger('submit')
  expect(form.get('[role="alert"]').text()).toBe('此项为必填项')
})

it('已显示的校验、记录和审核状态随语言更新，保留访客输入和项目文案', async () => {
  const locale = ref<SiteLocale>('en')
  const form = mount(FormBlock, { props, global: { provide: { [siteLocaleKey]: locale } } })
  expect(form.get('form').attributes('aria-label')).toBe('Sample form')
  expect(form.get('.form-block-sample').text()).toContain('Sample mode')
  expect(form.get('.form-block-submit').text()).toBe(config.submit)
  expect(form.get('.form-records').attributes('aria-label')).toBe('My submissions')
  await form.get('.records-action').trigger('click')
  expect(form.get('.records-message').text()).toBe('No submissions yet')
  const email = form.get<HTMLInputElement>('input[type="email"]')
  await email.setValue('broken@')
  await form.get('form').trigger('submit')
  const alerts = () => form.findAll('[role="alert"]').map((item) => item.text())
  expect(alerts()).toEqual(['This field is required.', 'Enter a valid email address.'])
  locale.value = 'zh-TW'
  await nextTick()
  expect(alerts()).toEqual(['此項為必填項', '請輸入有效的電子郵件地址'])
  expect(email.element.value).toBe('broken@')
  await email.setValue('')
  await form.get('input').setValue('待审核')
  await form.get('form').trigger('submit')
  expect(form.get('.form-block-retry').text()).toBe('再次填寫')
  expect(form.get('.records-row').text()).toContain('待審核')
  locale.value = 'en'
  await nextTick()
  expect(form.get('.form-block-notice').text()).toBe(config.success)
  expect(form.get('.records-caption').text()).toBe('申请单 · Last 20 in this browser')
  expect(form.get('.records-row').text()).toContain('Pending review')
  expect(form.get('.records-label').text()).toBe('姓名')
  expect(form.findAll('.records-value').map((field) => field.text())).toEqual(['待审核', 'Not provided'])
  await form.get('.records-simulate button').trigger('click')
  expect(form.get('.records-row').text()).toContain('Approved')
})

it('访客提交仅翻译已知错误，切换语言不会重发请求', async () => {
  const locale = ref<SiteLocale>('en')
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
  fetch.mockResolvedValueOnce(
    Response.json(
      { fieldId: 'name', code: 'invalid_field', message: '请输入不超过 500 字的单行文本。' },
      { status: 400 },
    ),
  )
  fetch.mockResolvedValueOnce(Response.json({ message: '自定义提示' }, { status: 400 }))
  const form = mount(FormBlock, {
    props: { ...props, config: { ...config, records: undefined } },
    global: { provide: { [siteLocaleKey]: locale, [liveSite]: {} } },
  })
  expect(form.get('form').attributes('aria-label')).toBe('Visitor form')
  await form.get('input').setValue('小林')
  const submit = async () => {
    await form.get('form').trigger('submit')
    await flushPromises()
    return form.get('[role="alert"]').text()
  }
  expect(await submit()).toBe('Enter a single line of up to 500 characters.')
  expect(await submit()).toBe('自定义提示')
  expect(await submit()).toBe('No response yet. Try again without changing your entries.')
  locale.value = 'zh-TW'
  await nextTick()
  expect(form.get('[role="alert"]').text()).toBe('暫未收到提交結果，請保持內容不變並重試。')
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('读取本人记录的加载、失败和重试状态使用当前语言', async () => {
  const locale = ref<SiteLocale>('en')
  let reject!: (reason: Error) => void
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ forms: [] }))
  fetch.mockImplementationOnce(
    () => new Promise<Response>((_, fail) => {
      reject = fail
    }),
  )
  const form = mount(FormBlock, { props, global: { provide: { [siteLocaleKey]: locale, [liveSite]: {} } } })
  await form.get('.records-action').trigger('click')
  expect(form.get('.records-message').text()).toBe('Loading records…')
  reject(new Error('offline'))
  await flushPromises()
  expect(form.get('.records-error').text()).toBe('Unable to load records. Please try again.')
  locale.value = 'zh-TW'
  await nextTick()
  expect(form.get('.records-error').text()).toBe('暫時無法讀取紀錄，請重試。')
  const refresh = form.get('.records-toolbar button:last-child')
  expect(refresh.text()).toBe('重新整理紀錄')
  await refresh.trigger('click')
  await flushPromises()
  expect(form.get('.records-message').text()).toBe('尚無提交')
})

const items = [
  { label: '项目甲', value: '20' },
  { label: '项目乙', value: '10' },
]
function widget(config: WidgetConfig) {
  const locale = ref<SiteLocale>('en')
  const wrapper = mount(WidgetBlock, {
    props: { config, assets: {}, preview: true },
    global: { provide: { [siteLocaleKey]: locale } },
  })
  return { wrapper, locale }
}

it('筛选、排序、分页和空态随语言更新，保留自定义列名、排序和当前页', async () => {
  const dataset = { label: '项目', value: '销量', searchable: true, sortable: true, pageSize: 1 }
  const { wrapper, locale } = widget({ kind: 'table', items, dataset })
  const input = wrapper.get('input')
  expect(input.attributes('aria-label')).toBe('Filter data')
  expect(wrapper.text()).toContain('Search 项目 or 销量')
  expect(wrapper.get('th').text()).toBe('项目')
  const sort = wrapper.get('.dataset-order')
  expect(sort.attributes('title')).toBe('Sort by value, ascending')
  await sort.trigger('click')
  expect(sort.text()).toBe('Ascending')
  expect(wrapper.get('td').text()).toBe('10')
  await wrapper.get('[aria-label="Next page"]').trigger('click')
  locale.value = 'zh-TW'
  await nextTick()
  expect(wrapper.get('td').text()).toBe('20')
  expect(wrapper.get('[role="status"]').text()).toBe('2 筆 · 2 / 2')
  expect(sort.attributes('aria-label')).toBe('依數值遞減排序')
  await input.setValue('zzz')
  expect(wrapper.get('.dataset-empty').text()).toBe('沒有符合的資料')
  locale.value = 'en'
  await nextTick()
  expect(wrapper.get('.dataset-empty').text()).toBe('No matching data')
  await input.setValue('甲')
  expect(wrapper.get('[role="status"]').text()).toBe('1 result · 1 / 1')
})

it('翻译默认表头、图表、页签和轮播的无障碍标签，不翻译组件内容', async () => {
  const { wrapper, locale } = widget({ kind: 'table', items })
  expect(wrapper.get('table').attributes('aria-label')).toBe('Table')
  expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual(['Item', 'Content'])
  await wrapper.setProps({ config: { kind: 'chart', items } })
  expect(wrapper.get('[role="list"]').attributes('aria-label')).toBe('Bar chart')
  await wrapper.setProps({ config: { kind: 'tabs', items } })
  expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBe('Tabs')
  await wrapper.setProps({ config: { kind: 'carousel', items } })
  expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe('Image carousel')
  expect(wrapper.get('.widget-placeholder').text()).toBe('No image')
  await wrapper.get('[aria-label="Next slide"]').trigger('click')
  locale.value = 'zh-TW'
  await nextTick()
  expect(wrapper.get('[aria-label="上一張"]').attributes('title')).toBe('上一張')
  expect(wrapper.get('.widget-placeholder').attributes('aria-label')).toBe('项目乙')
  expect(wrapper.get('.widget-placeholder').text()).toBe('暫無圖片')
})
