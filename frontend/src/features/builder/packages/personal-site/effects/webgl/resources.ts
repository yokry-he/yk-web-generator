export interface DisposableResource { dispose(): void }
export interface ClosableResource { close(): void }
export interface DisconnectableResource { disconnect(): void }

export interface WebGLResourceTracker {
  ownGeometry<T extends DisposableResource>(resource: T): T
  ownMaterial<T extends DisposableResource>(resource: T): T
  ownMaterial<T extends DisposableResource>(resource: T[]): T[]
  ownMaterial<T extends DisposableResource>(resource: readonly T[]): readonly T[]
  ownTexture<T extends DisposableResource>(resource: T): T
  ownRenderTarget<T extends DisposableResource>(resource: T): T
  ownImageBitmap<T extends ClosableResource>(resource: T): T
  ownControls<T extends DisposableResource>(resource: T): T
  ownRenderer<T extends DisposableResource>(resource: T): T
  ownObserver<T extends DisconnectableResource>(resource: T): T
  ownListener(cleanup: () => void): () => void
  ownAnimationFrame(handle: number, cancel: (handle: number) => void): number
  releaseAnimationFrame(handle: number): void
  ownCleanup(cleanup: () => void): () => void
  dispose(): void
}

type Cleanup = () => void

function throwCleanupErrors(errors: unknown[]): void {
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'Multiple WebGL resources failed to dispose')
}

export function createWebGLResourceTracker(): WebGLResourceTracker {
  const geometries = new Set<DisposableResource>()
  const materials = new Set<DisposableResource>()
  const textures = new Set<DisposableResource>()
  const renderTargets = new Set<DisposableResource>()
  const bitmaps = new Set<ClosableResource>()
  const controls = new Set<DisposableResource>()
  const renderers = new Set<DisposableResource>()
  const observers = new Set<DisconnectableResource>()
  const animationFrames = new Map<number, (handle: number) => void>()
  const cleanups = new Set<Cleanup>()
  let disposed = false

  const ownMaterialTextures = (material: DisposableResource) => {
    const descriptors = Object.getOwnPropertyDescriptors(material)
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (!/map$/i.test(key) || !('value' in descriptor)) continue
      const value: unknown = descriptor.value
      if (typeof value === 'object' && value !== null && typeof (value as DisposableResource).dispose === 'function') {
        textures.add(value as DisposableResource)
      }
    }
  }

  const tracker: WebGLResourceTracker = {
    ownGeometry(resource) { geometries.add(resource); return resource },
    ownMaterial(resource) {
      const list: readonly DisposableResource[] = Array.isArray(resource)
        ? resource
        : [resource as DisposableResource]
      for (const material of list) {
        materials.add(material)
        ownMaterialTextures(material)
      }
      return resource
    },
    ownTexture(resource) { textures.add(resource); return resource },
    ownRenderTarget(resource) { renderTargets.add(resource); return resource },
    ownImageBitmap(resource) { bitmaps.add(resource); return resource },
    ownControls(resource) { controls.add(resource); return resource },
    ownRenderer(resource) { renderers.add(resource); return resource },
    ownObserver(resource) { observers.add(resource); return resource },
    ownListener(cleanup) { cleanups.add(cleanup); return cleanup },
    ownAnimationFrame(handle, cancel) { animationFrames.set(handle, cancel); return handle },
    releaseAnimationFrame(handle) { animationFrames.delete(handle) },
    ownCleanup(cleanup) { cleanups.add(cleanup); return cleanup },
    dispose() {
      if (disposed) return
      disposed = true
      const errors: unknown[] = []
      const run = (cleanup: Cleanup) => {
        try { cleanup() } catch (error) { errors.push(error) }
      }
      for (const cleanup of cleanups) run(cleanup)
      for (const [handle, cancel] of animationFrames) run(() => cancel(handle))
      for (const observer of observers) run(() => observer.disconnect())
      for (const control of controls) run(() => control.dispose())
      for (const geometry of geometries) run(() => geometry.dispose())
      for (const material of materials) run(() => material.dispose())
      for (const texture of textures) run(() => texture.dispose())
      for (const target of renderTargets) run(() => target.dispose())
      for (const bitmap of bitmaps) run(() => bitmap.close())
      for (const renderer of renderers) run(() => renderer.dispose())
      throwCleanupErrors(errors)
    },
  }
  return tracker
}
