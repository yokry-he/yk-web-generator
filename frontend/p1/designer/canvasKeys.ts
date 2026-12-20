const blockers = [
  '[data-canvas-key-scope]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '.transform-preview',
  '.layer-moving',
].join(',')

// 右键菜单可保留画布焦点；弹层关闭后也可能只在外层 v-show 隐藏，不能仅判断是否挂载。
function visibleBlocker(el: Element) {
  if (el.closest('[hidden],[inert],[aria-hidden="true"]')) return false
  for (let current: Element | null = el; current; current = current.parentElement) {
    const { display, visibility } = getComputedStyle(current)
    if (display === 'none' || visibility === 'hidden' || visibility === 'collapse') return false
  }
  return true
}

export function canvasKeysBlocked(doc: Document, allowed?: Element | null) {
  return Array.from(doc.querySelectorAll(blockers)).some((el) => el !== allowed && visibleBlocker(el))
}
