import type { EffectControllerFactory } from '../types'
import { createWebGLEffectFactory } from './controller'

export async function loadEffect(): Promise<EffectControllerFactory> {
  const THREE = await import('three')
  return createWebGLEffectFactory(({ canvas, resources, size }) => {
    const renderer = resources.ownRenderer(new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }))
    renderer.setPixelRatio(size.dpr)
    renderer.setSize(size.width, size.height, false)
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const geometry = resources.ownGeometry(new THREE.PlaneGeometry(2, 2, 36, 36))
    const uniforms = { uTime: { value: 0 } }
    const material = resources.ownMaterial(new THREE.ShaderMaterial({
      transparent: true,
      wireframe: true,
      uniforms,
      vertexShader: 'uniform float uTime; void main(){vec3 p=position; p.z=.035*sin((p.x+p.y)*12.0+uTime); gl_Position=vec4(p,1.0);}',
      fragmentShader: 'void main(){gl_FragColor=vec4(.28,.62,1.0,.22);}',
    }))
    scene.add(new THREE.Mesh(geometry, material))
    return {
      render(timestamp) {
        uniforms.uTime.value = timestamp * 0.001
        renderer.render(scene, camera)
      },
      resize(next) {
        renderer.setPixelRatio(next.dpr)
        renderer.setSize(next.width, next.height, false)
      },
    }
  }, { performanceTier: 2 })
}
