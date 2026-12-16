// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'

import OTPLoginForm from './OTPLoginForm.vue'

const messages = {
	loginOtpProviderLabel: 'Verification channel', loginEmailOtp: 'Email', loginSmsOtp: 'SMS',
	loginOtpEmailLabel: 'Email address', loginOtpPhoneLabel: 'Phone number',
	loginOtpEmailPlaceholder: "name{'@'}example.com", loginOtpPhonePlaceholder: '+86 138 0013 8000',
	loginOtpCodeLabel: 'Verification code', loginOtpCodePlaceholder: '6-digit code',
	loginOtpSend: 'Send code', loginOtpSending: 'Sending', loginOtpResendIn: 'Resend in {seconds}s',
	loginOtpSubmit: 'Verify and sign in', loginOtpVerifying: 'Verifying',
	loginOtpTargetRequired: 'Enter your email address.', loginOtpCodeRequired: 'Enter the 6-digit code.',
	loginOtpCodeInvalid: 'Enter a 6-digit code.', loginOtpSent: 'A verification code was sent.',
	loginProviderNeedsAdmin: 'Requires administrator setup', loginFirstVerificationNotice: 'First verification creates an account.',
}

function render(props: Record<string, unknown> = {}) {
	return mount(OTPLoginForm, {
		props: { emailEnabled: true, smsEnabled: true, requestBusy: false, verifyBusy: false, errorMessage: '', ...props },
		attachTo: document.body,
		global: { plugins: [createI18n({ legacy: false, locale: 'en', messages: { en: messages } })] },
	})
}

afterEach(() => {
	vi.useRealTimers()
	document.body.innerHTML = ''
})

describe('OTP login form', () => {
	it('只标记出错字段，纠正后清除提示且不发起请求', async () => {
		const wrapper = render()
		const target = wrapper.get('#otp-target')
		const code = wrapper.get('#otp-code')
		await wrapper.get('[data-testid="otp-send"]').trigger('click')
		expect(target.attributes('aria-invalid')).toBe('true')
		expect(code.attributes('aria-invalid')).toBe('false')
		expect(wrapper.get(`#${target.attributes('aria-describedby')}`).text()).toBe(messages.loginOtpTargetRequired)
		await target.setValue(' ')
		expect(target.attributes('aria-invalid')).toBe('true')
		await target.setValue('reader@example.invalid')
		expect(target.attributes('aria-describedby')).toBeUndefined()
		expect(wrapper.find('[role="alert"]').exists()).toBe(false)
		expect(wrapper.emitted('request')).toBeUndefined()

		wrapper.vm.acceptChallenge({ status: 'accepted', challengeId: 'test', retryAfterSeconds: 1, message: '' })
		await wrapper.get('form').trigger('submit')
		expect(document.activeElement).toBe(code.element)
		expect(target.attributes('aria-invalid')).toBe('false')
		expect(code.attributes('aria-invalid')).toBe('true')
		await code.setValue('12')
		expect(wrapper.get(`#${code.attributes('aria-describedby')}`).text()).toBe(messages.loginOtpCodeInvalid)
		await code.setValue('123456')
		expect(wrapper.find('[role="alert"]').exists()).toBe(false)
		expect(wrapper.emitted('verify')).toBeUndefined()
		wrapper.unmount()
	})

	it('provides semantic email/SMS tabs and keeps disabled providers visible', async () => {
		const wrapper = render({ smsEnabled: false })
		const tabs = wrapper.findAll('[role="tab"]')
		expect(tabs).toHaveLength(2)
		expect(tabs[0].attributes('aria-selected')).toBe('true')
		expect(tabs[1].attributes('aria-disabled')).toBe('true')
		expect(tabs[1].text()).toContain('Requires administrator setup')
	})

	it('validates the target, accepts a generic challenge and announces countdown status', async () => {
		vi.useFakeTimers()
		const wrapper = render()
		await wrapper.get('[data-testid="otp-send"]').trigger('click')
		expect(wrapper.get('#otp-target-error').text()).toBe('Enter your email address.')
		expect(document.activeElement).toBe(wrapper.get('input[name="otp-target"]').element)
		await wrapper.get('input[name="otp-target"]').setValue('creator@example.com')
		await wrapper.get('[data-testid="otp-send"]').trigger('click')
		expect(wrapper.emitted('request')).toEqual([[{ provider: 'email', target: 'creator@example.com' }]])
		wrapper.vm.acceptChallenge({ status: 'accepted', challengeId: 'challenge-1', retryAfterSeconds: 2, message: 'generic' })
		await wrapper.vm.$nextTick()
		expect(wrapper.get('[role="status"]').text()).toContain('A verification code was sent.')
		expect(wrapper.get('[data-testid="otp-send"]').text()).toContain('2s')
		await vi.advanceTimersByTimeAsync(2000)
		expect(wrapper.get('[data-testid="otp-send"]').text()).toBe('Send code')
	})

	it('emits verification and clears the code immediately without clearing the target', async () => {
		const wrapper = render()
		await wrapper.get('input[name="otp-target"]').setValue('creator@example.com')
		wrapper.vm.acceptChallenge({ status: 'accepted', challengeId: 'challenge-1', retryAfterSeconds: 60, message: 'generic' })
		await wrapper.vm.$nextTick()
		await wrapper.get('input[name="otp-code"]').setValue('123456')
		await wrapper.get('form').trigger('submit')
		expect(wrapper.emitted('verify')).toEqual([[{ provider: 'email', target: 'creator@example.com', challengeId: 'challenge-1', code: '123456' }]])
		expect((wrapper.get('input[name="otp-code"]').element as HTMLInputElement).value).toBe('')
		expect((wrapper.get('input[name="otp-target"]').element as HTMLInputElement).value).toBe('creator@example.com')
	})

	it('clears challenge/code when switching channels while preserving non-sensitive targets', async () => {
		const wrapper = render()
		await wrapper.get('input[name="otp-target"]').setValue('creator@example.com')
		wrapper.vm.acceptChallenge({ status: 'accepted', challengeId: 'challenge-1', retryAfterSeconds: 60, message: 'generic' })
		await wrapper.get('input[name="otp-code"]').setValue('123456')
		await wrapper.get('[data-provider="sms"]').trigger('click')
		expect((wrapper.get('input[name="otp-code"]').element as HTMLInputElement).value).toBe('')
		expect((wrapper.get('input[name="otp-target"]').element as HTMLInputElement).value).toBe('')
		await wrapper.get('input[name="otp-target"]').setValue('+8613800138000')
		await wrapper.get('[data-provider="email"]').trigger('click')
		expect((wrapper.get('input[name="otp-target"]').element as HTMLInputElement).value).toBe('creator@example.com')
		await wrapper.get('input[name="otp-code"]').setValue('123456')
		await wrapper.get('form').trigger('submit')
		expect(wrapper.emitted('verify')).toBeUndefined()
	})

	it('associates server errors with an accessible summary and can invalidate an expired challenge', async () => {
		const wrapper = render({ errorMessage: 'The code expired.' })
		await wrapper.vm.$nextTick()
		const error = wrapper.get('[data-testid="otp-error"]')
		expect(error.attributes('role')).toBe('alert')
		expect(wrapper.get('input[name="otp-code"]').attributes('aria-describedby')).toContain('otp-error')
		wrapper.vm.invalidateChallenge()
		wrapper.vm.clearSecret()
		await wrapper.vm.$nextTick()
		expect((wrapper.get('input[name="otp-code"]').element as HTMLInputElement).value).toBe('')
	})
})
