// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { validateDesign } from '../designer/engine'
import type { DesignNode } from '../designer/model'
import { startDesign } from '../designer/presets'
import { uploadBudget } from '../repository'
import { openProject, persist, projects, snapshot, templates } from '../studio'
import { createShowcase, showcases } from './index'

function flatten(nodes: DesignNode[]): DesignNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)])
}

it('五个案例独立于原模板和示例项目', () => {
  expect(showcases.map((item) => item.label)).toEqual(['品牌官网', '动效作品集', '数据看板', '商品展示', '移动预约'])
  expect(templates.some((item) => item.name === '咖啡店预约')).toBe(true)
  expect(projects.value.some((item) => item.name === 'Mori 咖啡预约')).toBe(true)
})

it.each(showcases)('$label：创建、持久化与重新进入设计器', async (item) => {
  const project = createShowcase(item)
  expect(templates.some((template) => template.cover === project.cover)).toBe(false)
  const doc = project.design
  validateDesign(doc)
  expect(project.pages).toEqual(doc.pages.map((page) => page.name))
  expect(doc.pages).toHaveLength(3)
  expect(doc.schemaVersion).toBe(2)
  expect(uploadBudget(project)).toBeGreaterThan(0)
  const nodes = doc.pages.flatMap((page) => flatten(page.nodes))
  expect(nodes.some((node) => node.kind === 'instance')).toBe(true)
  expect(nodes.some((node) => node.tokenRefs?.length)).toBe(true)
  expect(nodes.some((node) => node.mobile)).toBe(true)
  expect(nodes.some((node) => node.text.includes('{{brand}}'))).toBe(true)

  const duplicate = createShowcase(item)
  expect(duplicate.id).not.toBe(project.id)
  const ids = new Set([...doc.pages, ...nodes].map(({ id }) => id))
  for (const page of duplicate.design.pages) {
    expect([page, ...flatten(page.nodes)].some((node) => ids.has(node.id))).toBe(false)
  }
  const count = projects.value.length
  expect(await persist(project)).toBe(true)
  expect(projects.value).toHaveLength(count + 1)
  const saved = await openProject(project.id)
  if (!saved) throw new Error('项目未写入工作区')
  const reopened = startDesign(snapshot(saved))
  validateDesign(reopened)
  expect(reopened).toEqual(doc)
})

it('案例携带真实的动效、数据组件、选购动作与预约节点', () => {
  const nodes = showcases.map((item) => item.design().pages.flatMap((page) => flatten(page.nodes)))
  expect(nodes[0].some((node) => node.form)).toBe(true)
  expect(nodes[1].map((node) => node.motion?.trigger)).toEqual(expect.arrayContaining(['enter', 'scroll']))
  expect(nodes[2].map((node) => node.widget?.kind)).toEqual(expect.arrayContaining(['chart', 'table']))
  expect(nodes[3].flatMap((node) => node.steps?.map((step) => step.action) ?? []))
    .toEqual(expect.arrayContaining(['show', 'hide', 'scroll']))
  expect(nodes[4].filter((node) => node.kind === 'booking')).toHaveLength(1)
})
