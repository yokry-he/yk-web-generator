import type { EffectControllerFactory } from '../types'
import { createWebGLEffectFactory, installShaderDiagnostics } from './controller'

type ThreeModule = typeof import('three')
type DistortionTexture = import('three').Texture
export type DistortionAssetLoader = (url: string) => Promise<DistortionTexture>

function defaultAssetLoader(THREE: ThreeModule): DistortionAssetLoader {
  return (url) => new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url, resolve, undefined, () => reject(new Error('image_distortion_asset_failed')))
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
    const uniforms = { uTime: { value: 0 }, uTexture: { value: null as DistortionTexture | null } }
    const material = resources.ownMaterial(new THREE.ShaderMaterial({
      transparent: true,
      wireframe: true,
      uniforms,
      vertexShader: 'uniform float uTime; void main(){vec3 p=position; p.z=.035*sin((p.x+p.y)*12.0+uTime); gl_Position=vec4(p,1.0);}',
      fragmentShader: 'void main(){gl_FragColor=vec4(.28,.62,1.0,.22);}',
    }))
    scene.add(new THREE.Mesh(geometry, material))
    diagnostics.compile(scene, camera)
    const assetUrl = canvas.dataset.effectAsset?.trim() ?? ''
    const ready = assetUrl === '' ? undefined : loadAsset(assetUrl).then((texture) => {
      try {
        resources.ownTexture(texture)
        uniforms.uTexture.value = texture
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
