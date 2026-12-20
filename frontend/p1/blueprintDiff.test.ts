// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import BlueprintReview from './BlueprintReview.vue'
import { blueprintDiff } from './blueprintDiff'
import type { Project } from './studio'

function project(fields: Partial<Project> = {}): Project {
  return {
    id: 'cafe',
    name: '预约',
    kind: '业务应用',
    cover: 'cafe',
    goal: '在线预约',
    pages: ['首页', '预约日历', '预约管理'],
    roles: ['顾客', '店员'],
    data: ['时段', '预约记录'],
    rules: '不得超出容量。',
    favorite: false,
    archived: false,
    lastOpen: 0,
    updated: 0,
    version: '',
    ...fields,
  }
}

describe('蓝图变更比较', () => {
  it('忽略项目元信息和标签空项、重复项及角色和数据的排列差异', () => {
    const after = project({
      name: '另一个名称',
      updated: 3,
      favorite: true,
      version: 'v1',
      roles: ['店员', ' 顾客', '顾客', ''],
      data: ['预约记录', '时段'],
    })
    expect(blueprintDiff(project(), after)).toBeNull()
  })

  it('按字段列出原文、现文和增删，不把名称变化猜成重命名，不修改输入', () => {
    const before = project()
    const after = project({
      goal: '支持取消预约',
      pages: ['首页', '我的预约', '预约管理'],
      roles: ['店员', '会员'],
      data: ['时段', '取消记录'],
      rules: '取消后释放名额。',
    })
    const snapshot = structuredClone([before, after])
    const diff = blueprintDiff(before, after)!
    expect(diff.changes).toEqual([
      { field: 'goal', before: before.goal, after: after.goal },
      { field: 'pages', removed: ['预约日历'], added: ['我的预约'] },
      { field: 'roles', removed: ['顾客'], added: ['会员'] },
      { field: 'data', removed: ['预约记录'], added: ['取消记录'] },
      { field: 'rules', before: before.rules, after: after.rules },
    ])
    expect(diff.reviewPages).toEqual(after.pages)
    expect(diff.scenarios.join('')).toContain('新旧规则')
    expect([before, after]).toEqual(snapshot)
  })

  it('仅新增页面时只建议复核新增项，保持录入顺序', () => {
    const before = project()
    const after = project({ pages: ['门店', ...before.pages, '帮助', '门店'] })
    const diff = blueprintDiff(before, after)!
    expect(diff.reviewPages).toEqual(['门店', '帮助'])
    expect(diff.changes).toEqual([{ field: 'pages', added: ['门店', '帮助'], removed: [] }])
  })

  it('页面顺序改变时不误报为增删，插入新页面也不会掩盖原页面调序', () => {
    const reordered = project({ pages: ['预约日历', '首页', '预约管理'] })
    expect(blueprintDiff(project(), reordered)?.changes).toEqual([
      {
        field: 'pages',
        added: [],
        removed: [],
        order: { before: project().pages, after: reordered.pages },
      },
    ])
    const after = project({ pages: ['预约日历', '门店', '首页', '预约管理'] })
    expect(blueprintDiff(project(), after)?.changes).toEqual([
      {
        field: 'pages',
        added: ['门店'],
        removed: [],
        order: { before: project().pages, after: after.pages },
      },
    ])
  })

  it('规则新增、修改、清空时只列当前页面，不凭规则文本猜测适用页面', () => {
    const empty = project({ rules: '' })
    const edited = project({ rules: '首页展示当天时段。' })
    expect(blueprintDiff(empty, edited)?.reviewPages).toEqual(edited.pages)
    expect(blueprintDiff(project(), edited)?.reviewPages).toEqual(edited.pages)
    const removed = blueprintDiff(edited, empty)!
    expect(removed.changes).toEqual([{ field: 'rules', before: edited.rules, after: '' }])
    expect(removed.scenarios.join('')).toContain('原规则')
  })

  it('允许编辑过程暂时清空全部页面，不凭空补页面', () => {
    const diff = blueprintDiff(project(), project({ pages: [] }))!
    expect(diff.reviewPages).toEqual([])
    expect(diff.scenarios.join('')).toContain('入口')
  })
})

describe('蓝图复核区', () => {
  it('草稿原地修改后刷新，清空时保留移除记录，恢复原值后隐藏', async () => {
    const after = reactive(project())
    const wrapper = mount(BlueprintReview, { props: { before: project(), after } })
    after.pages.splice(0)
    after.goal = ''
    await nextTick()
    expect(wrapper.text()).toContain('当前没有页面')
    expect(wrapper.text()).toContain('在线预约')
    expect(wrapper.text()).toContain('移除')
    expect(wrapper.text()).not.toContain('规则适用')
    after.pages.push(...project().pages)
    after.goal = project().goal
    await nextTick()
    expect(wrapper.find('section').exists()).toBe(false)
    wrapper.unmount()
  })

  it('仅在发生变化时显示，建议不冒充结果，按钮只通知父级撤销', async () => {
    const before = project()
    const wrapper = mount(BlueprintReview, { props: { before, after: project() } })
    expect(wrapper.find('section').exists()).toBe(false)
    const after = project({ rules: '允许取消预约。' })
    await wrapper.setProps({ after })
    expect(wrapper.text()).toContain(before.rules)
    expect(wrapper.text()).toContain(after.rules)
    expect(wrapper.text()).not.toContain('项目目标')
    expect(wrapper.text()).toContain('建议')
    expect(wrapper.text()).toContain('非测试结果')
    expect(wrapper.get('button').text()).toContain('撤销本次修改')
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('reset')).toEqual([[]])
    expect(after.rules).toBe('允许取消预约。')
    await wrapper.setProps({ after: before })
    expect(wrapper.find('section').exists()).toBe(false)
    wrapper.unmount()
  })
})
