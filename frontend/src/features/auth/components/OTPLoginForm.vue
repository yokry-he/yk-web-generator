<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { useI18n } from 'vue-i18n'

import type { OTPProvider, OTPRequestInput, OTPRequestResponse, OTPVerifyInput } from '../types'

const props = defineProps<{
	emailEnabled: boolean
	smsEnabled: boolean
	requestBusy: boolean
	verifyBusy: boolean
	errorMessage: string
}>()

const emit = defineEmits<{
	request: [input: OTPRequestInput]
	verify: [input: OTPVerifyInput]
}>()

const { t } = useI18n()
const provider = ref<OTPProvider>(props.emailEnabled || !props.smsEnabled ? 'email' : 'sms')
const targets = reactive<Record<OTPProvider, string>>({ email: '', sms: '' })
const code = ref('')
const challengeId = ref('')
const countdown = ref(0)
const localError = ref('')
const statusMessage = ref('')
const targetInput = ref<{ focus: () => void } | null>(null)
const codeInput = ref<{ focus: () => void } | null>(null)
let countdownTimer: ReturnType<typeof setInterval> | undefined

const target = computed({
	get: () => targets[provider.value],
	set: (value: string) => { targets[provider.value] = value },
})
const busy = computed(() => props.requestBusy || props.verifyBusy)
const currentEnabled = computed(() => provider.value === 'email' ? props.emailEnabled : props.smsEnabled)
const error = computed(() => props.errorMessage || localError.value)
const sendLabel = computed(() => {
	if (props.requestBusy) return t('loginOtpSending')
	if (countdown.value > 0) return t('loginOtpResendIn', { seconds: countdown.value })
	return t('loginOtpSend')
})

watch(() => props.errorMessage, async (message) => {
	if (!message) return
	clearSecret()
	await nextTick()
	document.getElementById('otp-error')?.focus()
})

onBeforeUnmount(stopCountdown)

function providerEnabled(candidate: OTPProvider) {
	return candidate === 'email' ? props.emailEnabled : props.smsEnabled
}

function selectProvider(candidate: OTPProvider) {
	if (busy.value || candidate === provider.value || !providerEnabled(candidate)) return
	provider.value = candidate
	localError.value = ''
	statusMessage.value = ''
	invalidateChallenge()
}

async function sendCode() {
	if (busy.value || countdown.value > 0 || !currentEnabled.value) return
	localError.value = ''
	const normalizedTarget = target.value.trim()
	if (!normalizedTarget) {
		localError.value = provider.value === 'email' ? t('loginOtpTargetRequired') : t('loginOtpTargetRequiredPhone')
		await nextTick()
		targetInput.value?.focus()
		return
	}
	target.value = normalizedTarget
	invalidateChallenge()
	emit('request', { provider: provider.value, target: normalizedTarget })
}

async function submitVerification() {
	if (busy.value || !challengeId.value || !currentEnabled.value) return
	localError.value = ''
	if (!/^\d{6}$/.test(code.value)) {
		localError.value = code.value === '' ? t('loginOtpCodeRequired') : t('loginOtpCodeInvalid')
		await nextTick()
		codeInput.value?.focus()
		return
	}
	const input: OTPVerifyInput = { provider: provider.value, target: target.value, challengeId: challengeId.value, code: code.value }
	clearSecret()
	emit('verify', input)
}

function acceptChallenge(response: OTPRequestResponse) {
	challengeId.value = response.challengeId
	countdown.value = response.retryAfterSeconds
	statusMessage.value = t('loginOtpSent')
	localError.value = ''
	stopCountdown(false)
	countdownTimer = setInterval(() => {
		countdown.value = Math.max(0, countdown.value - 1)
		if (countdown.value === 0) stopCountdown(false)
	}, 1000)
}

function stopCountdown(reset = true) {
	if (countdownTimer !== undefined) {
		clearInterval(countdownTimer)
		countdownTimer = undefined
	}
	if (reset) countdown.value = 0
}

function clearSecret() {
	code.value = ''
}

function invalidateChallenge() {
	clearSecret()
	challengeId.value = ''
	statusMessage.value = ''
	stopCountdown()
}

defineExpose({ acceptChallenge, clearSecret, invalidateChallenge })
</script>

<template>
	<form class="auth-otp-form" novalidate @submit.prevent="submitVerification">
		<div class="auth-otp-form__provider-tabs" role="tablist" :aria-label="t('loginOtpProviderLabel')">
			<NButton
				v-for="candidate in ['email', 'sms'] as const"
				:key="candidate"
				class="auth-otp-form__provider-tab"
				:class="{ 'auth-otp-form__provider-tab--active': provider === candidate }"
				:data-provider="candidate"
				role="tab"
				attr-type="button"
				:bordered="false"
				:aria-selected="provider === candidate"
				:aria-disabled="!providerEnabled(candidate)"
				:disabled="busy"
				@click="selectProvider(candidate)"
			>
				<span>{{ candidate === 'email' ? t('loginEmailOtp') : t('loginSmsOtp') }}</span>
				<small v-if="!providerEnabled(candidate)" class="auth-otp-form__provider-note">{{ t('loginProviderNeedsAdmin') }}</small>
			</NButton>
		</div>

		<p
			v-if="error"
			id="otp-error"
			class="auth-otp-form__error"
			data-testid="otp-error"
			role="alert"
			tabindex="-1"
		>{{ error }}</p>

		<div class="auth-otp-form__field">
			<label class="auth-otp-form__label" for="otp-target">{{ provider === 'email' ? t('loginOtpEmailLabel') : t('loginOtpPhoneLabel') }}</label>
			<NInput
				ref="targetInput"
				v-model:value="target"
				class="auth-otp-form__input"
				:disabled="busy || !currentEnabled"
				:placeholder="provider === 'email' ? t('loginOtpEmailPlaceholder') : t('loginOtpPhonePlaceholder')"
				:input-props="{
					id: 'otp-target',
					name: 'otp-target',
					autocomplete: provider === 'email' ? 'email' : 'tel',
					inputmode: provider === 'email' ? 'email' : 'tel',
					'autocapitalize': 'none',
					spellcheck: 'false',
					'aria-invalid': error ? 'true' : 'false',
					'aria-describedby': error ? 'otp-error' : undefined,
				}"
			/>
		</div>

		<NButton
			class="auth-otp-form__send"
			data-testid="otp-send"
			attr-type="button"
			:loading="requestBusy"
			:disabled="busy || countdown > 0 || !currentEnabled"
			@click="sendCode"
		>{{ sendLabel }}</NButton>

		<p v-if="statusMessage" class="auth-otp-form__status" role="status" aria-live="polite">{{ statusMessage }}</p>

		<div class="auth-otp-form__field">
			<label class="auth-otp-form__label" for="otp-code">{{ t('loginOtpCodeLabel') }}</label>
			<NInput
				ref="codeInput"
				v-model:value="code"
				class="auth-otp-form__input"
				maxlength="6"
				:disabled="busy || !challengeId"
				:placeholder="t('loginOtpCodePlaceholder')"
				:input-props="{
					id: 'otp-code',
					name: 'otp-code',
					inputmode: 'numeric',
					autocomplete: 'one-time-code',
					pattern: '[0-9]*',
					'aria-invalid': error ? 'true' : 'false',
					'aria-describedby': error ? 'otp-error' : undefined,
				}"
			/>
		</div>

		<NButton
			class="auth-login__submit"
			data-testid="otp-submit"
			type="primary"
			attr-type="submit"
			:loading="verifyBusy"
			:disabled="busy || !challengeId || !currentEnabled"
		>{{ verifyBusy ? t('loginOtpVerifying') : t('loginOtpSubmit') }}</NButton>
	</form>
</template>
