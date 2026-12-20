import { computed, ref } from 'vue'

export const nameLimit = 24

interface TimeSlot {
  time: string
  availability: 'open' | 'last' | 'full'
}

type Feedback =
  | { kind: 'idle'; message: '' }
  | { kind: 'time' | 'name' | 'cancelled'; message: string }
  | { kind: 'confirmed'; time: string; message: string }

// 每次挂载创建独立场次和预约，退出预览后不保留姓名或名额变动。
export function useSampleBooking() {
  const slots = ref<TimeSlot[]>([
    { time: '10:00', availability: 'open' },
    { time: '11:00', availability: 'full' },
    { time: '13:00', availability: 'open' },
    { time: '14:00', availability: 'last' },
    { time: '15:00', availability: 'open' },
    { time: '16:00', availability: 'open' },
  ])
  const name = ref('')
  const time = ref('')
  const feedback = ref<Feedback>({ kind: 'idle', message: '' })
  const confirmed = computed(() => feedback.value.kind === 'confirmed')

  function clearFeedback() {
    feedback.value = { kind: 'idle', message: '' }
  }

  function selectTime(value: string) {
    if (confirmed.value) return
    const slot = slots.value.find((s) => s.time === value)
    if (!slot || slot.availability === 'full') return
    time.value = value
    if (feedback.value.kind !== 'name') clearFeedback()
  }

  function updateName(value: string) {
    if (confirmed.value) return
    name.value = value
    if (feedback.value.kind !== 'time') clearFeedback()
  }

  function submit() {
    if (confirmed.value) return
    const slot = slots.value.find((s) => s.time === time.value)
    if (!slot || slot.availability === 'full') {
      time.value = ''
      feedback.value = { kind: 'time', message: '请选择可预约的时段。' }
      return
    }
    const trimmed = name.value.trim()
    if (!trimmed || trimmed.length > nameLimit) {
      feedback.value = {
        kind: 'name',
        message: trimmed ? `姓名不能超过 ${nameLimit} 个字符。` : '请填写预约姓名。',
      }
      return
    }

    // 用固定的最后一席复现提交时名额冲突；不随机失败，也不清空已填姓名。
    if (slot.availability === 'last') {
      slot.availability = 'full'
      time.value = ''
      feedback.value = { kind: 'time', message: `${slot.time} 刚刚约满，请换个时段。` }
      return
    }
    name.value = trimmed
    feedback.value = {
      kind: 'confirmed',
      time: slot.time,
      message: `预约成功，已为你保留明天 ${slot.time} 的座位。`,
    }
  }

  function cancel() {
    if (feedback.value.kind !== 'confirmed') return
    const booked = feedback.value.time
    name.value = ''
    time.value = ''
    feedback.value = { kind: 'cancelled', message: `明天 ${booked} 的预约已取消，名额已释放。` }
  }

  return { slots, name, time, feedback, confirmed, selectTime, updateName, submit, cancel }
}
