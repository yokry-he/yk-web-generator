<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import {
  NButton,
  NConfigProvider,
  NInput,
  NRadio,
  NRadioGroup,
  type GlobalThemeOverrides,
  type InputInst,
} from 'naive-ui'
import { IconCalendar, IconCheckCircle, IconExclamationCircle, IconInfoCircle } from '@arco-design/web-vue/es/icon'
import type { Device } from './model'
import { nameLimit, useSampleBooking } from './booking'

defineProps<{ device: Device }>()

const id = useId()
const times = ref<HTMLElement>()
const customer = ref<InputInst>()
const notice = ref<HTMLElement>()
const { slots, time, name, feedback, confirmed, selectTime, updateName, submit, cancel } = useSampleBooking()
const error = computed(() => feedback.value.kind === 'time' || feedback.value.kind === 'name')
const availability = { open: '可约', last: '仅余 1 位', full: '已满' }
const theme: GlobalThemeOverrides = {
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
}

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
    <NConfigProvider abstract :theme-overrides="theme">
      <section
        class="booking-preview"
        :class="{ 'booking-mobile': device === 'mobile' }"
        :aria-labelledby="id + '-title'"
      >
        <form class="booking-form" autocomplete="off" novalidate @submit.prevent.stop="reserve">
          <header class="booking-heading">
            <h2 :id="id + '-title'" class="booking-title">到店预约</h2>
            <span class="booking-sample">样例数据</span>
            <p class="booking-disclaimer">仅供体验，不会向门店发送预约。</p>
          </header>

          <div ref="times" class="booking-times" tabindex="-1">
            <div :id="id + '-times'" class="booking-label">
              <IconCalendar class="booking-icon" aria-hidden="true" />
              明日到店时段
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
                  {{ confirmed && slot.time === time ? '已预约' : availability[slot.availability] }}
                </span>
              </NRadio>
            </NRadioGroup>
          </div>

          <div class="booking-entry">
            <label class="booking-label" :for="id + '-name'">预约姓名</label>
            <NInput
              ref="customer"
              class="booking-name"
              size="large"
              :value="name"
              :readonly="confirmed"
              :maxlength="nameLimit"
              placeholder="例如：小林"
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
              确认预约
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
            <span class="booking-message">{{ feedback.message }}</span>
            <NButton v-if="confirmed" class="booking-cancel" secondary type="primary" @click="release">
              取消预约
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
  color-scheme: light;
  background: #fff;
  border-top: 1px solid #ebe6dd;
  color: #312d29;
  font:
    400 14px/1.55 -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    'PingFang SC',
    'Microsoft YaHei',
    sans-serif;
  letter-spacing: 0;
  overflow-wrap: anywhere;
  --booking-columns: 2;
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
  color: #322821;
  font:
    600 24px/1.4 'Songti SC',
    'Noto Serif CJK SC',
    serif;
}

.booking-sample {
  margin-left: auto;
  color: #875023;
  font-size: 12px;
  font-weight: 600;
}

.booking-disclaimer {
  flex-basis: 100%;
  margin: 0;
  color: #72675f;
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
  border-radius: 6px;
  border: 1px solid #ddd7cd;
  background: #fff;
}

.booking-option:not(.booking-full):hover {
  border-color: #799485;
}

.booking-hour,
.booking-availability {
  display: block;
  line-height: 1.5;
}

.booking-hour {
  font-weight: 600;
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.booking-availability {
  font-size: 12px;
  color: #426451;
}

.booking-full {
  background: #f7f6f3;
  border-color: #ebe7e1;
}

.booking-full .booking-availability {
  color: #756c64;
}

.booking-last .booking-availability {
  color: #925018;
}

.booking-chosen {
  background: #edf5ef;
  border-color: #285844;
  box-shadow: inset 0 0 0 1px #285844;
}

.booking-chosen .booking-hour {
  color: #234e3b;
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
  color: #675239;
  background: #faf6ef;
  border-radius: 6px;
}

.booking-message {
  min-width: 0;
  flex: 1 1 150px;
}

.booking-success {
  color: #224b39;
  background: #edf5ef;
}

.booking-error {
  color: #923a27;
  background: #fdf1ec;
}

.booking-cancel {
  margin-left: auto;
}

.booking-times:focus-visible,
.booking-notice:focus-visible,
.booking-option:focus-within,
.booking-submit:focus-visible,
.booking-cancel:focus-visible {
  outline: 2px solid #285844;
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
