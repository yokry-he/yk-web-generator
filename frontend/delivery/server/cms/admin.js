const $ = id => document.getElementById(id)
const roles = { admin: '管理员', editor: '编辑', viewer: '只读' }
const pageSize = 10
const detail = $('detail')
const form = $('record')
const query = $('query')
const filter = $('filter')
let models = new Map()
let role = ''
let model
let rows = []
let references = new Map()
let page = 1
let busy = false
let editing
const inputs = new Map()

function element(tag, className, text = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

async function api(path, method = 'GET', body) {
  const write = method !== 'GET'
  const fallback = write ? '请求结果未确认，请刷新核对后再操作' : '读取失败，请检查网络后重试'
  let response, data
  try {
    response = await fetch('./api/' + path, {
      method, mode: 'same-origin', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: write ? { 'Content-Type': 'application/json', 'X-Studio-CMS': '1' } : {},
      body: JSON.stringify(body),
    })
    data = await response.json()
  } catch {
    throw Object.assign(new Error(fallback), { status: response?.status })
  }
  if (!response.ok || !data || (write && data.ok !== true)) {
    throw Object.assign(new Error(data?.message || fallback), { status: response.status })
  }
  return data
}

function showLogin(message = '') {
  closeDetail()
  models.clear()
  references.clear()
  rows = []
  model = null
  role = ''
  for (const id of ['records', 'collections', 'collection', 'heading', 'summary', 'pageInfo', 'user', 'role']) {
    $(id).replaceChildren()
  }
  resetFilters()
  $('account').hidden = $('dashboard').hidden = true
  $('login').reset()
  $('login').hidden = false
  $('loginError').textContent = message
  $('notice').textContent = ''
  window.scrollTo(0, 0)
}

// 切换集合、刷新和提交互斥，慢响应不会在新会话或另一个集合中落地。
async function run(task, progress) {
  if (busy) return
  busy = true
  const active = document.activeElement
  const controls = [$('account'), $('dashboard'), $('login'), form, $('retry')]
  for (const node of controls) node.inert = true
  $('retry').hidden = true
  $('error').textContent = $('loginError').textContent = ''
  $('notice').textContent = progress
  if (detail.open) $('formError').textContent = progress
  let focus
  try {
    focus = await task()
  } catch (error) {
    $('notice').textContent = ''
    if (error.status === 401) {
      if ($('login').hidden) {
        showLogin('登录已失效，请重新登录')
      } else {
        $('password').value = ''
        $('loginError').textContent = error.message
        focus = $('password')
      }
    } else if (detail.open) {
      $('formError').textContent = error.message
      $('reload').hidden = ![409, 403, 500].includes(error.status) && error.status != null
      focus = $('reload').hidden ? $('close') : $('reload')
    } else if (!$('login').hidden) {
      $('loginError').textContent = error.message
    } else {
      $('error').textContent = error.message
      $('retry').hidden = false
      focus = $('retry')
    }
  } finally {
    busy = false
    for (const node of controls) node.inert = false
    if (!focus && !$('login').hidden) focus = $('username')
    if (!focus && active.isConnected && active !== document.body) focus = active
    focus?.focus({ preventScroll: true })
  }
}

async function session() {
  let data
  try {
    data = await api('session')
  } catch (error) {
    if (error.status !== 401) throw error
    showLogin()
    return $('username')
  }
  if (!Object.hasOwn(roles, data.role) || !Array.isArray(data.models)) throw new Error('账号信息不完整')
  models = new Map(data.models.map(item => [item.key, item]))
  role = data.role
  $('login').hidden = true
  $('account').hidden = false
  $('user').textContent = data.user
  $('role').textContent = roles[role]
  $('collections').replaceChildren()
  $('collection').replaceChildren()
  for (const item of models.values()) {
    const button = element('button', 'btn navItem', item.name)
    button.value = item.key
    button.onclick = () => selectModel(item.key)
    $('collections').append(button)
    $('collection').add(new Option(item.name, item.key))
  }
  if (!models.size) {
    $('notice').textContent = '暂无授权集合'
    return $('logout')
  }
  $('dashboard').hidden = false
  return load(data.models[0])
}

function resetFilters() {
  page = 1
  query.value = filter.value = ''
}

function selectModel(key) {
  if (key !== model?.key) run(() => load(models.get(key)), '正在读取集合…')
}

async function records(key) {
  const data = await api('records/' + encodeURIComponent(key))
  if (!Array.isArray(data.rows)) throw new Error('记录格式不正确')
  return data.rows
}

function unavailable(field) {
  return field.kind === 'ref' && !models.has(field.target)
}

// 关联仅请求已授权的一层目标；全部读完再替换，避免用空选项覆盖已有关系。
async function load(next, message = '', reopen, created = false) {
  const targets = new Set(next.fields.filter(f => f.kind === 'ref' && !unavailable(f)).map(f => f.target))
  if (!detail.open) {
    $('records').replaceChildren()
    $('empty').hidden = $('pager').hidden = $('create').hidden = true
    $('summary').textContent = ''
    $('heading').textContent = next.name
    $('collection').value = next.key
    for (const button of $('collections').children) {
      button.setAttribute('aria-current', String(button.value === next.key))
    }
    $('refresh').disabled = query.disabled = filter.disabled = true
    if (next !== model) model = null
  }
  const list = await records(next.key)
  const linked = await Promise.allSettled(Array.from(targets, async key => [key, await records(key)]))
  // 并发读取中任一 401 都必须清理会话，不能让先返回的普通错误遮住它。
  const failures = linked.filter(result => result.status === 'rejected')
  if (failures.length) throw (failures.find(result => result.reason.status === 401) ?? failures[0]).reason
  if (model !== next || created) resetFilters()
  model = next
  rows = list
  references = new Map(linked.map(result => result.value))
  $('refresh').disabled = query.disabled = filter.disabled = false
  if (created) page = Math.ceil(rows.length / pageSize)
  $('create').hidden = role === 'viewer'
  $('create').disabled = rows.length >= 100 || model.fields.some(f => f.required && unavailable(f))
  $('summary').textContent = [
    '共 ' + rows.length + ' 条', '已发布 ' + rows.filter(row => row.published).length + ' 条',
    role === 'viewer' ? '' : rows.length >= 100 ? '已达 100 条上限' : $('create').disabled ? '缺少必填关联的访问权限，无法新建' : '',
  ].filter(Boolean).join('  ·  ')
  render()
  $('notice').textContent = message
  if (reopen !== undefined) {
    const updated = rows.find(row => row.id === reopen)
    if (updated || !reopen) {
      openDetail(updated)
      return $('title')
    }
    closeDetail()
    $('notice').textContent = '该记录已被删除'
  }
  return $('heading')
}

function caption(row, target) {
  const field = target.fields.find(f => f.kind !== 'ref' && row.values[f.key]?.trim())
  return field ? row.values[field.key].slice(0, 60) : row.id
}

function display(row, field) {
  if (unavailable(field)) return '无关联权限'
  const value = row.values[field.key] || ''
  if (!value || field.kind !== 'ref') return value
  const linked = references.get(field.target).find(item => item.id === value)
  return linked ? caption(linked, models.get(field.target)) : '关联已失效'
}

function canEdit(row) {
  return role === 'admin' || (role === 'editor' && (!row || (!row.published && row.editable === true)))
}

function render() {
  const q = query.value.trim().toLowerCase()
  const found = rows.filter(row => {
    if (filter.value && filter.value !== (row.published ? 'live' : 'draft')) return false
    return !q || row.id.toLowerCase().includes(q) ||
      model.fields.some(field => display(row, field).toLowerCase().includes(q))
  })
  const pages = Math.max(1, Math.ceil(found.length / pageSize))
  page = Math.min(pages, Math.max(1, page))
  $('pageInfo').textContent = found.length + ' 条 · 第 ' + page + ' / ' + pages + ' 页'
  $('prev').disabled = page === 1
  $('next').disabled = page === pages
  $('pager').hidden = !found.length
  $('empty').hidden = !!found.length
  $('emptyText').textContent = rows.length ? '没有匹配的记录' : '此集合暂无记录'
  $('clear').hidden = !q && !filter.value
  const container = $('records')
  container.replaceChildren()
  if (!found.length) return
  const visible = model.fields.slice(0, 3)
  const head = element('div', 'entry labels')
  for (const f of visible) head.append(element('span', 'cell', f.label))
  head.append(element('span', 'status', '状态'), element('span', 'operation', '操作'))
  container.append(head)
  for (const row of found.slice((page - 1) * pageSize, page * pageSize)) {
    const button = element('button', 'entry item')
    for (const field of visible) {
      const cell = element('span', 'cell')
      const value = display(row, field)
      cell.append(element('span', 'fieldName', field.label + '：'), element('bdi', 'preview', value.slice(0, 200) || '未填写'))
      button.append(cell)
    }
    const status = element('span', 'status')
    status.append(element('span', row.published ? 'badge live' : 'badge draft', row.published ? '已发布' : '草稿'))
    button.append(status, element('span', 'operation', canEdit(row) ? '编辑' : '详情'))
    button.onclick = () => openDetail(row)
    container.append(button)
  }
}

function addField(field, editable) {
  const group = element('div', 'group')
  const label = element('label', 'label', field.label)
  const value = editing?.values[field.key] || ''
  group.append(label)
  $('fields').append(group)
  if (!editable || unavailable(field)) {
    group.append(element('div', 'value', unavailable(field) ? '无关联权限' : display(editing, field) || '未填写'))
    return
  }
  let input
  if (field.kind === 'ref') {
    input = element('select', 'control')
    const options = references.get(field.target)
    input.add(new Option(options.length ? '请选择' : '暂无可关联记录', ''))
    for (const item of options) {
      input.add(new Option(caption(item, models.get(field.target)) + ' · ' + item.id.slice(0, 8), item.id))
    }
    if (value && !options.some(item => item.id === value)) input.add(new Option('关联已失效', value))
  } else if (field.kind === 'body' || (field.kind === 'text' && /[\r\n]/.test(value))) {
    input = element('textarea', 'control body')
    input.rows = 5
  } else {
    input = element('input', 'control')
    if (field.kind === 'date') {
      input.type = 'date'
      input.min = '0001-01-01'
      input.max = '9999-12-31'
    }
    if (field.kind === 'number') input.inputMode = 'decimal'
  }
  input.id = 'field-' + field.key
  input.value = value
  input.required = field.required
  label.htmlFor = input.id
  if (field.required) label.append(element('span', 'required', ' *'))
  group.append(input)
  inputs.set(field, { input, initial: input.value })
}

function dirty() {
  return Array.from(inputs.values()).some(({ input, initial }) => input.value !== initial || input.validity.badInput)
}

function mappingText() {
  if (!model.publish) return '此集合未配置公开列，发布后仅在后台标记状态。'
  const names = [model.publish.label, model.publish.value].map(key =>
    model.fields.find(f => f.key === key).label + '（' + key + '）')
  return '发布后仅公开：' + names.join('、')
}

function openDetail(row) {
  editing = row
  inputs.clear()
  const editable = canEdit(row)
  $('title').textContent = (row ? editable ? '编辑记录' : '记录详情' : '新建记录') + ' · ' + model.name
  $('identity').textContent = row ? (row.published ? '已发布' : '草稿') + ' · 版本 ' + row.version + ' · ' + row.id : ''
  $('mapping').textContent = mappingText()
  $('fields').replaceChildren()
  for (const field of model.fields) addField(field, editable)
  $('remove').hidden = role !== 'admin' || !row
  $('publish').hidden = role !== 'admin'
  $('publish').textContent = row?.published ? '撤回发布' : '发布'
  $('done').hidden = editable
  $('undo').hidden = $('save').hidden = !editable
  $('undo').disabled = true
  $('save').textContent = row?.published ? '保存更改' : '保存草稿'
  $('reload').hidden = true
  $('formError').textContent = ''
  if (!detail.open) detail.showModal()
  $('scroll').scrollTop = 0
  $('title').focus()
}

function closeDetail() {
  detail.close()
  inputs.clear()
  editing = undefined
  $('scroll').scrollTop = 0
  for (const id of ['title', 'identity', 'mapping', 'fields', 'formError', 'reason']) $(id).replaceChildren()
}

function ask(action, reason, danger = false) {
  const dialog = $('confirm')
  $('question').textContent = '确认' + action + '？'
  $('reason').textContent = reason
  $('proceed').textContent = '确认' + action
  $('proceed').className = danger ? 'btn danger' : 'btn primary'
  dialog.returnValue = ''
  dialog.showModal()
  return new Promise(resolve => {
    dialog.onclose = () => resolve(dialog.returnValue === 'ok')
  })
}

async function dismiss() {
  if (!busy && (!dirty() || await ask('放弃修改', '尚未保存的内容将丢失。', true))) closeDetail()
}

function readValues() {
  const values = {}
  for (const [field, { input, initial }] of inputs) {
    const value = input.value
    let error = ''
    if (field.required && !value.trim()) error = '请填写' + field.label
    if (field.kind === 'number' && value && (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) ||
        !Number.isFinite(Number(value)))) error = '请输入有效数字'
    input.setCustomValidity(error)
    // 保留未改动的多行文本原始换行符；未授权关联不进入请求体。
    values[field.key] = value === initial ? editing?.values[field.key] ?? value : value
  }
  return form.reportValidity() ? values : null
}

async function commit(action) {
  if (busy || !detail.open || !canEdit(editing) || (action !== 'save' && role !== 'admin')) return
  const remove = action === 'delete'
  const existing = !!editing
  const payload = { id: editing?.id || '', version: editing?.version || 0 }
  let result = '已保存草稿'
  if (remove) {
    if (!editing || !await ask('删除', '将永久删除这条记录及未保存修改，无法撤销。', true)) return
    result = '已删除记录'
  } else {
    const values = readValues()
    if (!values) return
    const published = action === 'toggle' ? !editing?.published : !!editing?.published
    if (published) {
      if (!await ask(editing?.published ? '更新发布' : '发布', mappingText())) return
      result = '已发布'
    } else if (editing?.published) {
      if (!await ask('撤回发布', '将保存当前修改为草稿，记录不再公开。')) return
      result = '已撤回发布'
    }
    Object.assign(payload, { published, values })
  }
  await run(async () => {
    await api('records/' + model.key, remove ? 'DELETE' : 'POST', payload)
    closeDetail()
    // 写入已确认，刷新失败只能重读，不允许重复新建。
    try {
      return await load(model, result, undefined, !existing)
    } catch (error) {
      throw Object.assign(new Error(result + '，但列表刷新失败。' + error.message), { status: error.status })
    }
  }, '正在提交…')
}

$('login').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    const password = $('password').value
    $('password').value = ''
    await api('login', 'POST', { user: $('username').value.trim(), password })
    return session()
  }, '正在登录…')
}
$('logout').onclick = () => run(async () => {
  await api('logout', 'POST', {})
  showLogin()
  return $('username')
}, '正在退出…')
$('collection').onchange = event => selectModel(event.target.value)
$('refresh').onclick = $('retry').onclick = () => run(() => {
  const selected = models.get($('collection').value)
  return selected ? load(selected) : session()
}, '正在刷新…')
query.oninput = filter.onchange = () => { page = 1; render() }
$('clear').onclick = () => { resetFilters(); render(); query.focus() }
function turn(offset) {
  page += offset
  render()
  $('heading').focus()
  $('heading').scrollIntoView({ block: 'start' })
}
$('prev').onclick = () => turn(-1)
$('next').onclick = () => turn(1)
$('create').onclick = () => openDetail()
$('close').onclick = $('done').onclick = dismiss
detail.oncancel = event => { event.preventDefault(); dismiss() }
form.oninput = event => {
  event.target.setCustomValidity('')
  $('undo').disabled = !dirty()
}
$('undo').onclick = () => {
  for (const { input, initial } of inputs.values()) {
    input.value = initial
    input.setCustomValidity('')
  }
  $('undo').disabled = true
  $('title').focus()
}
$('reload').onclick = async () => {
  if (dirty() && !await ask('重新加载', '将放弃本次修改并读取最新记录。', true)) return
  run(() => load(model, '', editing?.id || ''), '正在读取最新记录…')
}
form.onsubmit = event => { event.preventDefault(); commit('save') }
$('publish').onclick = () => commit('toggle')
$('remove').onclick = () => commit('delete')
window.addEventListener('beforeunload', event => {
  if (dirty()) { event.preventDefault(); event.returnValue = true }
})
window.addEventListener('scroll', () => { $('top').hidden = window.scrollY < 480 }, { passive: true })
$('top').onclick = () => {
  $('heading').focus({ preventScroll: true })
  window.scrollTo(0, 0)
}
run(session, '正在检查登录状态…')
