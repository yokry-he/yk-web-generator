import type { EffectControllerFactory } from '../types'
import { createWebGLEffectFactory, installShaderDiagnostics } from './controller'
import type { DisposableResource, WebGLResourceTracker } from './resources'

const ORBIT_COLORS = [0x6e8fff, 0xff8b68, 0x5bd2a5] as const

export function ownOrbitMaterials<T extends DisposableResource>(
  resources: WebGLResourceTracker,
  create: (color: number) => T,
): T[] {
  return ORBIT_COLORS.map((color) => resources.ownMaterial(create(color)))
}

export async function loadEffect(): Promise<EffectControllerFactory> {
  const THREE = await import('three')
  return createWebGLEffectFactory(({ canvas, resources, size }) => {
    const renderer = resources.ownRenderer(new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }))
    const diagnostics = installShaderDiagnostics(renderer)
    renderer.setPixelRatio(size.dpr)
    renderer.setSize(size.width, size.height, false)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(42, size.width / size.height, 0.1, 100)
    camera.position.z = 7
    const group = new THREE.Group()
    const geometry = resources.ownGeometry(new THREE.BoxGeometry(1.15, 0.75, 0.08))
    const materials = ownOrbitMaterials(resources, (color) =>
      new THREE.MeshBasicMaterial({ color, wireframe: true }))
    for (let index = 0; index < 6; index += 1) {
      const angle = (index / 6) * Math.PI * 2
      const card = new THREE.Mesh(geometry, materials[index % materials.length]!)
      card.position.set(Math.cos(angle) * 2.5, Math.sin(angle) * 1.45, Math.sin(angle) * 0.5)
      card.rotation.z = angle + Math.PI / 2
      group.add(card)
    }
    scene.add(group)
    diagnostics.compile(scene, camera)
    return {
      render(timestamp) {
        group.rotation.y = timestamp * 0.00018
        renderer.render(scene, camera)
        diagnostics.assertHealthy()
      },
      resize(next) {
        camera.aspect = next.width / next.height
        camera.updateProjectionMatrix()
        renderer.setPixelRatio(next.dpr)
        renderer.setSize(next.width, next.height, false)
      },
    }
  }, { performanceTier: 3 })
}
