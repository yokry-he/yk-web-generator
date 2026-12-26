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

export { commandShortcut, nextCommand } from '../ui/commands'
