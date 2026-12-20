import { checkProject } from '../history/changes'
import { projectDocument } from '../repository'
import { snapshot, type Project } from '../studio'

// Designer 导出带缩进的完整 Project；账号 PUT 只计紧凑的 revision 与 document。
export const backupFileLimit = 4 << 20
const requestLimit = 1 << 20
const fields = new Set([
  'id', 'revision', 'updated', 'lastOpen', 'name', 'kind', 'cover', 'goal', 'pages',
  'roles', 'rules', 'data', 'favorite', 'archived', 'version', 'design',
])
export class BackupError extends Error {}

function parse(text: string): unknown {
  // JSON.parse 会折叠同名键。只统计字符串外的冒号，再与解码后的实际字段数核对，
  // 包括转义后相同的键；语法、数字和字符串仍全部交给原生解析器。
  let quoted = false
  let depth = 0
  let keys = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '\\') i++
    else if (c === '"') quoted = !quoted
    else if (!quoted) {
      if (c === ':') keys++
      if (c === '{' || c === '[') depth++
      if (c === '}' || c === ']') depth--
      if (depth > 28) throw new BackupError('备份嵌套过深，超出设计文档限制。')
    }
  }
  let result: unknown
  try {
    result = JSON.parse(text)
  } catch {
    throw new BackupError('JSON 格式错误，请检查文件是否完整。')
  }
  function inspect(value: unknown) {
    if (value === null || (typeof value === 'number' && !Number.isFinite(value)))
      throw new BackupError('备份含空值或无效数字。')
    if (typeof value === 'string' && /[\ud800-\udfff]/u.test(value))
      throw new BackupError('备份含无效的 Unicode 字符。')
    if (Array.isArray(value)) {
      if (value.length > 1000) throw new BackupError('备份中的单个列表超过 1000 项。')
      value.forEach(inspect)
    } else if (typeof value === 'object') {
      for (const [name, child] of Object.entries(value)) {
        if (['__proto__', 'constructor', 'prototype'].includes(name))
          throw new BackupError('备份含不允许的字段。')
        keys--
        inspect(child)
      }
    }
  }
  inspect(result)
  if (keys !== 0) throw new BackupError('备份含重复字段，无法确定要恢复的内容。')
  return result
}

function positive(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function validateBackup(value: unknown): asserts value is Project {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new BackupError('请选择 Studio 导出的完整项目 JSON。')
  if (Object.hasOwn(value, 'summaryOnly')) throw new BackupError('项目摘要不能作为备份，请打开完整项目后导出。')
  if (Object.keys(value).some(key => !fields.has(key)))
    throw new BackupError('备份含未知字段，不支持账号信息、工作区设置或其他格式。')
  const project = value as Project
  if (typeof project.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(project.id) ||
    !positive(project.updated) || !positive(project.lastOpen) ||
    (project.revision !== undefined && !positive(project.revision)))
    throw new BackupError('项目标识、时间或修订号缺失或无效。')
  if (project.design !== undefined && ![1, 2].includes(project.design?.schemaVersion))
    throw new BackupError('不支持此设计文档版本，请选择 schema 1 或 2 的备份。')
  try {
    // 共用历史恢复的蓝图、设计树、引用、素材和页面顺序校验，不信任文件里的项目 ID。
    checkProject(project, project.id)
  } catch {
    throw new BackupError('项目内容未通过校验，请检查蓝图字段、页面顺序、图层引用和素材。')
  }
}

export async function readBackup(file: File): Promise<Project> {
  if (!/\.json$/i.test(file.name)) throw new BackupError('请选择 .json 项目备份。')
  if (!file.size) throw new BackupError('备份是空文件。')
  if (file.size > backupFileLimit) throw new BackupError('备份文件超过 4 MiB，未读取。')
  let bytes: ArrayBuffer
  try {
    bytes = await file.arrayBuffer()
  } catch {
    throw new BackupError('无法读取备份，请检查文件权限后重选。')
  }
  if (bytes.byteLength !== file.size) throw new BackupError('文件读取不完整，请重新选择。')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new BackupError('备份不是有效的 UTF-8 文件。')
  }
  const value = parse(text)
  validateBackup(value)
  return value
}

export function suggestedName(name: string) {
  const suffix = ' · 恢复'
  return Array.from(name.trim()).slice(0, 100 - suffix.length).join('') + suffix
}

function recoveredDocument(source: Project, name: string) {
  return { ...projectDocument(source), name, favorite: false, archived: false, version: '' }
}

// 名称可在校验后继续编辑。大正文只计算一次，输入时只需计量转义后的名称（扣除两端引号）。
export function nameBudget(source: Project) {
  const body = JSON.stringify({ revision: 0, document: recoveredDocument(source, '') })
  return requestLimit - new TextEncoder().encode(body).length
}

export function nameFits(title: string, budget: number) {
  return new TextEncoder().encode(JSON.stringify(title.trim())).length - 2 <= budget
}

export function freshProject(source: Project, name: string, cloud: boolean): Project {
  validateBackup(source)
  const title = name.trim()
  if (!title || Array.from(title).length > 100) throw new BackupError('新项目名称须为 1 至 100 个字符。')
  if (cloud && !nameFits(title, nameBudget(source)))
    throw new BackupError('新项目保存请求超过 1 MiB。请缩短名称或精简原项目后重新导出。')
  const now = Date.now()
  const project = snapshot({
    ...recoveredDocument(source, title), id: crypto.randomUUID(), updated: now, lastOpen: now,
  })
  if (project.id === source.id) throw new BackupError('新项目标识冲突，请重试。')
  return project
}
