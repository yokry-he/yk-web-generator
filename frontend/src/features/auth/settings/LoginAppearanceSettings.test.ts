// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createRouter, createMemoryHistory } from 'vue-router'
import { i18n, messages, setI18nLanguage } from '../../../i18n'
import SettingsView from '../../../views/SettingsView.vue'
import { workspaceContextKey } from '../../workspace/workspaceContext'
import { publishLoginAppearance, readLoginAppearance, type LoginAppearance } from '../appearancePublication'
import { builtInLoginVisuals, loginThemeStyle } from '../brandAssets'
import LoginAppearanceSettings from './LoginAppearanceSettings.vue'

vi.mock('../appearancePublication', () => ({ readLoginAppearance: vi.fn(), publishLoginAppearance: vi.fn() }))

const read = vi.mocked(readLoginAppearance)
const publish = vi.mocked(publishLoginAppearance)
const baseline: LoginAppearance = { enabledIds: ['login-midnight', 'login-ink'], defaultId: 'login-midnight', revision: 3 }
enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  read.mockResolvedValue(baseline)
  setI18nLanguage('zh-CN')
})

function button(wrapper: VueWrapper, name: string) {
  const result = wrapper.findAll('button').find(item => item.text() === name)
  if (!result) throw new Error('找不到按钮 ' + name)
  return result
}
function select(wrapper: VueWrapper, value: string) {
  return wrapper.get(`input[value="${value}"]`).trigger('change')
}
async function render() {
  const wrapper = mount(LoginAppearanceSettings, { global: { plugins: [i18n] } })
  await flushPromises()
  return wrapper
}

describe('登录页外观发布', () => {
  it('仅 settings.manage 可见入口，在打开页签前不请求，切换设置页签保留草稿', async () => {
    const session = ref({ user: { id: 'actor' }, role: {}, permissions: [{ code: 'audit.read' }] })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/settings', component: SettingsView }] })
    await router.push('/settings')
    const wrapper = mount(SettingsView, { global: { plugins: [i18n, router], provide: { [workspaceContextKey as symbol]: {
      platformSession: session, t: i18n.global.t, formatRecordDate: () => '', listPreview: () => '',
    } } } })
    expect(wrapper.text()).not.toContain('登录页外观')
    session.value.permissions.push({ code: 'settings.manage' })
    await wrapper.vm.$nextTick()
    expect(read).not.toHaveBeenCalled()
    await button(wrapper, '登录页外观').trigger('click')
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    await select(wrapper, 'login-ink')
    await button(wrapper, '设为默认').trigger('click')
    await button(wrapper, messages['zh-CN']['studio.account']).trigger('click')
    await button(wrapper, '登录页外观').trigger('click')
    expect(wrapper.text()).toContain('有未应用的更改')
    session.value.permissions = []
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('登录页外观')
    expect(publish).not.toHaveBeenCalled()
  })

  it('目录中的主题可独立预览；设备与表单状态不修改草稿', async () => {
    const wrapper = await render()
    for (const visual of builtInLoginVisuals) {
      await select(wrapper, visual.id)
      const preview = wrapper.get<HTMLElement>('.login-preview__page')
      expect(preview.attributes('data-theme')).toBe(visual.mode)
      for (const [key, value] of Object.entries(loginThemeStyle(visual))) {
        expect(preview.element.style.getPropertyValue(key)).toBe(value)
      }
      expect(preview.get('img').attributes('src')).toBe(visual.fallback)
    }
    await select(wrapper, 'phone')
    await select(wrapper, 'focus')
    expect(wrapper.get('.login-preview__viewport').attributes('data-device')).toBe('phone')
    expect(wrapper.find('.login-preview__input--focus').exists()).toBe(true)
    await select(wrapper, 'error')
    expect(wrapper.get('.auth-password-form__error').text()).toBe(messages['zh-CN'].loginErrorInvalidCredentials)
    expect(wrapper.get('[data-testid="appearance-apply"]').attributes('disabled')).toBeDefined()
    expect(publish).not.toHaveBeenCalled()
  })

  it('禁止停用当前默认与最后一项，草稿的顺序、默认和启停仅在应用时发布', async () => {
    read.mockResolvedValue({ ...baseline, enabledIds: ['login-midnight'] })
    const wrapper = await render()
    const toggle = () => wrapper.get('[role="switch"]')
    expect(toggle().attributes('aria-disabled')).toBe('true')
    await select(wrapper, 'login-paper')
    await toggle().trigger('click')
    await button(wrapper, '前移').trigger('click')
    await button(wrapper, '设为默认').trigger('click')
    await select(wrapper, 'login-midnight')
    await toggle().trigger('click')
    expect(publish).not.toHaveBeenCalled()
    const submitted: LoginAppearance = { enabledIds: ['login-paper'], defaultId: 'login-paper', revision: 3 }
    publish.mockResolvedValue({ ...submitted, revision: 4 })
    await button(wrapper, '应用到登录页').trigger('click')
    await flushPromises()
    expect(publish).toHaveBeenCalledExactlyOnceWith(submitted)
    expect(wrapper.text()).toContain('线上版本 4')
    expect(wrapper.text()).toContain('更改已发布')
  })

  it('发布请求完成前仍显示线上旧版本，重复点击不会并发发布', async () => {
    const wrapper = await render()
    await select(wrapper, 'login-ink')
    await button(wrapper, '设为默认').trigger('click')
    let finish!: (value: LoginAppearance) => void
    publish.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await button(wrapper, '应用到登录页').trigger('click')
    await button(wrapper, '应用到登录页').trigger('click')
    expect(publish).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('线上版本 3')
    expect(wrapper.text()).not.toContain('更改已发布')
    finish({ ...baseline, defaultId: 'login-ink', revision: 4 })
    await flushPromises()
    expect(wrapper.text()).toContain('线上版本 4')
    expect(wrapper.text()).toContain('更改已发布')
  })

  it('冲突后重载保留排序与默认草稿，对照新版本后才能重试', async () => {
    const wrapper = await render()
    await select(wrapper, 'login-ink')
    await button(wrapper, '前移').trigger('click')
    await button(wrapper, '设为默认').trigger('click')
    publish.mockRejectedValueOnce(Object.assign(new Error(), { status: 409 }))
    await button(wrapper, '应用到登录页').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain(messages['zh-CN']['loginAppearance.conflict'])
    expect(button(wrapper, '应用到登录页').attributes('disabled')).toBeDefined()
    read.mockRejectedValueOnce(new Error())
    await button(wrapper, '重新加载线上配置').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain(messages['zh-CN']['loginAppearance.loadError'])
    read.mockResolvedValueOnce({ ...baseline, revision: 6, enabledIds: ['login-studio'], defaultId: 'login-studio' })
    await button(wrapper, '重新加载线上配置').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('线上版本 6')
    expect(wrapper.text()).toContain('默认主题为「数字工作室」')
    expect(wrapper.text()).toContain('有未应用的更改')
    const newDraft: LoginAppearance = { enabledIds: ['login-ink', 'login-midnight'], defaultId: 'login-ink', revision: 6 }
    publish.mockResolvedValueOnce({ ...newDraft, revision: 7 })
    await button(wrapper, '应用到登录页').trigger('click')
    await flushPromises()
    expect(publish).toHaveBeenLastCalledWith(newDraft)
    expect(wrapper.text()).toContain('线上版本 7')
  })

  it('读取失败不显示伪造配置，保存失败后仍能核对线上配置并撤销草稿', async () => {
    read.mockRejectedValueOnce(new Error())
    const wrapper = await render()
    expect(wrapper.find('.login-appearance__themes').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('线上版本')
    await button(wrapper, '重新加载线上配置').trigger('click')
    await flushPromises()
    await select(wrapper, 'login-ink')
    await wrapper.get('[role="switch"]').trigger('click')
    publish.mockRejectedValueOnce(new Error())
    await button(wrapper, '应用到登录页').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain(messages['zh-CN']['loginAppearance.saveError'])
    expect(wrapper.text()).not.toContain('更改已发布')
    await button(wrapper, '重新加载线上配置').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('有未应用的更改')
    await button(wrapper, '撤销草稿更改').trigger('click')
    expect(button(wrapper, '应用到登录页').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).not.toContain('有未应用的更改')
  })

  it.each(['zh-CN', 'en', 'ja'] as const)('%s 显示本地化的发布与预览选项', async locale => {
    setI18nLanguage(locale)
    const wrapper = await render()
    for (const key of ['title', 'apply', 'setDefault', 'preview', 'focus', 'error'] as const) {
      expect(wrapper.text()).toContain(messages[locale][`loginAppearance.${key}`])
    }
  })
})
