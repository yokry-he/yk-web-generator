import { describe, expect, it } from 'vitest'
import { commandShortcut, nextCommand, searchCommands, type DesignerCommand } from './designerCommands'
import { panelSize, parsePanelWidths } from './useDesignerPanels'

describe('设计器双栏的可用空间', () => {
  it('未设置偏好时沿用原有比例与默认上限', () => {
    expect(panelSize('left', 1440, true).width).toBe(230)
    expect(panelSize('right', 1440, true).width).toBe(278)
    expect(panelSize('left', 2560, true).width).toBe(300)
    expect(panelSize('right', 2560, true).width).toBe(340)
  })
  it('压缩时保留画布和两条分隔条，重新变宽后仍能还原两侧偏好', () => {
    const saved = parsePanelWidths('{"left":400,"right":490}')
    for (const width of [1200, 1201, 1280, 1366, 1440, 1920]) {
      const left = panelSize('left', width, true, saved.left)
      const right = panelSize('right', width, true, saved.right)
      expect(left.min).toBeGreaterThanOrEqual(224)
      expect(right.min).toBeGreaterThanOrEqual(278)
      expect(width - left.max - right.max - 16).toBeGreaterThanOrEqual(640)
      expect(left.width).toBeLessThanOrEqual(left.max)
      expect(right.width).toBeLessThanOrEqual(right.max)
    }
    expect(panelSize('left', 1920, true, saved.left).width).toBe(400)
    expect(panelSize('right', 1920, true, saved.right).width).toBe(490)
    expect(panelSize('right', 1200, false, saved.right).width).toBe(490)
  })
  it('不信任存储中的类型、额外字段与异常数值', () => {
    expect(parsePanelWidths(null)).toEqual({})
    expect(parsePanelWidths('null')).toEqual({})
    expect(parsePanelWidths('{"left":"400","right":320.7,"other":10}')).toEqual({ right: 321 })
    expect(parsePanelWidths('{"left":1e999,"right":-1}')).toEqual({})
    expect(() => parsePanelWidths('{')).toThrow(SyntaxError)
    expect(panelSize('left', 1200, true, 1).width).toBe(224)
    expect(panelSize('right', 1920, true, 99999).width).toBe(520)
  })
})

describe('设计器命令', () => {
  const commands: DesignerCommand[] = [
    { label: '撤销', group: '编辑', shortcut: 'Mod+Z', disabled: true, run() {} },
    { label: '适合宽度', group: '画布', keywords: '缩放 fit', shortcut: 'Shift+1', run() {} },
    { label: '属性面板', group: '面板', run() {} },
  ]
  it('按分组、名称、别名和快捷键组合检索，不改变原顺序', () => {
    expect(searchCommands(commands, '   ')).toEqual(commands)
    expect(searchCommands(commands, '画布  FIT 宽度')).toEqual([commands[1]])
    expect(searchCommands(commands, 'shift+1')).toEqual([commands[1]])
    expect(searchCommands(commands, 'Ctrl+Z')).toEqual([commands[0]])
    expect(searchCommands(commands, '⌘+Z')).toEqual([commands[0]])
    expect(searchCommands(commands, '画布 属性')).toEqual([])
  })
  it('光标循环绕过禁用项，空列表或全部禁用时不激活', () => {
    expect(nextCommand(commands, -1, 1)).toBe(1)
    expect(nextCommand(commands, 1, -1)).toBe(2)
    expect(nextCommand(commands, 2, 1)).toBe(1)
    expect(nextCommand([], -1, 1)).toBe(-1)
    expect(nextCommand([commands[0]], -1, 1)).toBe(-1)
  })
  it('只响应未被占用的 Ctrl/Command + K，输入法和长按不触发', () => {
    const key = (patch: Partial<KeyboardEvent>) => commandShortcut({ key: 'k', ctrlKey: true, ...patch } as KeyboardEvent)
    expect(key({})).toBe(true)
    expect(key({ key: 'K', ctrlKey: false, metaKey: true })).toBe(true)
    for (const patch of [{ key: 's' }, { ctrlKey: false, metaKey: false }, { shiftKey: true }, { altKey: true },
      { repeat: true }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
      expect(key(patch)).toBe(false)
    }
  })
})
