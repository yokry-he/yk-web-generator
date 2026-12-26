import { dataLimit, readData } from './dataset'

const prefix = '/api/public/datasets/'
export function isDatasetFeed(feed: string) {
  return typeof feed === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(feed)
}

class SnapshotError extends Error {}

async function readJson(response: Response) {
  if (!response.ok) throw new SnapshotError('读取失败（HTTP ' + response.status + '），请检查公开接口是否可用')
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? ''))
    throw new SnapshotError('接口需要返回 application/json 格式的对象数组')
  const tooLarge = '接口响应不能超过 256 KB'
  if (Number(response.headers.get('content-length')) > dataLimit) throw new SnapshotError(tooLarge)
  if (!response.body) throw new SnapshotError('接口返回为空')
  // 分块或压缩响应不能只依赖 Content-Length，按解压后实际读取的字节数限制。
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > dataLimit) throw new SnapshotError(tooLarge)
    text += decoder.decode(value, { stream: true })
  }
  return text + decoder.decode()
}

// 只允许部署站公开数据集的单段路径；不解析任意 URL，也不传访客身份。
export async function fetchPublicDataset(path: string, signal: AbortSignal, allowEmpty = false) {
  if (typeof path !== 'string' || !path.startsWith(prefix) || !isDatasetFeed(path.slice(prefix.length)))
    throw new SnapshotError('不允许访问该数据源')
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, 10000)
  let text: string
  try {
    const response = await fetch(path, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      mode: 'same-origin',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: controller.signal,
    })
    text = await readJson(response)
  } catch (error) {
    if (error instanceof SnapshotError) throw error
    throw new SnapshotError(controller.signal.aborted ? '读取已取消或超时' : '无法读取公开接口，请检查网络和响应格式')
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    controller.abort()
  }
  if (!text.trimStart().startsWith('[')) throw new SnapshotError('接口需要返回 JSON 对象数组')
  // 导入需要表头和样例；已绑定的访客组件允许零行，不得拿历史快照冒充最新数据。
  if (allowEmpty && /^\s*\[\s*\]\s*$/.test(text)) return { keys: [], rows: [] }
  return readData(text)
}
