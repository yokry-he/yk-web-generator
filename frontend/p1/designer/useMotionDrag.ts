import { onBeforeUnmount } from 'vue'

// 轨道与时间尺共用捕获生命周期。坐标换算由调用方在按下时快照，移动期间不读布局。
export function useMotionDrag() {
  let cancel: (() => void) | undefined

  function start(event: PointerEvent, move: (x: number, event: PointerEvent) => void, end: (commit: boolean) => void) {
    if (cancel || event.button !== 0 || event.isPrimary === false) return false
    const host = event.currentTarget as HTMLElement
    const id = event.pointerId
    event.preventDefault()
    host.setPointerCapture(id)
    function update(e: PointerEvent) {
      if (e.pointerId === id) move(e.clientX, e)
    }
    function finish(e: PointerEvent) {
      if (e.pointerId !== id) return
      const commit = e.type === 'pointerup'
      if (commit) update(e)
      release(commit)
    }
    function abort() { release(false) }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      abort()
    }
    function release(commit: boolean) {
      cancel = undefined
      host.removeEventListener('pointermove', update)
      host.removeEventListener('pointerup', finish)
      host.removeEventListener('pointercancel', finish)
      host.removeEventListener('lostpointercapture', finish)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', abort)
      document.removeEventListener('visibilitychange', abort)
      if (host.hasPointerCapture(id)) host.releasePointerCapture(id)
      end(commit)
    }
    cancel = abort
    host.addEventListener('pointermove', update)
    host.addEventListener('pointerup', finish)
    host.addEventListener('pointercancel', finish)
    host.addEventListener('lostpointercapture', finish)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', abort)
    document.addEventListener('visibilitychange', abort)
    return true
  }
  const abort = () => cancel?.()
  onBeforeUnmount(abort)
  return { start, abort }
}
