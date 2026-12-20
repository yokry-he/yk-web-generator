import { onBeforeUnmount, shallowRef } from 'vue'

// 仅在手势期间捕获指针。取消和提交都先清理监听，避免释放捕获时再次提交。
export function useAppearanceDrag<T>(commit: (value: T) => void) {
  const draft = shallowRef<T>()
  let cleanup: (() => void) | undefined
  function cancel() {
    cleanup?.()
    cleanup = undefined
    draft.value = undefined
  }
  function start(event: PointerEvent, read: (event: PointerEvent) => T) {
    if (cleanup || event.button !== 0 || event.isPrimary === false) return
    const target = event.currentTarget as HTMLElement
    const id = event.pointerId
    event.preventDefault()
    target.focus({ preventScroll: true })
    target.setPointerCapture(id)
    function move(e: PointerEvent) {
      if (e.pointerId === id) draft.value = read(e)
    }
    function end(e: PointerEvent) {
      if (e.pointerId !== id) return
      const value = read(e)
      cancel()
      commit(value)
    }
    function abort(e: PointerEvent) {
      if (e.pointerId === id) cancel()
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    target.addEventListener('pointermove', move, options)
    target.addEventListener('pointerup', end, options)
    target.addEventListener('pointercancel', abort, options)
    target.addEventListener('lostpointercapture', abort, options)
    target.addEventListener('blur', cancel, options)
    window.addEventListener('blur', cancel, options)
    window.addEventListener('keydown', escape, { ...options, capture: true })
    cleanup = () => {
      listeners.abort()
      if (target.hasPointerCapture(id)) target.releasePointerCapture(id)
    }
    move(event)
  }
  onBeforeUnmount(cancel)
  return { draft, start, cancel }
}
