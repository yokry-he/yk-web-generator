export function nextCommand<T extends object>(commands: readonly T[], current: number, step: 1 | -1) {
  for (let i = 0; i < commands.length; i++) {
    current = (current + step + commands.length) % commands.length
    const item = commands[current]
    if (!('disabled' in item) || !item.disabled) return current
  }
  return -1
}

export function commandShortcut(event: KeyboardEvent) {
  return (
    !event.defaultPrevented &&
    !event.repeat &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.altKey &&
    !event.shiftKey &&
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === 'k'
  )
}
