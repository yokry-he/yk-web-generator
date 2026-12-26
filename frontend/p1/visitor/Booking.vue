<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { NButton, NInput, NPopconfirm, NRadio, NRadioGroup, NConfigProvider, enUS, zhCN, zhTW } from 'naive-ui'
import { IconRefresh, IconCalendar } from '@arco-design/web-vue/es/icon'
import { retryKey } from '../designer/visitor'
import { useSiteLocale } from '../designer/presentation'
import { useBookingTheme } from '../designer/BookingPreview.vue'
import { bookingDate, bookingMessage } from './bookingLocale'
import { change, load, state, loading, saving, error, feedback } from './reservations'
import type { Device } from '../designer/model'

defineProps<{ device: Device }>()
const { locale, t } = useSiteLocale()
const uiLocales = { 'zh-CN': zhCN, 'zh-TW': zhTW, en: enUS }
const { scheme, baseTheme, theme } = useBookingTheme({
  common: {
    primaryColor: '#285844',
    primaryColorHover: '#366951',
    primaryColorPressed: '#163524',
    primaryColorSuppl: '#285844',
    borderRadius: '6px',
  },
})
const name = ref('')
const selected = ref('')
const id = useId()
const getKey = retryKey()
const status = computed(() => ({
  pending: t('待确认', '待確認', 'Pending'),
  confirmed: t('已确认', '已確認', 'Confirmed'),
  completed: t('已核销', '已核銷', 'Completed'),
  cancelled: t('已取消', '已取消', 'Cancelled'),
}))
const refreshLabel = computed(() => t('刷新预约', '重新整理預約', 'Refresh bookings'))
const cancelLabel = computed(() => t('取消预约', '取消預約', 'Cancel booking'))
const message = (text: string) => bookingMessage(text, locale.value, t)
function availability(remaining: number) {
  return remaining ? t(`余${remaining}位`, `剩${remaining}位`, `${remaining} left`) : t('已满', '已滿', 'Full')
}

const busy = computed(() => loading.value || !!saving.value)
const date = computed(() => bookingDate(state.value?.slots[0]?.date ?? '', locale.value))
const slot = computed(() =>
  state.value?.slots.find((s) => s.date + ' ' + s.time === selected.value && s.remaining > 0),
)
const count = ref(5)
onMounted(() => load())
async function reserve() {
  if (!slot.value || !name.value.trim() || state.value?.paused || busy.value) return
  const value = { date: slot.value.date, time: slot.value.time, name: name.value.trim() }
  if (await change('', value, getKey(value))) {
    name.value = ''
    selected.value = ''
    getKey()
  }
}
</script>
<template>
  <NConfigProvider
    abstract
    :locale="uiLocales[locale]"
    :theme="baseTheme"
    :theme-overrides="theme"
  >
    <section class="reservation" :data-scheme="scheme" :lang="locale" :aria-labelledby="id + '-heading'">
      <header class="booking-head">
        <h2 class="section-title" :id="id + '-heading'">{{ t('到店预约', '到店預約', 'Book a visit') }}</h2>
        <NButton
          quaternary
          circle
          :aria-label="refreshLabel"
          :title="refreshLabel"
          :loading="loading"
          :disabled="busy"
          @click="load()"
          ><template #icon><IconRefresh /></template
        ></NButton>
      </header>
      <form v-if="state" class="reservation-form" @submit.prevent="reserve">
        <div class="slot-title" :id="id + '-time'">
          <IconCalendar aria-hidden="true" />{{ date }} · {{ t('北京时间', '北京時間', 'Beijing time') }}
        </div>
        <p class="booking-note" v-if="state.paused" role="status">{{ message('门店已暂停接受新预约。') }}</p>
        <NRadioGroup
          v-else
          v-model:value="selected"
          :name="id"
          :aria-labelledby="id + '-time'"
          class="available-slots"
          :disabled="busy"
        >
          <NRadio
            v-for="s in state.slots"
            :key="s.time"
            class="time-option"
            :class="{ picked: selected === s.date + ' ' + s.time && s.remaining, 'time-full': !s.remaining }"
            :value="s.date + ' ' + s.time"
            :disabled="!s.remaining || busy"
          >
            {{ s.time }} · {{ availability(s.remaining) }}
          </NRadio>
        </NRadioGroup>
        <template v-if="!state.paused">
          <label :for="id + '-name'">{{ t('预约姓名', '預約姓名', 'Name') }}</label>
          <NInput
            v-model:value="name"
            :input-props="{ id: id + '-name', required: true, autocomplete: 'name' }"
            :placeholder="t('请输入姓名', '請輸入姓名', 'Enter your name')"
            size="large"
            :maxlength="24"
            :readonly="busy"
          />
          <NButton
            type="primary"
            attr-type="submit"
            size="large"
            :loading="saving === 'new'"
            :disabled="busy || !name.trim() || !slot"
          >
            {{ t('确认预约', '確認預約', 'Book now') }}
          </NButton>
        </template>
      </form>
      <div v-if="error" class="booking-failure" role="alert">{{ message(error) }}</div>
      <div v-if="feedback" class="booking-note" role="status">{{ message(feedback) }}</div>
      <template v-if="state?.bookings.length">
        <h3 class="record-heading">{{ t('我的预约', '我的預約', 'My bookings') }}</h3>
        <div v-for="record in state.bookings.slice(0, count)" :key="record.id" class="record">
          <span>{{ bookingDate(record.date, locale) }} {{ record.time }} · {{ record.name }}</span>
          <strong>{{ status[record.status] }}</strong>
          <NPopconfirm
            v-if="record.status === 'pending' || record.status === 'confirmed'"
            :positive-text="cancelLabel"
            :negative-text="t('保留', '保留', 'Keep booking')"
            @positive-click="change(record.id, {})"
          >
            <template #trigger>
              <NButton :disabled="busy" :loading="saving === record.id" secondary>{{ cancelLabel }}</NButton>
            </template>
            {{
              t(
                `确定释放 ${record.time} 的名额吗？`,
                `確定要釋出 ${record.time} 的名額嗎？`,
                `Release your spot at ${record.time}?`,
              )
            }}
          </NPopconfirm>
        </div>
        <NButton v-if="count < state.bookings.length" text @click="count += 5">
          {{ t('查看更多', '查看更多', 'Show more') }}
        </NButton>
      </template>
    </section>
  </NConfigProvider>
</template>
<style scoped>
.reservation {
  container: reservation / inline-size;
  box-sizing: border-box;
  width: 100%;
  max-width: 680px;
  padding: 24px 16px;
  margin: auto;
  color-scheme: var(--yk-theme-scheme, light);
  color: var(--yk-theme-text, #272e29);
  background: var(--yk-theme-surface, #fff);
  font: var(--yk-theme-size, 14px)/1.6 var(--yk-theme-font, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
.reservation[data-scheme] {
  --reservation-picked: color-mix(in srgb, var(--yk-theme-primary) 12%, var(--yk-theme-surface));
}
.reservation[data-scheme='dark'] {
  --reservation-success-bg: #13392d;
  --reservation-success: #9ce7c4;
  --reservation-error-bg: #492323;
  --reservation-error: #ffb5ac;
}
.booking-head,
.record,
.slot-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.booking-head,
.record {
  justify-content: space-between;
}
.section-title {
  margin: 0;
  font-size: 23px;
}
.slot-title {
  font-weight: 600;
}
.reservation-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  margin: 16px 0;
}
.available-slots {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.time-option {
  box-sizing: border-box;
  min-width: 0;
  padding: 13px 8px;
  border: 1px solid var(--yk-theme-line, #d0d9d1);
  border-radius: var(--yk-theme-radius, 6px);
}
.time-option:focus-within {
  outline: 2px solid var(--yk-theme-primary, #285844);
  outline-offset: 2px;
}
.time-full {
  background: var(--yk-theme-bg, transparent);
}
.time-option.picked {
  background: var(--reservation-picked, #e8f5ee);
  border-color: var(--yk-theme-primary, #285844);
}
.booking-note,
.booking-failure {
  padding: 12px;
  margin: 8px 0;
  border-radius: var(--yk-theme-radius, 6px);
  background: var(--reservation-success-bg, #e8f5ee);
  color: var(--reservation-success, #17543d);
}
.booking-failure {
  background: var(--reservation-error-bg, #fff1ec);
  color: var(--reservation-error, #952b1f);
}
.record-heading {
  margin: 20px 0 8px;
  font-size: 17px;
}
.record {
  padding: 12px 0;
  border-top: 1px solid var(--yk-theme-line, #e3e7e4);
}
@container reservation (max-width:307px) {
  .available-slots {
    grid-template-columns: minmax(0, 1fr);
  }
}
@container reservation (min-width:480px) {
  .available-slots {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
