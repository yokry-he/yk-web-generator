import { describe, expect, it } from 'vitest'
import type { Project } from '../studio'
import { filterProjects, type ProjectFilter } from './filterProjects'

const common: Omit<Project, 'id' | 'name' | 'kind' | 'updated' | 'lastOpen'> = {
  goal: '',
  pages: [],
  roles: [],
  rules: '',
  data: [],
  cover: 'custom',
  version: '',
  archived: false,
  favorite: false,
}
const projects: Project[] = [
  { ...common, id: '1', name: 'Pulse', kind: '数据看板', updated: 9, lastOpen: 1 },
  { ...common, id: '2', name: 'Mori', kind: '业务应用', updated: 2, lastOpen: 6 },
  { ...common, id: '3', name: 'Atlas', kind: '业务应用', updated: 5, lastOpen: 2 },
]
const options: ProjectFilter = {
  query: '',
  order: 'updated',
  kind: '',
  locale: 'en',
  kindLabel: (kind) => (kind === '数据看板' ? 'Dashboard' : 'Business'),
}

describe('项目检索', () => {
  it('按名称及类型检索，支持本地化类型和大小写不敏感的匹配', () => {
    for (const query of [' puLSe ', ' DASHboard ', '看板']) {
      expect(filterProjects(projects, { ...options, query })).toEqual([projects[0]])
    }
    expect(filterProjects(projects, { ...options, query: 'Pulse', kind: '业务应用' })).toEqual([])
  })

  it('保留原列表顺序，组合项目类型筛选与三种排序', () => {
    const source = Object.freeze([...projects])
    const sorted = (order: ProjectFilter['order']) =>
      filterProjects(source, { ...options, order, query: '  ' }).map((item) => item.id)
    expect(sorted('updated')).toEqual(['1', '3', '2'])
    expect(sorted('newest')).toEqual(['2', '3', '1'])
    expect(sorted('sortName')).toEqual(['3', '2', '1'])
    expect(filterProjects(source, { ...options, kind: '业务应用' })).toEqual([projects[2], projects[1]])
    expect(filterProjects([], options)).toEqual([])
  })
})
