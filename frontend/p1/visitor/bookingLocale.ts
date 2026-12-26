import type { SiteLocale, useSiteLocale } from '../designer/presentation'

const englishDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

// 接口返回的是北京营业日，不是时间戳。只排版日期，不按访客时区换日。
export function bookingDate(date: string, locale: SiteLocale) {
  if (locale === 'zh-CN') return date
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!parts) return date
  const [, year, month, day] = parts
  if (locale === 'zh-TW') return `${year}年${Number(month)}月${Number(day)}日`
  const value = new Date(date + 'T00:00:00Z')
  return Number.isNaN(value.getTime()) ? date : englishDate.format(value)
}

// reservations.ts 只保留提示原文。仅匹配已知业务消息，其他内容不做替换。
const messages = new Map<string, [string, string]>([
  ['预约已取消。', ['預約已取消。', 'Booking cancelled.']],
  ['暂时无法更新预约，请刷新后重试。', ['暫時無法更新預約，請重新整理後再試。', 'Could not update bookings. Refresh and try again.']],
  ['未收到操作结果，请先检查下方预约记录。', ['未收到操作結果，請先查看下方的預約紀錄。', 'No response received. Check your bookings below first.']],
  ['请填写 1 至 24 字的预约姓名。', ['請填寫 1 至 24 字的預約姓名。', 'Enter a name between 1 and 24 characters.']],
  ['门店已暂停接受新预约。', ['門市已暫停接受新預約。', 'The store has paused new bookings.']],
  ['该时段已约满，请选择其他时段。', ['該時段已額滿，請選擇其他時段。', 'This time slot is full. Choose another time.']],
  ['你已预约该时段。', ['你已預約該時段。', 'You already booked this time slot.']],
  ['该时段不可预约，请刷新后重新选择。', ['該時段無法預約，請重新整理後再選擇。', 'This time slot is unavailable. Refresh and choose again.']],
  ['预约状态已变化，请刷新后重试。', ['預約狀態已變更，請重新整理後再試。', 'Booking status changed. Refresh and try again.']],
  ['请启用 Cookie 并刷新预约页面。', ['請啟用 Cookie 並重新整理預約頁面。', 'Enable cookies and refresh the booking page.']],
  ['未找到对应记录或页面。', ['找不到對應的紀錄或頁面。', 'Record or page not found.']],
  ['请求标识缺失或无效，请重新提交。', ['請求識別碼遺失或無效，請重新送出。', 'Missing or invalid request ID. Please resubmit.']],
  ['本次请求标识已用于其他内容，请重新提交。', ['此請求識別碼已用於其他內容，請重新送出。', 'Request ID already used for other content. Please resubmit.']],
  ['请求来源不允许。', ['不允許此請求來源。', 'Request origin not allowed.']],
  ['请求方法不允许。', ['不允許此請求方法。', 'Request method not allowed.']],
  ['请使用 JSON 提交。', ['請使用 JSON 送出。', 'Submit as JSON.']],
  ['提交内容过大。', ['送出的內容過大。', 'Submission too large.']],
  ['请求格式错误，请检查提交内容。', ['請求格式錯誤，請檢查送出的內容。', 'Invalid request format. Check your submission.']],
])

export function bookingMessage(message: string, locale: SiteLocale, t: ReturnType<typeof useSiteLocale>['t']) {
  const translation = messages.get(message)
  if (translation) return t(message, ...translation)
  const submitted = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) 已提交，等待门店确认。$/.exec(message)
  if (!submitted) return message
  const [, date, time] = submitted
  const day = bookingDate(date, locale)
  return t(message, `${day} ${time} 已送出，等待門市確認。`, `Booking submitted for ${day} at ${time}. Awaiting store confirmation.`)
}
