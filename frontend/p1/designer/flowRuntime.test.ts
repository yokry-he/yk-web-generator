import { describe, expect, it, vi } from 'vitest'
import { runFlow } from './flowRuntime'
import { interactions } from './interaction'
import type { DesignNode, FlowStep } from './model'

const visible = { sectionId: 'panel', state: 'visible' } as const
const hidden = { sectionId: 'panel', state: 'hidden' } as const
const notice: FlowStep = { action: 'notice', target: '已处理' }
const button: DesignNode = { id: 'b', kind: 'button', text: '详情', style: {}, children: [] }

function runtime() {
  let expanded = false
  return {
    section: (id: string) => (id === 'panel' ? { expanded, visible: expanded } : undefined),
    setExpanded: vi.fn((_id: string, value: boolean) => {
      expanded = value
    }),
    scroll: vi.fn(),
    navigate: vi.fn(),
    notice: vi.fn(),
  }
}

describe('预览流程', () => {
  it('仅按钮点击和表单成功绑定流程，空数组兼容旧开关和链接，冲突配置不执行', () => {
    const steps = [notice]
    const item = { ...button, href: '#', steps }
    expect(interactions(item, { hover: 'lift' })).toEqual([
      { trigger: 'hover', action: 'effect', effect: 'lift' },
      { trigger: 'click', action: 'flow', steps },
    ])
    expect(interactions({ ...item, kind: 'form' }, {})).toEqual([{ trigger: 'success', action: 'flow', steps }])
    expect(interactions({ ...item, kind: 'section' }, {})).toEqual([])
    expect(interactions({ ...item, href: 'https://example.org' }, {})).toEqual([])
    expect(interactions({ ...item, toggleTarget: 'panel' }, {})).toEqual([])
    expect(interactions({ ...item, steps: [], href: '#next' }, {})).toEqual([
      { trigger: 'click', action: 'navigate', pageId: 'next' },
    ])
    expect(interactions({ ...item, steps: [], toggleTarget: 'panel' }, {})).toEqual([
      { trigger: 'click', action: 'toggle', sectionId: 'panel' },
    ])
  })

  it('逐步读取状态，未命中的跳转继续，命中后终止', () => {
    const api = runtime()
    runFlow(
      [
        { action: 'navigate', target: 'skip', condition: visible },
        { action: 'show', target: 'panel', condition: hidden },
        { action: 'scroll', target: 'panel', condition: visible },
        { action: 'toggle', target: 'panel', condition: visible },
        { action: 'hide', target: 'panel' },
        { ...notice, condition: hidden },
        { action: 'navigate', target: 'next', condition: hidden },
        { action: 'show', target: 'panel' },
      ],
      api,
    )
    expect(api.setExpanded.mock.calls).toEqual([
      ['panel', true],
      ['panel', false],
    ])
    expect(api.scroll.mock.calls).toEqual([['panel']])
    expect(api.notice.mock.calls).toEqual([['已处理']])
    expect(api.navigate.mock.calls).toEqual([['next']])
  })

  it('无效条件、丢失目标、隐藏定位和未知动作不产生副作用，后续有效动作仍执行', () => {
    const api = runtime()
    runFlow(
      [
        { action: 'navigate', target: 'next', condition: { sectionId: 'missing', state: 'hidden' } },
        { ...notice, condition: { sectionId: 'panel', state: 'other' } },
        { ...notice, condition: null },
        { action: 'show', target: 'missing' },
        { action: 'scroll', target: 'panel' },
        { action: 'open', target: 'panel' },
        { action: 'navigate', target: '' },
        notice,
      ] as FlowStep[],
      api,
    )
    expect(api.navigate).not.toHaveBeenCalled()
    expect(api.scroll).not.toHaveBeenCalled()
    expect(api.setExpanded).not.toHaveBeenCalled()
    expect(api.notice.mock.calls).toEqual([['已处理']])
  })

  it('拒绝超长流程，提示按 Unicode 码点计长，不解析文本', () => {
    const api = runtime()
    runFlow(Array(9).fill(notice), api)
    expect(api.notice).not.toHaveBeenCalled()
    const full = '𠮷'.repeat(120)
    runFlow(
      ['　 \n', '', full, full + '字', '<b>字</b>'].map((target) => ({ ...notice, target })),
      api,
    )
    expect(api.notice.mock.calls).toEqual([[full], ['<b>字</b>']])
  })
})
