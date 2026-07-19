/**
 * Idempotent domain loader used for per-view lazy data loading.
 *
 * The first call runs `load`; concurrent callers share the same in-flight
 * promise; once the domain has loaded successfully later calls resolve
 * immediately. A failed load resets the loader so the next call retries.
 */
export function createEnsureLoader(load: () => Promise<void>) {
  let loaded = false;
  let inflight: Promise<void> | null = null;

  return function ensureLoaded(): Promise<void> {
    if (loaded) return Promise.resolve();
    if (!inflight) {
      inflight = (async () => {
        try {
          await load();
          loaded = true;
        } finally {
          inflight = null;
        }
      })();
    }
    return inflight;
  };
}
