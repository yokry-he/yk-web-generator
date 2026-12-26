import { isDatasetFeed } from '../designer/publicDataset'
import type { PublicSnapshot } from './publicSnapshots'

export interface RuntimeOptions {
  port: number
  feeds: string[]
}

// 示例文件只允许回环端口和本次交付可用的标识，绝不插入项目文案、凭据或任意路径。
export function runtimeExample(snapshots: PublicSnapshot[], options: RuntimeOptions = { port: 8080, feeds: [] }) {
  const { port, feeds } = options
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('本机端口无效')
  const allowed = new Set(snapshots.filter(item => !item.reason).map(item => item.feed))
  if (feeds.some(id => !isDatasetFeed(id) || !allowed.has(id))) throw Error('本地公开快照不可用')
  return 'STUDIO_ADDR=127.0.0.1:' + port + '\nSTUDIO_PUBLIC_DATASETS=' + [...new Set(feeds)].join(',') + '\n'
}
