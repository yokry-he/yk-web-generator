import { shallowRef, ref } from 'vue'
import { request, VisitorError } from '../designer/visitor'

type Booking = {
  id: string
  date: string
  time: string
  name: string
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled'
}
type Slot = { date: string; time: string; remaining: number; capacity: number }
type Availability = { paused: boolean; slots: Slot[]; bookings: Booking[] }
export const state = shallowRef<Availability>()
export const loading = ref(false)
export const saving = ref('')
export const error = ref('')
export const feedback = ref('')

// 同一页面的预约组件共享顾客会话，避免并发首次加载互相覆盖 Cookie。
export async function load(reset = true) {
  if (loading.value || saving.value) return
  loading.value = true
  if (reset) {
    error.value = ''
    feedback.value = ''
  }
  try {
    state.value = await request<Availability>('bookings', new AbortController().signal)
  } catch {
    error.value = '暂时无法更新预约，请刷新后重试。'
    state.value = undefined
  } finally {
    loading.value = false
  }
}

export async function change(id: string, body: object, key?: string) {
  if (loading.value || saving.value) return false
  saving.value = id || 'new'
  error.value = ''
  feedback.value = ''
  let ok = false
  try {
    const response = await request<{ booking: Booking }>(
      id ? 'bookings/' + encodeURIComponent(id) + '/cancel' : 'bookings',
      new AbortController().signal,
      body,
      key,
    )
    const b = response.booking
    feedback.value = b.status === 'cancelled' ? '预约已取消。' : b.date + ' ' + b.time + ' 已提交，等待门店确认。'
    ok = true
  } catch (e) {
    error.value = e instanceof VisitorError ? e.message : '未收到操作结果，请先检查下方预约记录。'
  } finally {
    saving.value = ''
    await load(false)
  }
  return ok
}
