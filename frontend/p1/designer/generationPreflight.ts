import type { ProposalTask, StudioModel } from './aiProvider'

export const taskLabels: Record<ProposalTask, string> = {
  pages: '新建页面', blocks: '追加区块', writing: '改写文案', redesign: '局部改版',
  flow: '编排交互', blueprint: '规划蓝图', blueprintPages: '蓝图建站',
  theme: '全站换肤', audit: '质量审阅',
}

// 与 studio_ai.go 的正文和 HTTP 包体上限一致。旧服务必须省略 model。
export function requestBody(prompt: string, model?: StudioModel) {
  return JSON.stringify({ prompt, model })
}

const encoder = new TextEncoder()
export function inspectContext(prompt: string, model?: StudioModel) {
  const bytes = encoder.encode(prompt).byteLength
  const bodyBytes = encoder.encode(requestBody(prompt, model)).byteLength
  const issue = !prompt.trim() ? '请先填写有效的创作要求'
    : bytes > 32 * 1024 ? '正文超过 32 KiB，请缩小参考范围'
    : bodyBytes > 64 * 1024 ? '转义后的请求包超过 64 KiB，请精简内容'
    : ''
  // 仅按可见正文粗估，不是分词结果，不把系统提示、估算值计入已知用量。
  let units = 0
  for (const char of prompt) units += char.charCodeAt(0) < 128 ? 1 : 4
  return { bytes, bodyBytes, estimate: Math.ceil(units / 4), issue }
}
