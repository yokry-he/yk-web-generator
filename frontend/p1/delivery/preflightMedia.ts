import { mergeMedia } from '../designer/assets'
import { assetUrl } from '../designer/canvasStyle'
import { mediaUsage } from '../designer/media'
import { componentTitle } from '../designer/reusableCatalog'
import { shortLabel, type DeliveryPlan, type Finding } from './preflight'

// 只读工作台同源内置图和计划中的上传数据，不跟随按钮链接，也不把项目内容发给服务。
function loadImage(url: string, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    const image = new Image()
    const cancel = () => finish(false)
    const timer = setTimeout(cancel, 5000)
    function finish(ok: boolean) {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      image.onload = image.onerror = null
      image.removeAttribute('src')
      resolve(ok)
    }
    signal.addEventListener('abort', cancel, { once: true })
    image.onload = () => finish(!!image.naturalWidth)
    image.onerror = cancel
    image.src = url
  })
}

export async function preflightMedia(plan: DeliveryPlan, builtins: Record<string, string>, signal: AbortSignal) {
  const { design } = plan.site
  const assets = mergeMedia(builtins, design.media)
  const queue = [...mediaUsage(design, node => shortLabel(componentTitle(node)))]
  const findings: (Finding | undefined)[] = []
  let cursor = 0
  // 同一素材只读一次。限制同时解码的图片数，按首次引用顺序写回，避免慢图阻塞整个队列。
  async function inspect() {
    while (!signal.aborted && cursor < queue.length) {
      const index = cursor++
      const [key, uses] = queue[index]
      const url = assetUrl(assets, key)
      if (url && await loadImage(url, signal)) continue
      const first = uses[0]
      findings[index] = {
        level: url ? '核对' : '修复', category: '资源',
        title: url ? '图片读取失败或超时' : '图片尚未就绪',
        location: first.path + ' · ' + first.label + (uses.length > 1 ? ' 等 ' + uses.length + ' 处' : ''),
        advice: '请稍后复检。若仍无法显示，请返回设计器替换素材。',
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, inspect))
  return signal.aborted ? [] : findings.filter((finding): finding is Finding => !!finding)
}
