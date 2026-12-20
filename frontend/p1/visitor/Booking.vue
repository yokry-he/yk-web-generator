<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { NButton, NInput, NPopconfirm, NRadio, NRadioGroup, NConfigProvider, zhCN } from 'naive-ui'
import { IconRefresh, IconCalendar } from '@arco-design/web-vue/es/icon'
import { retryKey } from '../designer/visitor'
import { change, load, state, loading, saving, error, feedback } from './reservations'
import type { Device } from '../designer/model'

defineProps<{ device: Device }>()
const name = ref('')
const selected = ref('')
const id = useId()
const getKey = retryKey()
const status = { pending: '待确认', confirmed: '已确认', completed: '已核销', cancelled: '已取消' }
const busy = computed(() => loading.value || !!saving.value)
const date = computed(() => state.value?.slots[0]?.date)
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
    :locale="zhCN"
    :theme-overrides="{
      common: {
        primaryColor: '#285844',
        primaryColorHover: '#366951',
        primaryColorPressed: '#163524',
        primaryColorSuppl: '#285844',
        borderRadius: '6px',
      },
    }"
  >
    <section class="reservation" :aria-labelledby="id + '-heading'">
      <header class="booking-head">
        <h2 class="section-title" :id="id + '-heading'">到店预约</h2>
        <NButton
          quaternary
          circle
          aria-label="刷新预约"
          title="刷新预约"
          :loading="loading"
          :disabled="busy"
          @click="load()"
          ><template #icon><IconRefresh /></template
        ></NButton>
      </header>
      <form v-if="state" class="reservation-form" @submit.prevent="reserve">
        <div class="slot-title" :id="id + '-time'"><IconCalendar aria-hidden="true" />{{ date }} · 北京时间</div>
        <p class="booking-note" v-if="state.paused" role="status">门店已暂停接受新预约。</p>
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
            :class="{ picked: selected === s.date + ' ' + s.time && s.remaining }"
            :value="s.date + ' ' + s.time"
            :disabled="!s.remaining || busy"
            >{{ s.time }} · {{ s.remaining ? '余' + s.remaining + '位' : '已满' }}</NRadio
          >
        </NRadioGroup>
        <template v-if="!state.paused">
          <label :for="id + '-name'">预约姓名</label>
          <NInput
            v-model:value="name"
            :input-props="{ id: id + '-name', required: true, autocomplete: 'name' }"
            placeholder="请输入姓名"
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
            >确认预约</NButton
          >
        </template>
      </form>
      <div v-if="error" class="booking-failure" role="alert">{{ error }}</div>
      <div v-if="feedback" class="booking-note" role="status">{{ feedback }}</div>
      <template v-if="state?.bookings.length">
        <h3 class="record-heading">我的预约</h3>
        <div v-for="record in state.bookings.slice(0, count)" :key="record.id" class="record">
          <span>{{ record.date }} {{ record.time }} · {{ record.name }}</span>
          <strong>{{ status[record.status] }}</strong>
          <NPopconfirm
            v-if="record.status === 'pending' || record.status === 'confirmed'"
            positive-text="取消预约"
            negative-text="保留"
            @positive-click="change(record.id, {})"
          >
            <template #trigger
              ><NButton :disabled="busy" :loading="saving === record.id" secondary>取消预约</NButton></template
            >
            确定释放 {{ record.time }} 的名额吗？
          </NPopconfirm>
        </div>
        <NButton v-if="count < state.bookings.length" text @click="count += 5">查看更多</NButton>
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
  color: #272e29;
  background: #fff;
  font:
    14px/1.6 system-ui,
    sans-serif;
  overflow-wrap: anywhere;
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
  padding: 13px 8px;
  border: 1px solid #d0d9d1;
  border-radius: 6px;
}
.time-option.picked {
  background: #e8f5ee;
  border-color: #285844;
}
.booking-note,
.booking-failure {
  padding: 12px;
  margin: 8px 0;
  border-radius: 6px;
  background: #e8f5ee;
  color: #17543d;
}
.booking-failure {
  background: #fff1ec;
  color: #952b1f;
}
.record-heading {
  margin: 20px 0 8px;
  font-size: 17px;
}
.record {
  padding: 12px 0;
  border-top: 1px solid #e3e7e4;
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
