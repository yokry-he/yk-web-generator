import type { EffectControllerFactory } from '../types'
import { createWebGLEffectFactory, installShaderDiagnostics } from './controller'

type ThreeModule = typeof import('three')
type DistortionTexture = import('three').Texture
export type DistortionAssetLoader = (url: string) => Promise<DistortionTexture>

export const DISTORTION_VERTEX_SHADER = `
  varying vec2 vUv;
  uniform float uTime;
  void main() {
    vUv = uv;
    vec3 displaced = position;
    displaced.z += sin((position.x + position.y) * 12.0 + uTime) * 0.025;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`

export const DISTORTION_FRAGMENT_SHADER = `
  varying vec2 vUv;
  uniform sampler2D uTexture;
  uniform float uTime;
  uniform float uHasTexture;
  void main() {
    vec2 wave = vec2(sin(vUv.y * 18.0 + uTime), cos(vUv.x * 14.0 + uTime)) * 0.008;
    vec2 sampledUv = clamp(vUv + wave, vec2(0.0), vec2(1.0));
    vec4 sampled = texture2D(uTexture, sampledUv);
    vec4 proceduralFallback = vec4(0.28, 0.62, 1.0, 0.22);
    gl_FragColor = mix(proceduralFallback, sampled, uHasTexture);
  }
`

export function defaultAssetLoader(THREE: ThreeModule): DistortionAssetLoader {
  return (url) => new Promise((resolve, reject) => {
    let placeholder: DistortionTexture | undefined
    let pending: { type: 'success'; texture: DistortionTexture } | { type: 'failure' } | undefined
    let settled = false
    const disposed = new Set<DistortionTexture>()
    const disposeOnce = (texture: DistortionTexture | undefined) => {
      if (texture === undefined || disposed.has(texture)) return
      disposed.add(texture)
      texture.dispose()
    }
    const succeed = (texture: DistortionTexture) => {
      if (settled) return
      if (placeholder === undefined) {
        pending = { type: 'success', texture }
        return
      }
      settled = true
      if (texture !== placeholder) disposeOnce(placeholder)
      resolve(texture)
    }
    const fail = () => {
      if (settled) return
      if (placeholder === undefined) {
        pending = { type: 'failure' }
        return
      }
      settled = true
      disposeOnce(placeholder)
      reject(new Error('image_distortion_asset_failed'))
    }
    try {
      placeholder = new THREE.TextureLoader().load(url, succeed, undefined, fail)
    } catch {
      settled = true
      const pendingTexture = pending?.type === 'success' ? pending.texture : undefined
      disposeOnce(placeholder ?? pendingTexture)
      reject(new Error('image_distortion_asset_failed'))
      return
    }
    const synchronous = pending
    pending = undefined
    if (synchronous?.type === 'success') succeed(synchronous.texture)
    else if (synchronous?.type === 'failure') fail()
  })
}

export function createImageDistortionEffect(
  THREE: ThreeModule,
  loadAsset: DistortionAssetLoader = defaultAssetLoader(THREE),
): EffectControllerFactory {
  return createWebGLEffectFactory(({ canvas, resources, size }) => {
    const renderer = resources.ownRenderer(new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }))
    const diagnostics = installShaderDiagnostics(renderer)
    renderer.setPixelRatio(size.dpr)
    renderer.setSize(size.width, size.height, false)
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const geometry = resources.ownGeometry(new THREE.PlaneGeometry(2, 2, 36, 36))
    const uniforms = {
      uTime: { value: 0 },
      uTexture: { value: null as DistortionTexture | null },
      uHasTexture: { value: 0 },
    }
    const material = resources.ownMaterial(new THREE.ShaderMaterial({
      transparent: true,
      wireframe: true,
      uniforms,
      vertexShader: DISTORTION_VERTEX_SHADER,
      fragmentShader: DISTORTION_FRAGMENT_SHADER,
    }))
    scene.add(new THREE.Mesh(geometry, material))
    diagnostics.compile(scene, camera)
    const assetUrl = canvas.dataset.effectAsset?.trim() ?? ''
    const ready = assetUrl === '' ? undefined : loadAsset(assetUrl).then((texture) => {
      try {
        resources.ownTexture(texture)
        uniforms.uTexture.value = texture
        uniforms.uHasTexture.value = 1
      } catch (error) {
        texture.dispose()
        throw error
      }
    })
    return {
      ready,
      render(timestamp) {
        uniforms.uTime.value = timestamp * 0.001
        renderer.render(scene, camera)
        diagnostics.assertHealthy()
      },
      resize(next) {
        renderer.setPixelRatio(next.dpr)
        renderer.setSize(next.width, next.height, false)
      },
    }
  }, { performanceTier: 2 })
}

export async function loadEffect(): Promise<EffectControllerFactory> {
  const THREE = await import('three')
  return createImageDistortionEffect(THREE)
}
