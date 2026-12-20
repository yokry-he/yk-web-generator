import render from './view.js'

const { ref, computed, onMounted } = Vue
const actionName = { deploy: '发布', rollback: '回退', push: '推送' }
const short = commit => commit?.slice(0, 12) ?? '无'
const date = value => new Date(value).toLocaleString('zh-CN', { hour12: false })
const clock = value => new Date(value).toLocaleTimeString('zh-CN', { hour12: false })
const tone = item => item.ok === true ? 'success' : item.ok === false ? 'error' : 'default'
const describe = item => [clock(item.at), item.message, item.status && 'HTTP ' + item.status,
  item.ms != null && item.ms + ' ms', short(item.commit)].filter(Boolean).join(' · ')

function setup() {
  const code = ref(''), sessionReady = ref(false), error = ref(''), notice = ref('')
  const working = ref(false), refreshing = ref(false), offline = ref(false)
  const data = ref(null), plan = ref(null), branch = ref(null)
  const domain = ref(''), config = ref(null)
  const state = computed(() => data.value?.state)
  const last = computed(() => data.value?.last)
  const busy = computed(() => working.value || data.value?.busy || offline.value)
  const results = computed(() => data.value?.samples.filter(item => item.ok !== null) ?? [])
  const success = computed(() => results.value.filter(item => item.ok).length)
  const releases = computed(() => {
    if (!state.value) return []
    const published = new Set(state.value.history.map(item => item.commit))
    return state.value.releases.slice().reverse().map(item => ({ ...item, published: published.has(item.commit) }))
  })
  const remoteState = computed(() => {
    const result = branch.value
    if (!result.remote) return '未找到同名远端分支'
    if (result.head === result.remote) return '提交一致'
    if (result.diverged) return '无法验证快进，请在本地检查分支历史'
    if (result.protocol !== 'ssh') return '本地领先，HTTPS 仅支持公开读取'
    return result.canPush ? '本地领先，可快进推送' : '本地领先，当前仅授权读取'
  })

  let session, timer
  async function api(path, body = {}) {
    const response = await fetch('/api/' + path, {
      method: 'POST', body: JSON.stringify(body), redirect: 'error', credentials: 'omit',
      signal: AbortSignal.timeout(path === 'confirm' ? 100_000 : 30_000),
      headers: {
        'Content-Type': 'application/json',
        ...(session && { 'X-Studio-Session': session.id, 'X-Studio-CSRF': session.csrf }),
      },
    }).catch(() => { throw new Error('控制台连接中断或超时，请核实操作结果后再继续') })
    const result = await response.json()
    if (!response.ok) {
      if (response.status === 401) {
        clearInterval(timer)
        session = data.value = plan.value = branch.value = config.value = null
        sessionReady.value = false
        code.value = ''
      }
      throw new Error(result.error)
    }
    return result
  }

  async function refresh(manual = true) {
    if (refreshing.value || !session || (!manual && working.value)) return
    refreshing.value = true
    try {
      data.value = await api(manual ? 'refresh' : 'status')
      if (offline.value || manual) error.value = ''
      offline.value = false
      if (config.value?.address !== state.value?.address) config.value = null
    } catch (err) {
      offline.value = true
      error.value = err.message
    } finally {
      refreshing.value = false
    }
  }

  async function pair() {
    error.value = notice.value = code.value = ''
    try {
      const ticket = await api('pair')
      code.value = ticket.code
      for (;;) {
        await new Promise(resolve => setTimeout(resolve, 1000))
        const result = await api('session', { ticket: ticket.id })
        if (result.waiting) continue
        session = result
        break
      }
      sessionReady.value = true
      code.value = ''
      await refresh()
      if (session) timer = setInterval(() => refresh(false), 5000)
    } catch (err) {
      error.value = err.message
      code.value = ''
    }
  }
  onMounted(pair)

  async function run(work) {
    if (working.value) return
    error.value = notice.value = ''
    working.value = true
    try {
      await work()
    } catch (err) {
      error.value = err.message
    } finally {
      working.value = false
    }
  }

  function prepare(action, commit) {
    return run(async () => {
      const body = action === 'push'
        ? { action, head: branch.value.head, remote: branch.value.remote, branch: branch.value.branch }
        : { action, commit, revision: state.value.revision }
      plan.value = await api('prepare', body)
    })
  }

  function confirm() {
    const { ticket, action } = plan.value
    plan.value = null
    return run(async () => {
      if (action === 'push') {
        branch.value = null
        branch.value = await api('confirm', { ticket })
        notice.value = '已推送，并核对远端同名分支提交一致'
      } else {
        try {
          const result = await api('confirm', { ticket })
          notice.value = actionName[action] + '到 ' + short(result.state.current) +
            (result.state.running ? '，健康检查通过' : '，服务仍处于停服状态')
        } finally {
          await refresh()
        }
      }
    })
  }

  function inspect() {
    return run(async () => {
      branch.value = null
      branch.value = await api('github')
    })
  }
  function validate() {
    return run(async () => {
      config.value = null
      config.value = await api('domain', { domain: domain.value })
    })
  }
  function download() {
    const link = document.createElement('a')
    link.download = 'Caddyfile'
    // Chromium 会给 text/plain 自动追加 .txt，保留 Caddy 的默认文件名。
    link.href = URL.createObjectURL(new Blob([config.value.text], { type: 'application/octet-stream' }))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  function backToTop(event) {
    event.stopImmediatePropagation()
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    document.querySelector('.title')?.focus({ preventScroll: true })
  }
  return {
    code, sessionReady, error, notice, working, refreshing, offline, data, state, plan, last, branch,
    busy, results, success, releases, remoteState, domain, config, domainProps: { 'aria-label': '站点域名' },
    pair, refresh, prepare, confirm, inspect, validate, download, backToTop, actionName, short, date, tone, describe,
  }
}

Vue.createApp({ setup, render }).use(naive.default ?? naive).mount('#app')
