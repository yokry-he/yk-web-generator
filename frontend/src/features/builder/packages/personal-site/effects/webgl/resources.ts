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
  const geometries = new Set<object>()
  const materials = new Set<object>()
  const textures = new Set<object>()
  const renderTargets = new Set<object>()
  const bitmaps = new Set<object>()
  const controls = new Set<object>()
  const renderers = new Set<object>()
  const observers = new Set<object>()
  const ownedObjects = new Set<object>()
  const animationFrames = new Map<number, (handle: number) => void>()
  const cleanups = new Set<Cleanup>()
  let disposed = false

  const assertActive = () => {
    if (disposed) throw new Error('webgl_resource_tracker_disposed')
  }

  const claim = <T extends object>(resource: T, collection: Set<object>): T => {
    assertActive()
    if (!ownedObjects.has(resource)) {
      ownedObjects.add(resource)
      collection.add(resource)
    }
    return resource
  }

  const ownMaterialTextures = (material: DisposableResource) => {
    const descriptors = Object.getOwnPropertyDescriptors(material)
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (!/map$/i.test(key) || !('value' in descriptor)) continue
      const value: unknown = descriptor.value
      if (typeof value === 'object' && value !== null && typeof (value as DisposableResource).dispose === 'function') {
        claim(value as DisposableResource, textures)
      }
    }
  }

  const tracker: WebGLResourceTracker = {
    ownGeometry(resource) { return claim(resource, geometries) },
    ownMaterial(resource) {
      assertActive()
      const list: readonly DisposableResource[] = Array.isArray(resource)
        ? resource
        : [resource as DisposableResource]
      for (const material of list) {
        claim(material, materials)
        ownMaterialTextures(material)
      }
      return resource
    },
    ownTexture(resource) { return claim(resource, textures) },
    ownRenderTarget(resource) { return claim(resource, renderTargets) },
    ownImageBitmap(resource) { return claim(resource, bitmaps) },
    ownControls(resource) { return claim(resource, controls) },
    ownRenderer(resource) { return claim(resource, renderers) },
    ownObserver(resource) { return claim(resource, observers) },
    ownListener(cleanup) { assertActive(); cleanups.add(cleanup); return cleanup },
    ownAnimationFrame(handle, cancel) { assertActive(); animationFrames.set(handle, cancel); return handle },
    releaseAnimationFrame(handle) { animationFrames.delete(handle) },
    ownCleanup(cleanup) { assertActive(); cleanups.add(cleanup); return cleanup },
    dispose() {
      if (disposed) return
      disposed = true
      const errors: unknown[] = []
      const run = (cleanup: Cleanup) => {
        try { cleanup() } catch (error) { errors.push(error) }
      }
      for (const cleanup of cleanups) run(cleanup)
      for (const [handle, cancel] of animationFrames) run(() => cancel(handle))
      for (const observer of observers) run(() => (observer as DisconnectableResource).disconnect())
      for (const control of controls) run(() => (control as DisposableResource).dispose())
      for (const geometry of geometries) run(() => (geometry as DisposableResource).dispose())
      for (const material of materials) run(() => (material as DisposableResource).dispose())
      for (const texture of textures) run(() => (texture as DisposableResource).dispose())
      for (const target of renderTargets) run(() => (target as DisposableResource).dispose())
      for (const bitmap of bitmaps) run(() => (bitmap as ClosableResource).close())
      for (const renderer of renderers) run(() => (renderer as DisposableResource).dispose())
      throwCleanupErrors(errors)
    },
  }
  return tracker
}
