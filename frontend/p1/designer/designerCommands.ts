export interface DesignerCommand {
  label: string
  group: '项目' | '编辑' | '画布' | '面板'
  keywords?: string
  shortcut?: string
  disabled?: boolean
  run: () => void
}

export function searchCommands(commands: DesignerCommand[], query: string) {
  const words = query.toLowerCase().trim().replace(/(ctrl|cmd|⌘)\+/g, 'mod+').split(/\s+/)
  return commands.filter(({ label, group, keywords, shortcut }) => {
    const text = [label, group, keywords, shortcut].join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export function nextCommand(commands: DesignerCommand[], current: number, step: 1 | -1) {
  for (let i = 0; i < commands.length; i++) {
    current = (current + step + commands.length) % commands.length
    if (!commands[current].disabled) return current
  }
  return -1
}

export function commandShortcut(event: KeyboardEvent) {
  return !event.defaultPrevented && !event.repeat && !event.isComposing && event.keyCode !== 229 &&
    !event.altKey && !event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'
}
