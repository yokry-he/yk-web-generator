import { validateDesign } from '../designer/engine'
import { maxMediaCount, maxMediaLength, mediaLength } from '../designer/media'
import type { MediaItem } from '../designer/model'
import { startDesign } from '../designer/presets'
import { ProjectError, projectDocument, uploadBudget } from '../repository'
import { marks, snapshot, type Project } from '../studio'

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

// 历史来自独立缓存或远端，不信任其中的正文、项目归属及页面顺序。
export function checkProject(project: Project, id: string) {
  if (
    !project || project.id !== id || project.summaryOnly ||
    typeof project.name !== 'string' || !project.name.trim() || [...project.name].length > 100 ||
    typeof project.kind !== 'string' || !project.kind.trim() ||
    typeof project.cover !== 'string' || !Object.hasOwn(marks, project.cover) ||
    typeof project.favorite !== 'boolean' || typeof project.archived !== 'boolean' ||
    typeof project.goal !== 'string' || typeof project.rules !== 'string' || typeof project.version !== 'string' ||
    !strings(project.data) || !strings(project.roles) || !strings(project.pages) ||
    !project.pages.length || project.pages.length > 40
  ) throw new ProjectError('invalidProject')
  const names = project.pages.map((name) => name.trim())
  if (names.includes('') || new Set(names).size !== names.length) throw new ProjectError('invalidProject')
  if (project.design === undefined) return
  try {
    validateDesign(project.design)
  } catch {
    throw new ProjectError('invalidProject')
  }
  const pages = project.design.pages
  if (pages.length !== names.length || pages.some((page, i) => page.name !== project.pages[i]))
    throw new ProjectError('invalidProject')
}

function editableCopy(current: Project) {
  checkProject(current, current.id)
  if (current.archived) throw new ProjectError('denied')
  return { ...current, updated: Date.now() }
}

export function restoreDraft(current: Project, historical: Project): Project {
  checkProject(historical, current.id)
  // 只恢复创作内容；保留当前修订作为乐观锁，避免旧的归档、收藏状态一起回退。
  return snapshot({
    ...editableCopy(current),
    ...projectDocument(historical),
    favorite: current.favorite,
    archived: current.archived,
  })
}

export function mediaChoices(current: Project, source: Project) {
  const seen = new Set(current.design?.media?.map((item) => item.src))
  return (source.design?.media ?? []).map((item) => {
    const duplicate = seen.has(item.src)
    seen.add(item.src)
    return { item, duplicate }
  })
}

export function mediaBudget(current: Project, cloud: boolean) {
  const items = current.design?.media ?? []
  const remaining = maxMediaLength - mediaLength(items)
  return {
    count: maxMediaCount - items.length,
    length: cloud ? Math.min(remaining, uploadBudget(current)) : remaining,
  }
}

export function copyMedia(current: Project, source: Project, ids: string[], cloud: boolean): Project {
  if (current.id === source.id || source.archived) throw new ProjectError('denied')
  checkProject(source, source.id)
  const next = editableCopy(current)
  const selected = mediaChoices(current, source).filter(({ item, duplicate }) => !duplicate && ids.includes(item.id))
  if (!ids.length || selected.length !== ids.length) throw new ProjectError('invalidProject')
  next.design ??= startDesign(next)
  const budget = mediaBudget(next, cloud)
  const items = next.design.media ?? []
  const copies: MediaItem[] = selected.map(({ item }) => ({
    id: 'upload-' + crypto.randomUUID(), name: item.name, src: item.src, favorite: false,
  }))
  if (copies.length > budget.count || mediaLength(copies) > budget.length) throw new ProjectError('tooLarge')
  next.design = { ...next.design, media: [...copies, ...items] }
  checkProject(next, current.id)
  return snapshot(next)
}
