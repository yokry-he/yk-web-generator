import { request } from 'node:http'

export class OpsError extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

function local(address) {
  const match = /^127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(address)
  if (!match || Number(match[1]) > 65535) throw new OpsError('访客端口配置无效，仅支持本机回环地址')
  return Number(match[1])
}

// 只读固定健康端点。不使用代理、重定向、浏览器请求头或可配置的 URL。
export function health(address) {
  const port = local(address)
  const start = performance.now()
  return new Promise(resolve => {
    function finish(ok, message, status = null) {
      resolve({ ok, message, status, ms: Math.round(performance.now() - start) })
    }
    const req = request({
      host: '127.0.0.1', port, path: '/healthz', agent: false, signal: AbortSignal.timeout(2000),
    }, res => {
      const chunks = []
      let length = 0
      res.on('error', () => finish(false, '响应中断'))
      res.on('data', chunk => {
        length += chunk.length
        if (length > 4096) {
          finish(false, '健康响应过大', res.statusCode)
          res.destroy()
        } else chunks.push(chunk)
      })
      res.on('end', () => {
        try {
          const ok = res.statusCode === 200 && JSON.parse(Buffer.concat(chunks).toString())?.ok === true
          finish(ok, ok ? '健康' : '健康检查未通过', res.statusCode)
        } catch {
          finish(false, '健康响应格式错误', res.statusCode)
        }
      })
    })
    req.on('error', error => finish(false, error.name === 'AbortError' ? '探测超时' : '连接失败'))
    req.end()
  })
}

export function monitor(snapshot, errorText) {
  const samples = []
  let pending
  async function sample() {
    let state, result
    try {
      state = await snapshot()
      local(state.address)
      if (state.running) {
        result = await health(state.address)
        // 请求可能跨越一次代理切换，禁止把新进程的健康结果记到旧提交上。
        const after = await snapshot()
        if (!after.running || after.address !== state.address || after.revision !== state.revision)
          throw new OpsError('采样期间运行版本变化，请刷新状态')
      } else {
        result = { ok: null, message: state.current ? '未启动' : '未发布' }
      }
    } catch (error) {
      state = null
      result = { ok: false, message: error instanceof OpsError ? error.message : errorText(error) }
    }
    const last = { ...result, at: new Date().toISOString(), commit: state?.current ?? null }
    samples.push(last)
    if (samples.length > 60) samples.shift()
    return { state, last, samples: [...samples] }
  }
  return () => {
    pending ??= sample().finally(() => { pending = null })
    return pending
  }
}

export function proxyConfig(domain, address) {
  local(address)
  const invalid = () => { throw new OpsError('请输入完整 ASCII 域名，不含协议、端口、路径、通配符或 IP', 400) }
  if (typeof domain !== 'string' || domain.length > 253 || !/^[a-zA-Z0-9.-]+$/.test(domain)) invalid()
  const name = domain.toLowerCase()
  const labels = name.split('.')
  if (labels.length < 2 || !/^[a-z]{2,63}$/.test(labels.at(-1)) ||
      ['local', 'localhost', 'internal', 'onion'].includes(labels.at(-1)) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) invalid()
  // Caddy 默认保留 Host。禁止通过公网代理访问本地店员入口。
  return {
    name, address,
    text: name + ' {\n  @staff path /api/staff /api/staff/*\n  respond @staff 403\n  reverse_proxy ' + address + '\n}\n',
  }
}
