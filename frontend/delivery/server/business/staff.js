// @ts-check

/**
 * @typedef {'pending'|'confirmed'|'completed'|'cancelled'} BookingStatus
 * @typedef {{id:string, name:string, date:string, time:string, status:BookingStatus, createdAt:string, updatedAt:string}} Booking
 * @typedef {{id:string, formId:string, title:string, fields:{id:string, label:string, value:string}[], createdAt:string, collection?:string, status?:'received'|'pending'|'approved'|'rejected', reviewedAt?:string}} Submission
 * @typedef {{paused:boolean, bookingEnabled:boolean, formsEnabled:boolean, bookings:Booking[], forms:Submission[]}} Dashboard
 * @typedef {{path:string, body:object, success:string, bookingId?:string, formId?:string}} Mutation
 */

/** @param {string} id */
function byId(id) {
  const node = document.getElementById(id)
  if (!node) throw new Error('缺少页面元素 ' + id)
  return node
}

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} className
 * @param {string} [text]
 */
function create(tag, className, text = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

/** @param {string} label @param {() => void} onClick @param {string} [style] */
function button(label, onClick, style = '') {
  const node = create('button', 'button ' + style, label)
  node.type = 'button'
  node.addEventListener('click', onClick)
  return node
}

const login = byId('login')
const password = /** @type {HTMLInputElement} */ (byId('password'))
const filter = /** @type {HTMLSelectElement} */ (byId('filter'))
const dialog = /** @type {HTMLDialogElement} */ (byId('confirm'))
const dashboard = byId('dashboard')
const session = byId('session')
const retry = byId('retry')
const toggle = byId('toggle')
const pageSize = 6
const pages = { bookings: 1, forms: 1 }
const statuses = { pending: '待确认', confirmed: '已确认', completed: '已完成', cancelled: '已取消' }
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** @type {Dashboard | null} */
let data = null
/** @type {AbortController | null} */
let active = null

/** @param {string} message @param {boolean} [error] */
function notify(message, error = false) {
  byId('progress').textContent = error ? '' : message
  byId('error').textContent = error ? message : ''
}

/** @param {boolean} busy */
function setBusy(busy) {
  dashboard.inert = busy
  document.querySelectorAll('#session .button, #submit, #password, #retry').forEach(control => {
    control.toggleAttribute('disabled', busy)
  })
}

function clearDashboard() {
  data = null
  dashboard.hidden = true
  for (const key of ['bookings', 'forms']) {
    byId(key).replaceChildren()
    byId(key + '-pager').replaceChildren()
  }
}

function resetSession() {
  clearDashboard()
  password.value = ''
  session.hidden = login.hidden = retry.hidden = true
  pages.bookings = pages.forms = 1
  filter.value = ''
  dialog.onclose = null
  dialog.close()
  byId('subject').textContent = ''
  notify('')
}

class RequestError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** @param {AbortController} controller @param {string} path @param {object} [body] */
async function request(controller, path, body) {
  const timer = window.setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch('/api/staff/' + path, {
      mode: 'same-origin',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    })
    if (response.status === 401) throw new RequestError(401, '请重新登录。')
    const result = await response.json()
    if (!response.ok) {
      const message = typeof result?.message === 'string' && result.message.trim()
      throw new RequestError(response.status, message || '请求失败，请稍后重试。')
    }
    return result
  } finally {
    window.clearTimeout(timer)
  }
}

/** @param {string} date */
function timestamp(date) {
  const time = create('time', 'hint', timeFormat.format(new Date(date)))
  time.dateTime = date
  return time
}

/** @param {Booking} booking @param {BookingStatus} status */
function changeStatus(booking, status) {
  if (active || dialog.open) return
  const update = () => run({
    path: 'bookings/' + encodeURIComponent(booking.id),
    body: { status },
    success: '预约' + statuses[status] + '。',
    bookingId: booking.id,
  })
  if (status === 'confirmed') return update()

  const cancel = status === 'cancelled'
  confirmAction(cancel ? '确定取消这条预约？' : '确定标记为已完成？', booking.name + '\n' + booking.date + '  ' + booking.time,
    cancel ? '确认取消' : '确认完成', cancel, update)
}

/** @param {string} title @param {string} subject @param {string} label @param {boolean} danger @param {() => void} update */
function confirmAction(title, subject, label, danger, update) {
  if (active || dialog.open) return
  byId('question').textContent = title
  byId('subject').textContent = subject + '\n此操作无法撤销。'
  byId('proceed').textContent = label
  byId('proceed').className = danger ? 'button danger' : 'button primary'
  dialog.returnValue = ''
  dialog.onclose = () => {
    dialog.onclose = null
    byId('subject').textContent = ''
    if (dialog.returnValue === 'proceed') void update()
  }
  dialog.showModal()
}

/** @param {Booking} item */
function bookingRow(item) {
  const row = create('article', 'record')
  row.tabIndex = -1
  row.dataset.id = item.id
  const head = create('div', 'row-head')
  head.append(create('h3', 'name', item.name), create('span', 'badge ' + item.status, statuses[item.status]))
  // 预约时段按门店原值展示。提交和更新时间是时间戳，按店员设备时区显示。
  const slot = create('p', 'slot', item.date + '　' + item.time)
  const meta = create('p', 'hint', item.status === 'pending' ? '提交于 ' : '更新于 ')
  meta.append(timestamp(item.status === 'pending' ? item.createdAt : item.updatedAt))
  row.append(head, slot, meta)
  if (item.status === 'pending' || item.status === 'confirmed') {
    const actions = create('div', 'actions')
    const pending = item.status === 'pending'
    const cancel = button('取消预约', () => changeStatus(item, 'cancelled'), 'quiet danger')
    const advance = button(pending ? '确认预约' : '标记完成', () => changeStatus(item, pending ? 'confirmed' : 'completed'), 'primary')
    for (const action of [cancel, advance]) {
      action.setAttribute('aria-label', [action.textContent, item.name, item.date, item.time].join(' '))
      actions.append(action)
    }
    row.append(actions)
  }
  return row
}

/** @param {Submission} item */
function formRow(item) {
  const details = create('details', 'submission')
  details.dataset.id = item.id
  const summary = create('summary', 'summary', item.title || '未命名表单')
  summary.append(timestamp(item.createdAt))
  if (item.status) {
    const labels = {received:'已收件', pending:'待审核', approved:'已通过', rejected:'未通过'}
    summary.append(create('span', 'hint', item.collection + ' · ' + labels[item.status]))
    if (item.reviewedAt) summary.append(timestamp(item.reviewedAt))
  }
  const fields = create('dl', 'fields')
  for (const field of item.fields) {
    fields.append(create('dt', 'field', field.label), create('dd', 'value', field.value || '未填写'))
  }
  details.append(summary, item.fields.length ? fields : create('p', 'empty', '没有填写内容'))
  if (item.status === 'pending') {
    const actions = create('div', 'actions review-actions')
    for (const approved of [false, true]) {
      const label = approved ? '通过' : '拒绝'
      const subject = item.collection + ' · ' + timeFormat.format(new Date(item.createdAt))
      actions.append(button(label + '申请', () => confirmAction('确定' + label + '这条申请？', subject, '确认' + label, !approved,
        () => run({path: 'forms/' + encodeURIComponent(item.id), body: {status: approved ? 'approved' : 'rejected'},
          formId: item.id, success:'已' + label + '申请。'})), approved ? 'primary' : 'quiet danger'))
    }
    details.append(actions)
  }
  return details
}

/**
 * @template T
 * @param {keyof typeof pages} key
 * @param {T[]} items
 * @param {(item:T) => HTMLElement} render
 * @param {string} empty
 */
function renderPage(key, items, render, empty) {
  const count = Math.max(1, Math.ceil(items.length / pageSize))
  const page = pages[key] = Math.min(pages[key], count)
  const start = (page - 1) * pageSize
  const list = byId(key)
  const pager = byId(key + '-pager')
  list.replaceChildren(...items.slice(start, start + pageSize).map(render))
  if (!items.length) list.append(create('p', 'empty', empty))
  pager.hidden = !items.length
  /** @param {number} next */
  function move(next) {
    pages[key] = next
    renderPage(key, items, render, empty)
    notify('第 ' + next + ' 页，共 ' + count + ' 页。')
    const heading = byId(key + '-heading')
    heading.focus()
    heading.scrollIntoView({ block: 'start' })
  }
  const previous = button('上一页', () => move(page - 1))
  const next = button('下一页', () => move(page + 1))
  previous.disabled = page === 1
  next.disabled = page === count
  pager.replaceChildren(previous, create('span', 'page-info', '共 ' + items.length + ' 条 · ' + page + ' / ' + count), next)
}

function renderBookings() {
  if (!data) return
  const items = data.bookings.filter(item => !filter.value || item.status === filter.value)
  renderPage('bookings', items, bookingRow, filter.value ? '当前状态下暂无预约' : '暂无预约')
}

/** @param {Dashboard} result */
function showDashboard(result) {
  if (typeof result?.paused !== 'boolean' || !Array.isArray(result.bookings) || !Array.isArray(result.forms)
      || result.bookings.some(item => !item.id || item.id === '.' || item.id === '..' || !Object.hasOwn(statuses, item.status))) {
    throw new Error('预约数据格式异常')
  }
  data = result
  const bookings = result.bookingEnabled || result.bookings.length > 0
  const forms = result.formsEnabled || result.forms.length > 0
  byId('bookings-panel').hidden = !bookings
  byId('forms-panel').hidden = !forms
  byId('columns').classList.toggle('single', !bookings || !forms)
  byId('availability').hidden = !result.bookingEnabled
  const { paused } = result
  byId('availability').classList.toggle('paused', paused)
  byId('state').textContent = paused ? '预约已暂停' : '预约开放中'
  byId('policy').textContent = paused ? '顾客暂时无法提交新预约，已有预约仍可处理。' : '顾客可以提交新预约。'
  toggle.textContent = paused ? '开放预约' : '暂停预约'
  renderBookings()
  const expanded = new Set(Array.from(byId('forms').querySelectorAll('details[open]'), node => node.getAttribute('data-id')))
  renderPage('forms', result.forms, item => {
    const row = formRow(item)
    row.open = expanded.has(item.id)
    return row
  }, '暂无表单提交')
  session.hidden = dashboard.hidden = false
  login.hidden = retry.hidden = true
}

/**
 * 一次操作包含写入和随后的查询。写入结果不明确时只允许重新读取，避免重放操作。
 * @param {Mutation} [mutation]
 */
async function run(mutation) {
  if (active) return
  const controller = active = new AbortController()
  const signingIn = mutation?.path === 'login'
  const signingOut = mutation?.path === 'logout'
  let saved = false
  let focus = byId('heading')
  setBusy(true)
  retry.hidden = true
  if (signingOut) resetSession()
  notify(signingIn ? '正在登录…' : signingOut ? '正在退出…' : mutation ? '正在保存…' : '正在加载…')
  try {
    if (mutation) {
      await request(controller, mutation.path, mutation.body)
      if (active !== controller) return
      saved = true
      if (signingOut) {
        login.hidden = false
        notify(mutation.success)
        focus = password
        return
      }
      login.hidden = true
      session.hidden = false
      notify('正在刷新列表…')
    }
    const result = await request(controller, 'dashboard')
    if (active !== controller) return
    const refreshing = !dashboard.hidden
    showDashboard(result)
    notify(mutation?.success || (refreshing ? '列表已刷新。' : ''))
    if (mutation?.bookingId) {
      const rows = byId('bookings').querySelectorAll('article')
      focus = Array.from(rows).find(row => row.dataset.id === mutation.bookingId) || byId('bookings-heading')
    } else if (mutation?.formId) {
      const item = Array.from(byId('forms').querySelectorAll('details')).find(row => row.dataset.id === mutation.formId)
      focus = item?.querySelector('summary') || byId('refresh')
    } else if (mutation?.path === 'settings') {
      focus = toggle
    } else if (refreshing) {
      focus = byId('refresh')
    }
  } catch (error) {
    if (active !== controller) return
    const unauthorized = error instanceof RequestError && error.status === 401
    const reason = error instanceof RequestError ? error.message
      : controller.signal.aborted ? '请求超时。' : '无法获取数据，请检查网络或稍后重试。'
    if (unauthorized || signingOut || (signingIn && !saved)) {
      const initial = !mutation && session.hidden
      resetSession()
      if (signingOut && !unauthorized) {
        retry.hidden = false
        retry.textContent = '重新退出'
        retry.onclick = logout
        focus = retry
        notify('未能确认退出，请重新退出。' + reason, true)
      } else {
        login.hidden = false
        focus = password
        if (signingOut) notify('已退出登录。')
        else if (signingIn && !saved) notify(unauthorized ? '密码错误，请重新输入。' : reason, true)
        else if (!initial) notify('登录已失效，请重新登录。', true)
      }
    } else {
      clearDashboard()
      retry.hidden = false
      retry.textContent = '重新加载'
      retry.onclick = () => run()
      focus = retry
      const prefix = saved ? mutation?.success + '列表刷新失败。'
        : mutation ? '请重新加载列表，核对操作结果。' : ''
      notify(prefix + reason, true)
    }
  } finally {
    if (active === controller) {
      active = null
      setBusy(false)
      focus.focus()
    }
  }
}

function logout() {
  void run({ path: 'logout', body: {}, success: '已退出登录。' })
}

login.addEventListener('submit', event => {
  event.preventDefault()
  if (active || !password.value) return
  const body = { password: password.value }
  password.value = ''
  void run({ path: 'login', body, success: '登录成功。' })
})
byId('logout').addEventListener('click', logout)
byId('refresh').addEventListener('click', () => run())
toggle.addEventListener('click', () => {
  if (!data) return
  const paused = !data.paused
  void run({ path: 'settings', body: { paused }, success: paused ? '已暂停预约。' : '已开放预约。' })
})
filter.addEventListener('change', () => {
  pages.bookings = 1
  renderBookings()
  notify('')
})

const backToTop = byId('top')
window.addEventListener('scroll', () => { backToTop.hidden = window.scrollY < 400 }, { passive: true })
backToTop.addEventListener('click', () => {
  byId('heading').focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
})

// 从前进后退缓存恢复时重新校验 Cookie，离开前清掉顾客数据并作废未完成的请求。
window.addEventListener('pagehide', () => {
  active?.abort()
  active = null
  resetSession()
})
window.addEventListener('pageshow', event => {
  if (event.persisted) void run()
})
void run()
