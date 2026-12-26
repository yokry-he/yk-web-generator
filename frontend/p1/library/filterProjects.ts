import type { Project } from '../studio'

export interface ProjectFilter {
  query: string
  kind: string
  order: 'updated' | 'newest' | 'sortName'
  locale: string
  kindLabel: (kind: string) => string
}

/** 搜索同时匹配本地化名称与原始类型，项目数据保留创建时的类型值。 */
export function filterProjects(
  source: readonly Project[],
  { query, kind, order, locale, kindLabel }: ProjectFilter,
): Project[] {
  const needle = query.trim().toLowerCase()
  return source
    .filter(
      (project) =>
        (!kind || project.kind === kind) &&
        (!needle ||
          [project.name, project.kind, kindLabel(project.kind)].some((s) => s.toLowerCase().includes(needle))),
    )
    .sort((a, b) =>
      order === 'sortName'
        ? a.name.localeCompare(b.name, locale)
        : order === 'newest'
          ? b.lastOpen - a.lastOpen
          : b.updated - a.updated,
    )
}
