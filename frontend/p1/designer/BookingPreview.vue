<script lang="ts">
import { computed, inject, nextTick, ref, useId } from 'vue'
import {
  NButton,
  NConfigProvider,
  NInput,
  NRadio,
  NRadioGroup,
  darkTheme,
  enUS,
  zhCN,
  zhTW,
  type GlobalThemeOverrides,
  type InputInst,
} from 'naive-ui'
import { IconCalendar, IconCheckCircle, IconExclamationCircle, IconInfoCircle } from '@arco-design/web-vue/es/icon'
import type { Device } from './model'
import { nameLimit, useSampleBooking } from './booking'
import { useSiteLocale } from '../designer/presentation'
import { projectControls, projectSurfaceKey } from './designSystem'

// 预览和交付站共用控件配色。弹出确认框会挂载到画布外，必须传入实际令牌值。
export function useBookingTheme(legacy: GlobalThemeOverrides) {
  const surface = inject(projectSurfaceKey, null)
  const scheme = computed(() => surface?.value?.['--yk-theme-scheme'])
  const baseTheme = computed(() => scheme.value === 'dark' ? darkTheme : null)
  const theme = computed<GlobalThemeOverrides>(() => {
    const vars = surface?.value
    const controls = projectControls(vars)
    if (!vars || !controls) return legacy
    const primary = vars['--yk-theme-primary']
    const on = vars['--yk-theme-on']
    const bg = vars['--yk-theme-bg']
    const text = vars['--yk-theme-text']
    const muted = vars['--yk-theme-muted']
    const size = vars['--yk-theme-size'] ?? '14px'
    return {
      ...controls,
      common: { ...controls.common, fontSize: size, fontSizeMedium: size, fontSizeLarge: size, heightLarge: '44px' },
      Input: {
        ...controls.Input, colorFocus: bg, colorFocusError: bg, caretColor: text,
        border: '1px solid ' + vars['--yk-theme-line'],
      },
      Radio: {
        labelPadding: '0 0 0 8px', textColor: text, textColorDisabled: muted,
        color: bg, colorDisabled: bg, dotColorActive: primary, dotColorDisabled: muted,
      },
      Button: {
        ...controls.Button, fontWeight: 600, textColorPressedPrimary: on,
        textColorFocusPrimary: on, textColorDisabledPrimary: on,
      },
    }
  })
  return { scheme, baseTheme, theme }
}
</script>

<script setup lang="ts">
defineProps<{ device: Device }>()

const { locale, t } = useSiteLocale()
const uiLocales = { 'zh-CN': zhCN, 'zh-TW': zhTW, en: enUS }
const id = useId()
const times = ref<HTMLElement>()
const customer = ref<InputInst>()
const notice = ref<HTMLElement>()
const { slots, time, name, feedback, confirmed, selectTime, updateName, submit, cancel } = useSampleBooking()
const error = computed(() => feedback.value.kind === 'time' || feedback.value.kind === 'name')
const availability = computed(() => ({
  open: t('可约', '可預約', 'Available'),
  last: t('仅余 1 位', '僅剩 1 位', '1 left'),
  full: t('已满', '已滿', 'Full'),
}))
const message = computed(() => {
  const result = feedback.value
  // 发生冲突或取消后，样例会清空选择，原时段只保留在反馈中。
  const hour = result.message.match(/\d{2}:\d{2}/)?.[0]
  switch (result.kind) {
    case 'time':
      return hour
        ? t(result.message, `${hour} 剛剛額滿，請改選其他時段。`, `${hour} just filled up. Choose another time.`)
        : t(result.message, '請選擇可預約的時段。', 'Choose an available time.')
    case 'name':
      return name.value.trim()
        ? t(result.message, `姓名不能超過 ${nameLimit} 個字元。`, `Your name cannot exceed ${nameLimit} characters.`)
        : t(result.message, '請填寫預約姓名。', 'Enter your name.')
    case 'confirmed':
      return t(
        result.message,
        `預約成功，已為你保留明天 ${result.time} 的座位。`,
        `Your seat is booked for tomorrow at ${result.time}.`,
      )
    case 'cancelled':
      if (!hour) return result.message
      return t(
        result.message,
        `明天 ${hour} 的預約已取消，名額已釋出。`,
        `Your booking for tomorrow at ${hour} has been cancelled and the seat released.`,
      )
    default:
      return result.message
  }
})
const { scheme, baseTheme, theme } = useBookingTheme({
  common: {
    primaryColor: '#285844',
    primaryColorHover: '#346b54',
    primaryColorPressed: '#1b4132',
    primaryColorSuppl: '#346b54',
    borderColor: '#d9d3c9',
    placeholderColor: '#80776e',
    borderRadius: '6px',
    fontFamily: 'inherit',
    heightLarge: '44px',
  },
  Radio: {
    labelPadding: '0 0 0 8px',
    textColor: '#312d29',
    textColorDisabled: '#726c64',
  },
  Button: { fontWeight: 600 },
})

async function reserve() {
  submit()
  await nextTick()
  if (feedback.value.kind === 'name') customer.value?.focus()
  else if (feedback.value.kind === 'time') times.value?.focus()
  else notice.value?.focus()
}

async function release() {
  cancel()
  await nextTick()
  times.value?.focus()
}
</script>

<template>
  <!-- 先切断工作台的深色主题和覆盖项，再为作品注入独立配色。 -->
  <NConfigProvider abstract :theme="null" :theme-overrides="null">
    <NConfigProvider abstract :theme="baseTheme" :theme-overrides="theme" :locale="uiLocales[locale]">
      <section
        class="booking-preview"
        :data-scheme="scheme"
        :lang="locale"
        :class="{ 'booking-mobile': device === 'mobile' }"
        :aria-labelledby="id + '-title'"
      >
        <form class="booking-form" autocomplete="off" novalidate @submit.prevent.stop="reserve">
          <header class="booking-heading">
            <h2 :id="id + '-title'" class="booking-title">{{ t('到店预约', '到店預約', 'Book a visit') }}</h2>
            <span class="booking-sample">{{ t('样例数据', '範例資料', 'Sample data') }}</span>
            <p class="booking-disclaimer">
              {{ t('仅供体验，不会向门店发送预约。', '僅供體驗，不會向門市傳送預約。', 'Preview only. No booking will be sent to the store.') }}
            </p>
          </header>

          <div ref="times" class="booking-times" tabindex="-1">
            <div :id="id + '-times'" class="booking-label">
              <IconCalendar class="booking-icon" aria-hidden="true" />
              {{ t('明日到店时段', '明日到店時段', "Tomorrow's time slots") }}
            </div>
            <NRadioGroup
              class="booking-options"
              role="radiogroup"
              :aria-labelledby="id + '-times'"
              aria-required="true"
              :aria-invalid="feedback.kind === 'time'"
              :aria-describedby="feedback.kind === 'time' ? id + '-notice' : undefined"
              :name="id + '-slot'"
              :value="time"
              :disabled="confirmed"
              @update:value="selectTime"
            >
              <NRadio
                v-for="slot in slots"
                :key="slot.time"
                class="booking-option"
                :class="{
                  'booking-chosen': slot.time === time,
                  'booking-full': slot.availability === 'full',
                  'booking-last': slot.availability === 'last',
                }"
                :value="slot.time"
                :disabled="confirmed || slot.availability === 'full'"
              >
                <span class="booking-hour">{{ slot.time }}</span>
                <span class="booking-availability">
                  {{ confirmed && slot.time === time ? t('已预约', '已預約', 'Booked') : availability[slot.availability] }}
                </span>
              </NRadio>
            </NRadioGroup>
          </div>

          <div class="booking-entry">
            <label class="booking-label" :for="id + '-name'">{{ t('预约姓名', '預約姓名', 'Name') }}</label>
            <NInput
              ref="customer"
              class="booking-name"
              size="large"
              :value="name"
              :readonly="confirmed"
              :maxlength="nameLimit"
              :placeholder="t('例如：小林', '例如：小林', 'e.g. Alex')"
              :status="feedback.kind === 'name' ? 'error' : undefined"
              :input-props="{
                id: id + '-name',
                autocomplete: 'off',
                'aria-required': true,
                'aria-invalid': feedback.kind === 'name',
                'aria-describedby': feedback.kind === 'name' ? id + '-notice' : undefined,
              }"
              @update:value="updateName"
            />
            <NButton v-if="!confirmed" type="primary" size="large" attr-type="submit" class="booking-submit">
              {{ t('确认预约', '確認預約', 'Book now') }}
            </NButton>
          </div>

          <div
            v-if="feedback.message"
            :id="id + '-notice'"
            ref="notice"
            class="booking-notice"
            :class="{ 'booking-error': error, 'booking-success': confirmed }"
            :role="error ? 'alert' : 'status'"
            tabindex="-1"
          >
            <IconExclamationCircle v-if="error" class="booking-icon" aria-hidden="true" />
            <IconCheckCircle v-else-if="confirmed" class="booking-icon" aria-hidden="true" />
            <IconInfoCircle v-else class="booking-icon" aria-hidden="true" />
            <span class="booking-message">{{ message }}</span>
            <NButton v-if="confirmed" class="booking-cancel" secondary type="primary" @click="release">
              {{ t('取消预约', '取消預約', 'Cancel booking') }}
            </NButton>
          </div>
        </form>
      </section>
    </NConfigProvider>
  </NConfigProvider>
</template>

<style scoped>
.booking-preview {
  all: initial;
  display: block;
  box-sizing: border-box;
  container: booking / inline-size;
  width: 100%;
  min-width: 0;
  color-scheme: var(--yk-theme-scheme, light);
  background: var(--yk-theme-surface, #fff);
  border-top: 1px solid var(--yk-theme-line, #ebe6dd);
  color: var(--yk-theme-text, #312d29);
  font: 400 var(--yk-theme-size, 14px)/1.55 var(--yk-theme-font, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif);
  letter-spacing: 0;
  overflow-wrap: anywhere;
  --booking-columns: 2;
  --booking-primary: var(--yk-theme-primary, #285844);
}

.booking-preview[data-scheme] {
  --booking-picked: color-mix(in srgb, var(--booking-primary) 12%, var(--yk-theme-surface));
}

.booking-preview[data-scheme='dark'] {
  --booking-warning: #ffcf8b;
  --booking-success: #9ce7c4;
  --booking-success-bg: #13392d;
  --booking-error: #ffb5ac;
  --booking-error-bg: #492323;
}

.booking-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  box-sizing: border-box;
  width: 100%;
  max-width: 660px;
  margin: 0 auto;
  padding: 26px 16px 32px;
  gap: 20px;
}

.booking-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 12px;
}

.booking-title {
  margin: 0;
  color: var(--yk-theme-text, #322821);
  font: 600 24px/1.4 var(--yk-theme-font, 'Songti SC', 'Noto Serif CJK SC', serif);
}

.booking-sample {
  margin-left: auto;
  color: var(--booking-warning, #875023);
  font-size: 12px;
  font-weight: 600;
}

.booking-disclaimer {
  flex-basis: 100%;
  margin: 0;
  color: var(--yk-theme-muted, #72675f);
  font-size: 13px;
}

.booking-times,
.booking-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 9px;
}

.booking-label {
  display: flex;
  align-items: center;
  gap: 7px;
  grid-column: 1 / -1;
  font-weight: 600;
}

.booking-icon {
  width: 17px;
  height: 17px;
  flex: none;
}

.booking-options {
  display: grid;
  grid-template-columns: repeat(var(--booking-columns), minmax(0, 1fr));
  gap: 8px;
}

.booking-option {
  box-sizing: border-box;
  min-width: 0;
  min-height: 68px;
  align-items: center;
  justify-content: center;
  padding: 7px 4px;
  border-radius: var(--yk-theme-radius, 6px);
  border: 1px solid var(--yk-theme-line, #ddd7cd);
  background: var(--yk-theme-surface, #fff);
}

.booking-option:not(.booking-full):hover {
  border-color: var(--yk-theme-primary, #799485);
}

.booking-hour,
.booking-availability {
  display: block;
  line-height: 1.5;
}

.booking-hour {
  font-weight: 600;
  font-size: var(--yk-theme-size, 16px);
  font-variant-numeric: tabular-nums;
}

.booking-availability {
  font-size: 12px;
  color: var(--yk-theme-primary, #426451);
}

.booking-full {
  background: var(--yk-theme-bg, #f7f6f3);
  border-color: var(--yk-theme-line, #ebe7e1);
}

.booking-full .booking-availability {
  color: var(--yk-theme-muted, #756c64);
}

.booking-last .booking-availability {
  color: var(--booking-warning, #925018);
}

.booking-chosen {
  background: var(--booking-picked, #edf5ef);
  border-color: var(--booking-primary);
  box-shadow: inset 0 0 0 1px var(--booking-primary);
}

.booking-chosen .booking-hour {
  color: var(--yk-theme-text, #234e3b);
}

.booking-name,
.booking-submit {
  width: 100%;
  min-width: 0;
}

.booking-notice {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 8px;
  padding: 12px;
  color: var(--yk-theme-text, #675239);
  background: var(--yk-theme-bg, #faf6ef);
  border-radius: var(--yk-theme-radius, 6px);
}

.booking-message {
  min-width: 0;
  flex: 1 1 150px;
}

.booking-success {
  color: var(--booking-success, #224b39);
  background: var(--booking-success-bg, #edf5ef);
}

.booking-error {
  color: var(--booking-error, #923a27);
  background: var(--booking-error-bg, #fdf1ec);
}

.booking-cancel {
  margin-left: auto;
}

.booking-times:focus-visible,
.booking-notice:focus-visible,
.booking-option:focus-within,
.booking-submit:focus-visible,
.booking-cancel:focus-visible {
  outline: 2px solid var(--booking-primary);
  outline-offset: 2px;
}

@container booking (min-width: 450px) {
  .booking-preview:not(.booking-mobile) .booking-form {
    --booking-columns: 3;
    gap: 24px;
    padding: 36px 28px 42px;
  }

  .booking-preview:not(.booking-mobile) .booking-entry:has(.booking-submit) {
    grid-template-columns: minmax(0, 1fr) 136px;
  }
}
</style>
