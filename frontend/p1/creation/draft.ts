import type { Draft } from '../studio'

export const goalLimit = 600
export const briefAccept = '.txt,.md,.markdown'

/** 首页与分步表单共用初始值，需求文本不通过 URL 或路由历史传递。 */
export function newDraft(method: Draft['method'] = 'describe', title = '', goal = '', template = 0): Draft {
  return { title, goal, method, template, kind: 0, plan: null, step: 1 }
}

export async function readBrief(file: File): Promise<string> {
  if (!/\.(txt|md|markdown)$/i.test(file.name) || file.size > 4 * goalLimit + 3) throw new Error('briefError')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).trim()
  if (!text || text.length > goalLimit || text.includes('\0')) throw new Error('briefError')
  return text
}
