export const RETRY_DELAYS_MS = [250, 500, 1000, 2000] as const

export interface AutosaveScheduler {
  schedule(operation: () => Promise<void>): void
  cancel(): void
}

/** One-shot debounce that always contains rejected promises. */
export function createAutosaveScheduler(delayMs: number): AutosaveScheduler {
  if (!Number.isSafeInteger(delayMs) || delayMs < 0) throw new Error('Autosave debounce must be a non-negative safe integer')
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    schedule(operation) {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        void operation().catch(() => {})
      }, delayMs)
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    },
  }
}
