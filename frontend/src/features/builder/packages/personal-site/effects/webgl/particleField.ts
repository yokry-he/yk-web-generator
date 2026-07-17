import type { EffectControllerFactory } from '../types'
import { createWebGLEffectFactory, installShaderDiagnostics } from './controller'

export const PARTICLE_CAPACITY = 520

export function applyParticleBudget(
  geometry: { setDrawRange(start: number, count: number): void },
  particleCount: number,
): void {
  const count = Number.isFinite(particleCount)
    ? Math.min(PARTICLE_CAPACITY, Math.max(0, Math.floor(particleCount)))
    : 0
  geometry.setDrawRange(0, count)
}

export async function loadEffect(): Promise<EffectControllerFactory> {
  const THREE = await import('three')
  return createWebGLEffectFactory(({ canvas, resources, size }) => {
    const renderer = resources.ownRenderer(new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false }))
    const diagnostics = installShaderDiagnostics(renderer)
    renderer.setPixelRatio(size.dpr)
    renderer.setSize(size.width, size.height, false)
    renderer.setClearAlpha(0)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, size.width / size.height, 0.1, 100)
    camera.position.z = 8
    const geometry = resources.ownGeometry(new THREE.BufferGeometry())
    const positions = new Float32Array(PARTICLE_CAPACITY * 3)
    for (let index = 0; index < PARTICLE_CAPACITY; index += 1) {
      const offset = index * 3
      positions[offset] = ((index * 37) % 101) / 10 - 5
      positions[offset + 1] = ((index * 53) % 83) / 10 - 4
      positions[offset + 2] = ((index * 29) % 61) / 10 - 3
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    applyParticleBudget(geometry, size.particleCount)
    const material = resources.ownMaterial(new THREE.PointsMaterial({ color: 0x79a7ff, size: 0.035, transparent: true, opacity: 0.78 }))
    const particles = new THREE.Points(geometry, material)
    scene.add(particles)
    diagnostics.compile(scene, camera)
    return {
      render(timestamp) {
        particles.rotation.y = timestamp * 0.000035
        particles.rotation.x = Math.sin(timestamp * 0.00012) * 0.08
        renderer.render(scene, camera)
        diagnostics.assertHealthy()
      },
      resize(next) {
        applyParticleBudget(geometry, next.particleCount)
        camera.aspect = next.width / next.height
        camera.updateProjectionMatrix()
        renderer.setPixelRatio(next.dpr)
        renderer.setSize(next.width, next.height, false)
      },
    }
  }, { performanceTier: 3 })
}
